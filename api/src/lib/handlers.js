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
const MAX_QUESTIONS = 50;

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

// Bump when the Terms of Use or Privacy Policy change in a way users must re-accept.
const POLICY_VERSION = '2026-12-01';

// Data minimization: we only keep a username (no real names, no emails). Accounts
// created before this rule may still carry a free-text displayName; strip it.
async function scrubLegacyName(username, row) {
  if (row && 'displayName' in row) {
    delete row.displayName;
    await store.upsert('users', row);
  }
  for (const a of await store.list('attempts', username)) {
    if ('displayName' in a) {
      delete a.displayName;
      await store.upsert('attempts', a);
    }
  }
}

function summarize(a) {
  return {
    id: a.rowKey,
    username: a.partitionKey,
    displayName: a.partitionKey,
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
  const displayName = username;
  if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
    return fail(400, 'Username must be 3 to 24 characters: letters, numbers, dots, dashes or underscores.');
  }
  if (password.length < 6) return fail(400, 'Password must be at least 6 characters.');
  if (req.body?.agree !== true) return fail(400, 'Please agree to the Terms of Use and Privacy Policy to create an account.');
  if (username === auth.adminCredentials().username) return fail(409, 'That username is taken.');
  const { salt, hash } = auth.hashPassword(password);
  try {
    await store.insert('users', {
      partitionKey: 'user',
      rowKey: username,
      salt,
      hash,
      createdAt: new Date().toISOString(),
      policyVersion: POLICY_VERSION,
      policyAcceptedAt: new Date().toISOString(),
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
  await scrubLegacyName(username, row);
  const user = { username, displayName: username, role: 'student' };
  return ok({ token: auth.sign({ u: username, n: username, r: 'student' }), user });
}

async function me(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  return ok({ user: { username: u.u, displayName: u.r === 'admin' ? u.n : u.u, role: u.r } });
}

// ---------- quiz ----------
async function meta() {
  const topics = {};
  const levels = { easy: 0, medium: 0, hard: 0 };
  for (const q of QUESTIONS) {
    levels[q.level]++;
    topics[q.topic] = topics[q.topic] || { easy: 0, medium: 0, hard: 0 };
    topics[q.topic][q.level]++;
  }
  return ok({ total: QUESTIONS.length, levels, topics, maxQuestions: MAX_QUESTIONS });
}

async function startQuiz(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  const level = String(req.body?.level || '');
  const topic = req.body?.topic ? String(req.body.topic) : '';
  let count = parseInt(req.body?.count, 10);
  if (![...LEVELS, 'mixed'].includes(level)) return fail(400, 'Pick a level.');
  const pool = QUESTIONS.filter((q) => (level === 'mixed' || q.level === level) && (!topic || q.topic === topic));
  if (!pool.length) return fail(400, 'No questions match that choice.');
  if (!Number.isFinite(count) || count < 1) count = 10;
  count = Math.min(count, MAX_QUESTIONS, pool.length);

  // Prefer questions this student hasn't seen; then the ones seen longest ago.
  const past = await store.list('attempts', u.u);
  const lastSeen = new Map();
  for (const a of past) {
    for (const s of a.questions) {
      const t = Date.parse(a.startedAt);
      if (!lastSeen.has(s.id) || lastSeen.get(s.id) < t) lastSeen.set(s.id, t);
    }
  }
  const ranked = shuffle(pool).sort((a, b) => (lastSeen.get(a.id) || 0) - (lastSeen.get(b.id) || 0));
  const picked = shuffle(ranked.slice(0, count));
  const questions = picked.map((q) => ({ id: q.id, order: shuffle([0, 1, 2, 3]) }));

  const attempt = {
    partitionKey: u.u,
    rowKey: newRowKey(),
    level,
    topic: topic || 'All topics',
    questions,
    answers: questions.map(() => null),
    score: 0,
    status: 'in_progress',
    startedAt: new Date().toISOString(),
  };
  await store.insert('attempts', attempt);
  return ok({
    attemptId: attempt.rowKey,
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
      displayName: s.rowKey,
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

async function deleteEverything(username) {
  const attempts = await store.list('attempts', username);
  for (const a of attempts) await store.remove('attempts', username, a.rowKey);
  await store.remove('users', 'user', username);
  return attempts.length;
}

async function adminDeleteStudent(req) {
  const u = currentUser(req);
  if (!u || u.r !== 'admin') return fail(403, 'Admins only.');
  const username = cleanUsername(req.body?.username);
  const row = await store.get('users', 'user', username);
  if (!row) return fail(404, 'Student not found.');
  return ok({ ok: true, deletedAttempts: await deleteEverything(username) });
}

// Students can permanently delete their own account and all quiz history.
async function deleteMyAccount(req) {
  const u = currentUser(req);
  if (!u) return fail(401, 'Please sign in.');
  if (u.r === 'admin') return fail(400, 'The admin account cannot be deleted here.');
  const row = await store.get('users', 'user', u.u);
  if (!row) return fail(404, 'Account not found.');
  if (!auth.verifyPassword(String(req.body?.password || ''), row.salt, row.hash)) return fail(403, 'Wrong password.');
  return ok({ ok: true, deletedAttempts: await deleteEverything(u.u) });
}

// Note: Azure Functions reserves routes that start with "admin", so admin
// endpoints live under "manage/".
module.exports = {
  routes: {
    'POST auth/register': register,
    'POST auth/login': login,
    'GET me': me,
    'POST account/delete': deleteMyAccount,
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
