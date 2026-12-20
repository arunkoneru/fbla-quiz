// End-to-end check against a running FBLA Quest site.
// Usage: BASE_URL=https://... ADMIN_PASSWORD=... [ADMIN_USERNAME=admin] node scripts/live-check.js
// Creates a temporary student, plays a short quiz, confirms the admin dashboard
// shows it, then deletes the temporary student.
const BASE = (process.env.BASE_URL || 'http://localhost:4280').replace(/\/$/, '');
const ADMIN_USER = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PW = process.env.ADMIN_PASSWORD;

async function call(path, body, token) {
  const res = await fetch(`${BASE}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Auth-Token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = {};
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}
function expect(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  console.log('ok  ', msg);
}

(async () => {
  if (!ADMIN_PW) { console.error('ADMIN_PASSWORD is required'); process.exit(1); }
  const user = `zz-check-${Date.now().toString(36)}`;
  const admin = await call('auth/login', { username: ADMIN_USER, password: ADMIN_PW });
  expect(admin.status === 200 && admin.json.user.role === 'admin', 'admin can sign in');
  const A = admin.json.token;
  try {
    const reg = await call('auth/register', { username: user, password: 'check-123', displayName: 'Automated check' });
    expect(reg.status === 200, 'temporary student can register');
    const S = reg.json.token;
    const quiz = await call('quiz/start', { level: 'easy', count: 3 }, S);
    expect(quiz.status === 200 && quiz.json.questions.length === 3, 'student can start a 3-question quiz');
    for (let i = 0; i < 3; i++) {
      const r = await call('quiz/answer', { attemptId: quiz.json.attemptId, index: i, choice: 0 }, S);
      expect(r.status === 200 && r.json.why.length === 4, `answer ${i + 1} returns explanations`);
    }
    const fin = await call('quiz/finish', { attemptId: quiz.json.attemptId }, S);
    expect(fin.status === 200 && fin.json.attempt.status === 'finished', 'quiz finishes with a score');
    const mine = await call('attempts', null, S);
    expect(mine.status === 200 && mine.json.attempts.length === 1, 'student sees their own attempt');
    const forbidden = await call('manage/overview', null, S);
    expect(forbidden.status === 403, 'student is blocked from the admin dashboard');
    const ov = await call('manage/overview', null, A);
    expect(ov.status === 200, 'admin dashboard loads');
    expect(ov.json.students.some((s) => s.username === user), 'admin sees the new student');
    const att = ov.json.attempts.find((a) => a.username === user);
    expect(att && att.status === 'finished' && typeof att.score === 'number', `admin sees the student's score (${att && att.score}%)`);
    const detail = await call(`attempt?id=${encodeURIComponent(att.id)}&user=${user}`, null, A);
    expect(detail.status === 200 && detail.json.questions.length === 3, 'admin can open the attempt review');
    const meta = await call('meta', null, S);
    const introTopics = meta.json.sections && meta.json.sections.intro && meta.json.sections.intro.topics;
    expect(introTopics && introTopics.length > 0, 'meta lists the Introduction to FBLA section');
    const intro = await call('quiz/start', { level: 'mixed', count: 100, section: 'intro' }, S);
    expect(intro.status === 200 && intro.json.questions.length === 100, 'student can start a 100-question Introduction to FBLA practice test');
    expect(intro.json.questions.every((q) => introTopics.includes(q.topic)), 'every practice-test question comes from the Introduction to FBLA section');
    const mock = await call('quiz/start', { section: 'intro', mode: 'mock' }, S);
    expect(mock.status === 200 && mock.json.questions.length === 100 && mock.json.timeLimitSec === 3000, 'student can start a 100-question, 50-minute mock test');
    expect(new Set(mock.json.questions.map((q) => q.topic)).size === introTopics.length, 'the mock test covers every knowledge area');
    const mockAns = await call('quiz/answer', { attemptId: mock.json.attemptId, index: 0, choice: 1 }, S);
    expect(mockAns.status === 200 && mockAns.json.saved && mockAns.json.why === undefined, 'mock test answers are saved without revealing the answer');
    const peek = await call(`attempt?id=${encodeURIComponent(mock.json.attemptId)}`, null, S);
    expect(peek.status === 409, 'the answer key stays hidden until the mock test is submitted');
    const mockFin = await call('quiz/finish', { attemptId: mock.json.attemptId }, S);
    expect(mockFin.status === 200 && mockFin.json.attempt.mode === 'mock', 'student can submit the mock test');
  } finally {
    const del = await call('manage/delete-student', { username: user }, A);
    expect(del.status === 200, 'temporary student deleted');
  }
  console.log('All checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
