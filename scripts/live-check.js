// End-to-end check against a running Boardroom Quest site.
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
    const noAgree = await call('auth/register', { username: user, password: 'check-123' });
    expect(noAgree.status === 400, 'sign-up requires agreeing to the Terms and Privacy Policy');
    const reg = await call('auth/register', { username: user, password: 'check-123', agree: true });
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
    const wrongPw = await call('account/delete', { password: 'nope' }, S);
    expect(wrongPw.status === 403, 'self-delete needs the right password');
    const selfDel = await call('account/delete', { password: 'check-123' }, S);
    expect(selfDel.status === 200 && selfDel.json.deletedAttempts === 1, 'student can delete their own account and history');
    const gone = await call('auth/login', { username: user, password: 'check-123' });
    expect(gone.status === 401, 'deleted account can no longer sign in');
  } finally {
    const del = await call('manage/delete-student', { username: user }, A);
    expect(del.status === 200 || del.status === 404, 'temporary student cleaned up');
  }
  console.log('All checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
