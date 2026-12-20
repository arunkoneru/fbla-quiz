// Framework-agnostic request handlers. Each takes { method, body, headers, query, params }
// and returns { status, body }. Wired to Azure Functions in src/index.js and to a
// plain Node server in scripts/dev-server.js.
const crypto = require('crypto');
const path = require('path');
const store = require('./store');
const auth = require('./auth');

const QUESTIONS = require(path.join(__dirname, '../../data/questions.json'));
const BY_ID = new Map(QUESTIONS.map((q) => [q.id, q]));
const LEVELS = ['easy', 'medium', 'hard'];
const MAX_QUESTIONS = 100;
const SECTIONS = {
  intro: 'Introduction to FBLA',
  business: 'Business topics',
};
// Sections with a timed mock test that mirrors the real event (2026-27 guidelines:
// 100 multiple-choice questions in 50 minutes, no feedback until the end).
const MOCK = {
  intro: { questions: 100, minutes: 50 },
};
// Answers are accepted a little past the time limit to allow for network lag.
const MOCK_GRACE_SEC = 30;

const isMock = (a) => a.mode === 'mock';
const deadlineOf = (a) => Date.parse(a.startedAt) + (a.timeLimitSec || 0) * 1000;
const tally = (a) => a.answers.filter((x) => x && x.correct).length;

const ok = (body) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

function currentUser(req) {
  const token = req.headers['x-auth-token'];
  return auth.verify(token);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newRowKey() {
  // Inverted timestamp so newest rows sort first, plus randomness for uniqueness.
  const inv = String(9999999999999 - Date.now()).padStart(13, '0');
  return `${inv}-${crypto.randomBytes(4).toString('hex')}`;
}

const cleanUsername = (u) => String(u || '').trim().toLowerCase();

function summarize(a) {
  return {
    id: a.rowKey,
    username: a.partitionKey,
    displayName: a.displayName,
    mode: a.mode || 'practice',
    section: a.section || null,
    timeLimitSec: a.timeLimitSec || null,
    level: a.level,
    topic: a.topic,
    total: a.questions.length,
    answered: a.answers.filter((x) => x).length,
    correct: a.answers.filter((x) => x && x.correct).length,
    score: a.score,
    status: a.status,
    startedAt: a.startedAt,
    finishedAt: a.finishedAt || null,
    durationSec: a.durationSec || null,
  };
}

// ---------- auth ----------
async function register(req) {
  const username = cleanUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || '').trim().slice(0, 40) || username;
  if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
    return fail(400, 'Username must be 3 to 24 characters: letters, numbers, dots, dashes or underscores.');
  }
  if (password.length < 6) return fail(400, 'Password must be at least 6 characters.');
  if (username === auth.adminCredentials().username) return fail(409, 'That username is taken.');
  const { salt, hash } = auth.hashPassword(password);
  try {
    await store.insert('users', {
      partitionKey: 'user',
      rowKey: username,
      displayName,
      salt,
      hash,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    if (err.statusCode === 409) return fail(409, 'That username is taken.');
    throw err;
  }
  const user = { username, displayName, role: 'student' };
  return ok({ token: auth.sign({ u: username, n: displayName, r: 'student' }), user });
}

async function login(req) {
  const username = cleanUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const admin = auth.adminCredentials();
  if (username === admin.username) {
    if (admin.password && auth.safeEqual(password, admin.password)) {
      const user = { username, displayName: 'Admin', role: 'admin' };
      return ok({ token: auth.sign({ u: username, n: 'Admin', r: 'admin' }), user });
    }
    return fail(401, 'Wrong username or password.');
  }
  const row = await store.get('users', 'user', username);
  if (!row || !auth.verifyPassword(password, row.salt, row.hash)) return fail(401, 'Wrong username or password.');
  const user = { username, displayName: row.displayName, role: 'student' };
  return ok({ token: auth.sign({ u: username, n: row.displayName, r: 'student' }), user });
}

async function me(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  return ok({ user: { username: u.u, displayName: u.n, role: u.r } });
}

// ---------- quiz ----------
async function meta() {
  const topics = {};
  const levels = { easy: 0, medium: 0, hard: 0 };
  const sections = {};
  for (const [key, name] of Object.entries(SECTIONS)) sections[key] = { name, total: 0, topics: [] };
  for (const q of QUESTIONS) {
    levels[q.level]++;
    topics[q.topic] = topics[q.topic] || { easy: 0, medium: 0, hard: 0, section: q.section };
    topics[q.topic][q.level]++;
    const sec = sections[q.section];
    sec.mock = MOCK[q.section] || null;
    sec.total++;
    if (!sec.topics.includes(q.topic)) sec.topics.push(q.topic);
  }
  return ok({ total: QUESTIONS.length, levels, topics, sections, maxQuestions: MAX_QUESTIONS });
}

// FBLA publishes no fixed test composition for Introduction to FBLA, so a mock test
// spreads its questions over every knowledge area: each area's share grows with the
// square root of its bank size, so small areas (like Deadlines) still show up every
// time without repeating the same few questions. Within an area, unseen questions
// come first.
function spreadAcrossTopics(pool, count, freshFirst) {
  const byTopic = new Map();
  for (const q of pool) byTopic.set(q.topic, (byTopic.get(q.topic) || []).concat(q));
  const topics = [...byTopic.keys()];
  const weight = (t) => Math.sqrt(byTopic.get(t).length);
  const totalWeight = topics.reduce((p, t) => p + weight(t), 0);
  const quota = new Map(topics.map((t) => [t, Math.min(byTopic.get(t).length, Math.floor((count * weight(t)) / totalWeight))]));
  // Hand out the remaining seats one at a time to the areas furthest below their share.
  let left = count - [...quota.values()].reduce((p, c) => p + c, 0);
  while (left > 0) {
    const open = topics.filter((t) => quota.get(t) < byTopic.get(t).length);
    if (!open.length) break;
    open.sort((a, b) => quota.get(a) / weight(a) - quota.get(b) / weight(b) || crypto.randomInt(3) - 1);
    quota.set(open[0], quota.get(open[0]) + 1);
    left--;
  }
  return topics.flatMap((t) => freshFirst(byTopic.get(t)).slice(0, quota.get(t)));
}

async function startQuiz(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  const section = req.body?.section ? String(req.body.section) : '';
  const mode = req.body?.mode === 'mock' ? 'mock' : 'practice';
  if (section && !SECTIONS[section]) return fail(400, 'Pick a section.');
  if (mode === 'mock' && !MOCK[section]) return fail(400, 'This section has no mock test.');
  // A mock test is always mixed difficulty across every knowledge area, like the real test.
  const level = mode === 'mock' ? 'mixed' : String(req.body?.level || '');
  const topic = mode === 'practice' && req.body?.topic ? String(req.body.topic) : '';
  let count = parseInt(req.body?.count, 10);
  if (![...LEVELS, 'mixed'].includes(level)) return fail(400, 'Pick a level.');
  const pool = QUESTIONS.filter((q) => (level === 'mixed' || q.level === level)
    && (!section || q.section === section)
    && (!topic || q.topic === topic));
  if (!pool.length) return fail(400, 'No questions match that choice.');
  if (mode === 'mock') count = Math.min(MOCK[section].questions, pool.length);
  else {
    if (!Number.isFinite(count) || count < 1) count = 10;
    count = Math.min(count, MAX_QUESTIONS, pool.length);
  }

  // Prefer questions this student hasn't seen; then the ones seen longest ago.
  const past = await store.list('attempts', u.u);
  const lastSeen = new Map();
  for (const a of past) {
    for (const s of a.questions) {
      const t = Date.parse(a.startedAt);
      if (!lastSeen.has(s.id) || lastSeen.get(s.id) < t) lastSeen.set(s.id, t);
    }
  }
  const freshFirst = (list) => shuffle(list).sort((a, b) => (lastSeen.get(a.id) || 0) - (lastSeen.get(b.id) || 0));
  const picked = shuffle(mode === 'mock' ? spreadAcrossTopics(pool, count, freshFirst) : freshFirst(pool).slice(0, count));
  const questions = picked.map((q) => ({ id: q.id, order: shuffle([0, 1, 2, 3]) }));

  const attempt = {
    partitionKey: u.u,
    rowKey: newRowKey(),
    displayName: u.n,
    mode,
    section: section || null,
    timeLimitSec: mode === 'mock' ? MOCK[section].minutes * 60 : 0,
    level,
    topic: mode === 'mock' ? `${SECTIONS[section]}: mock test` : topic || (section ? `${SECTIONS[section]}: all topics` : 'All topics'),
    questions,
    answers: questions.map(() => null),
    score: 0,
    status: 'in_progress',
    startedAt: new Date().toISOString(),
  };
  await store.insert('attempts', attempt);
  return ok({
    attemptId: attempt.rowKey,
    mode,
    section: attempt.section,
    sectionName: SECTIONS[section] || null,
    timeLimitSec: attempt.timeLimitSec || null,
    level,
    topic: attempt.topic,
    questions: questions.map(({ id, order }) => {
      const q = BY_ID.get(id);
      return { topic: q.topic, level: q.level, q: q.q, options: order.map((i) => q.options[i]) };
    }),
  });
}

async function answer(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  const { attemptId } = req.body || {};
  const index = parseInt(req.body?.index, 10);
  const choice = parseInt(req.body?.choice, 10);
  const a = await store.get('attempts', u.u, String(attemptId || ''));
  if (!a) return fail(404, 'Quiz not found.');
  if (a.status !== 'in_progress') return fail(409, 'This quiz is already finished.');
  const slot = a.questions[index];
  if (!slot || !(choice >= 0 && choice <= 3)) return fail(400, 'Invalid answer.');
  const q = BY_ID.get(slot.id);
  const correctShown = slot.order.indexOf(q.answer);
  if (isMock(a)) {
    // Mock tests work like the real test: answers can be changed until time runs
    // out, and nothing about correctness is revealed until the test is finished.
    if (Date.now() > deadlineOf(a) + MOCK_GRACE_SEC * 1000) return fail(409, "Time's up! Your answers so far have been saved.");
    a.answers[index] = { choice, correct: choice === correctShown, at: new Date().toISOString() };
    a.score = Math.round((100 * tally(a)) / a.questions.length);
    await store.upsert('attempts', a);
    return ok({ saved: true, choice });
  }
  if (!a.answers[index]) {
    a.answers[index] = { choice, correct: choice === correctShown, at: new Date().toISOString() };
    a.score = Math.round((100 * a.answers.filter((x) => x && x.correct).length) / a.questions.length);
    await store.upsert('attempts', a);
  }
  const rec = a.answers[index];
  return ok({
    choice: rec.choice,
    correct: rec.correct,
    answer: correctShown,
    why: slot.order.map((i) => q.why[i]),
  });
}

async function finish(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  const a = await store.get('attempts', u.u, String(req.body?.attemptId || ''));
  if (!a) return fail(404, 'Quiz not found.');
  if (a.status === 'in_progress') {
    a.status = 'finished';
    a.finishedAt = new Date().toISOString();
    a.durationSec = Math.round((Date.parse(a.finishedAt) - Date.parse(a.startedAt)) / 1000);
    if (isMock(a)) a.durationSec = Math.min(a.durationSec, a.timeLimitSec);
    a.score = Math.round((100 * a.answers.filter((x) => x && x.correct).length) / a.questions.length);
    await store.upsert('attempts', a);
  }
  return ok({ attempt: summarize(a) });
}

// ---------- dashboards ----------
async function myAttempts(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  const rows = await store.list('attempts', u.u);
  rows.sort((x, y) => (x.rowKey < y.rowKey ? -1 : 1));
  return ok({ attempts: rows.map(summarize) });
}

async function attemptDetail(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  // Students can only open their own attempts; the admin can open anyone's.
  const owner = u.r === 'admin' && req.query.user ? cleanUsername(req.query.user) : u.u;
  const a = await store.get('attempts', owner, String(req.query.id || ''));
  if (!a) return fail(404, 'Attempt not found.');
  // Don't reveal a running mock test's answer key.
  if (isMock(a) && a.status === 'in_progress' && Date.now() <= deadlineOf(a) + MOCK_GRACE_SEC * 1000) {
    return fail(409, 'Finish the mock test to review the answers.');
  }
  return ok({
    attempt: summarize(a),
    questions: a.questions.map((slot, i) => {
      const q = BY_ID.get(slot.id);
      return {
        topic: q.topic,
        q: q.q,
        options: slot.order.map((k) => q.options[k]),
        why: slot.order.map((k) => q.why[k]),
        answer: slot.order.indexOf(q.answer),
        choice: a.answers[i] ? a.answers[i].choice : null,
      };
    }),
  });
}

async function adminOverview(req) {
  const u = currentUser(req);
  if (!u || u.r !== 'admin') return fail(403, 'Admins only.');
  const [users, attempts] = await Promise.all([store.list('users', 'user'), store.list('attempts')]);
  attempts.sort((x, y) => (x.startedAt < y.startedAt ? 1 : -1));
  const students = users.map((s) => {
    const mine = attempts.filter((a) => a.partitionKey === s.rowKey && a.status === 'finished');
    const scores = mine.map((a) => a.score);
    return {
      username: s.rowKey,
      displayName: s.displayName,
      createdAt: s.createdAt,
      attempts: mine.length,
      avgScore: scores.length ? Math.round(scores.reduce((p, c) => p + c, 0) / scores.length) : null,
      bestScore: scores.length ? Math.max(...scores) : null,
      lastActive: mine[0]?.startedAt || null,
    };
  });
  return ok({ students, attempts: attempts.map(summarize) });
}

async function adminResetPassword(req) {
  const u = currentUser(req);
  if (!u || u.r !== 'admin') return fail(403, 'Admins only.');
  const username = cleanUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (password.length < 6) return fail(400, 'Password must be at least 6 characters.');
  const row = await store.get('users', 'user', username);
  if (!row) return fail(404, 'Student not found.');
  Object.assign(row, auth.hashPassword(password));
  await store.upsert('users', row);
  return ok({ ok: true });
}

async function adminDeleteStudent(req) {
  const u = currentUser(req);
  if (!u || u.r !== 'admin') return fail(403, 'Admins only.');
  const username = cleanUsername(req.body?.username);
  const row = await store.get('users', 'user', username);
  if (!row) return fail(404, 'Student not found.');
  const attempts = await store.list('attempts', username);
  for (const a of attempts) await store.remove('attempts', username, a.rowKey);
  await store.remove('users', 'user', username);
  return ok({ ok: true, deletedAttempts: attempts.length });
}

// Note: Azure Functions reserves routes that start with "admin", so admin
// endpoints live under "manage/".
module.exports = {
  routes: {
    'POST auth/register': register,
    'POST auth/login': login,
    'GET me': me,
    'GET meta': meta,
    'POST quiz/start': startQuiz,
    'POST quiz/answer': answer,
    'POST quiz/finish': finish,
    'GET attempts': myAttempts,
    'GET attempt': attemptDetail,
    'GET manage/overview': adminOverview,
    'POST manage/reset-password': adminResetPassword,
    'POST manage/delete-student': adminDeleteStudent,
  },
};
