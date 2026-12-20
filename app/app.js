/* FBLA Quest front end: a small hash-routed single-page app. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const view = $('#view');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const LEVELS = {
    easy: { emoji: '🌱', name: 'Easy', blurb: 'Warm up with the basics' },
    medium: { emoji: '🚀', name: 'Medium', blurb: 'Level up your knowledge' },
    hard: { emoji: '🔥', name: 'Hard', blurb: 'For future champions' },
    mixed: { emoji: '🎲', name: 'Mixed', blurb: 'A bit of everything' },
  };
  const KEYS = ['A', 'B', 'C', 'D'];
  const SECTIONS = {
    intro: { emoji: '🏛️', name: 'Introduction to FBLA', blurb: 'History, bylaws, events, creed and more' },
    business: { emoji: '💼', name: 'Business topics', blurb: 'Finance, marketing, law, parli pro…' },
    '': { emoji: '🌟', name: 'Everything', blurb: 'Questions from the whole bank' },
  };

  // ---------- state ----------
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  let session = store.get('fq.session'); // { token, user }
  let meta = null;
  let quiz = null; // active quiz
  let lastResult = null;
  const prefs = store.get('fq.prefs') || { level: 'easy', count: 10, topic: '' };
  if (prefs.section === undefined) prefs.section = '';

  // ---------- api ----------
  async function api(path, body) {
    const res = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(session ? { 'X-Auth-Token': session.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (res.status === 401 && session && !path.startsWith('auth/')) { signOut(); throw new Error('Your session expired. Please sign in again.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  // ---------- helpers ----------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.hidden = true), 2800);
  }
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
  const fmtDur = (s) => (s == null ? '—' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);
  const scoreClass = (n) => (n >= 80 ? 's-hi' : n >= 50 ? 's-mid' : 's-lo');
  const scoreChip = (a) => (a.status === 'finished' ? `<span class="score-chip ${scoreClass(a.score)}">${a.score}%</span>` : `<span class="pill">Unfinished</span>`);
  const levelPill = (l) => `<span class="pill ${l}">${LEVELS[l]?.emoji || ''} ${LEVELS[l]?.name || l}</span>`;

  function signOut() {
    session = null;
    quiz = null;
    store.del('fq.session');
    store.del('fq.quiz');
    if (location.hash === '#/login') render();
    else location.hash = '#/login';
  }

  // ---------- confetti ----------
  const canvas = $('#confetti');
  const ctx = canvas.getContext('2d');
  let parts = [];
  function confetti(n = 120) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const colors = ['#ffb81c', '#ff4f8b', '#2457ff', '#12c2a4', '#ffffff'];
    for (let i = 0; i < n; i++) {
      parts.push({ x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight / 3, vx: (Math.random() - 0.5) * 14, vy: Math.random() * -14 - 4, r: Math.random() * 6 + 4, c: colors[i % colors.length], a: Math.random() * 6, life: 0 });
    }
    if (!confetti.running) tick();
  }
  function tick() {
    confetti.running = true;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    parts = parts.filter((p) => p.life < 140);
    for (const p of parts) {
      p.life++; p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.a += 0.2;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.globalAlpha = Math.max(0, 1 - p.life / 140);
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    }
    if (parts.length) requestAnimationFrame(tick);
    else { confetti.running = false; ctx.clearRect(0, 0, canvas.width, canvas.height); }
  }

  // ---------- modal ----------
  function openModal(html) {
    const m = $('#modal');
    $('.modal-body', m).innerHTML = html;
    m.hidden = false;
  }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.classList.contains('close')) $('#modal').hidden = true; });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal').hidden = true; });

  // ---------- router ----------
  addEventListener('hashchange', render);
  $('#logout').addEventListener('click', signOut);

  function render() {
    const route = location.hash.replace(/^#\/?/, '') || (session ? 'home' : 'login');
    const [page] = route.split('/');
    if (!session && page !== 'login') { location.hash = '#/login'; return; }
    if (session && page === 'login') { location.hash = '#/home'; return; }
    $('#topbar').hidden = !session;
    if (session) {
      $('#who-name').textContent = session.user.displayName;
      $('#nav-admin').hidden = session.user.role !== 'admin';
      document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === page));
    }
    window.scrollTo(0, 0);
    if (page !== 'quiz') clearInterval(mockTimer);
    const pages = { login: renderLogin, home: renderHome, quiz: renderQuiz, results: renderResults, dashboard: renderDashboard, admin: renderAdmin };
    (pages[page] || renderHome)();
    if (typeof refreshInstallButtons === 'function') refreshInstallButtons();
  }

  // ---------- login ----------
  function renderLogin() {
    let mode = 'login';
    view.innerHTML = `
      <section class="auth">
        <div class="hero">
          <img src="icon.svg" alt="FBLA Quest logo" />
          <h1>Level up your <span>FBLA</span> game.</h1>
          <p>Quick, fun quizzes on FBLA history, competitive events, parliamentary procedure and real-world business. Every answer comes with an explanation, so you learn as you play.</p>
          <div class="chips"><span>🌱 Easy</span><span>🚀 Medium</span><span>🔥 Hard</span><span>📈 Track your progress</span></div>
          <button class="btn light install-btn" style="margin-top:22px" hidden>📲 Install FBLA Quest on this device</button>
        </div>
        <form class="card" id="auth-form" novalidate>
          <div class="tabs" role="tablist"><button type="button" class="on" data-mode="login">Sign in</button><button type="button" data-mode="register">Create account</button></div>
          <div id="name-field" hidden>
            <label class="field" for="displayName">Your name</label>
            <input id="displayName" autocomplete="name" maxlength="40" placeholder="e.g. Jordan Lee" />
          </div>
          <label class="field" for="username">Username</label>
          <input id="username" autocomplete="username" autocapitalize="none" required placeholder="e.g. jordan.lee" />
          <label class="field" for="password">Password</label>
          <input id="password" type="password" autocomplete="current-password" required placeholder="At least 6 characters" />
          <p class="error" id="auth-error"></p>
          <button class="btn gold big" style="width:100%" id="auth-submit">Sign in</button>
        </form>
      </section>`;
    const form = $('#auth-form');
    form.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      mode = b.dataset.mode;
      form.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      $('#name-field').hidden = mode !== 'register';
      $('#auth-submit').textContent = mode === 'register' ? 'Create account' : 'Sign in';
      $('#password').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
      $('#auth-error').textContent = '';
    }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#auth-submit');
      btn.disabled = true;
      $('#auth-error').textContent = '';
      try {
        const body = { username: $('#username').value, password: $('#password').value };
        if (mode === 'register') body.displayName = $('#displayName').value;
        session = await api(mode === 'register' ? 'auth/register' : 'auth/login', body);
        store.set('fq.session', session);
        location.hash = session.user.role === 'admin' ? '#/admin' : '#/home';
      } catch (err) {
        $('#auth-error').textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ---------- home / setup ----------
  async function renderHome() {
    view.innerHTML = `<div class="loading">Loading…</div>`;
    try {
      meta = meta || (await api('meta'));
    } catch (err) { view.innerHTML = `<div class="loading">${esc(err.message)}</div>`; return; }
    let mine = [];
    try { mine = (await api('attempts')).attempts.filter((a) => a.status === 'finished'); } catch {}
    const best = mine.length ? Math.max(...mine.map((a) => a.score)) : null;
    const first = esc(session.user.displayName.split(' ')[0]);
    const sectionTopics = (sec) => (sec && meta.sections?.[sec] ? meta.sections[sec].topics.slice() : Object.keys(meta.topics)).sort();
    const sectionCount = (sec) => (sec && meta.sections?.[sec] ? meta.sections[sec].total : meta.total);
    if (prefs.section && !meta.sections?.[prefs.section]) prefs.section = '';
    const draw = () => {
      if (prefs.topic && !sectionTopics(prefs.section).includes(prefs.topic)) prefs.topic = '';
      const mock = meta.sections?.[prefs.section]?.mock || null;
      const mode = mock && prefs.mode === 'mock' ? 'mock' : 'practice';
      const mocks = mine.filter((a) => a.mode === 'mock' && a.section === prefs.section);
      const bestMock = mocks.length ? Math.max(...mocks.map((a) => a.score)) : null;
      const isIntro = prefs.section === 'intro';
      let n = 1;
      view.innerHTML = `
        <div class="greet"><h1>Hey ${first}! Ready to quest? 🏆</h1><p>Pick a section, a level and how many questions you want. Questions and answer order change every time.</p></div>
        <div class="setup-grid">
          <div class="card">
            <p class="step-title">${n++} · Choose a section</p>
            <div class="levels sections">${Object.entries(SECTIONS).map(([k, sct]) => `
              <button class="level ${prefs.section === k ? 'on' : ''}" data-section="${k}"><span class="emoji">${sct.emoji}</span><strong>${sct.name}</strong><small>${sct.blurb} · ${sectionCount(k)} questions</small></button>`).join('')}
            </div>
            ${mock ? `
            <p class="step-title">${n++} · How do you want to practice?</p>
            <div class="levels modes">
              <button class="level ${mode === 'practice' ? 'on' : ''}" data-mode="practice"><span class="emoji">🎯</span><strong>Practice</strong><small>Pick a level and knowledge area. See the answer and why after every question.</small></button>
              <button class="level ${mode === 'mock' ? 'on' : ''}" data-mode="mock"><span class="emoji">⏱️</span><strong>Mock test</strong><small>${mock.questions} questions in ${mock.minutes} minutes, just like competition day.</small></button>
            </div>` : ''}
            ${mode === 'mock' ? `
            <div class="mock-info">
              <h3>How the mock test works</h3>
              <ul>
                <li><b>${mock.questions} multiple-choice questions</b> from all ${sectionTopics(prefs.section).length} knowledge areas, with a <b>${mock.minutes}-minute</b> timer. That's about 30 seconds a question.</li>
                <li>No feedback until you submit, just like the real test. Skip questions, come back, change answers and flag ones to review.</li>
                <li>Wrong answers cost nothing, so answer every question. When time runs out, your test is submitted automatically.</li>
                <li>Afterwards you get your score and a breakdown by knowledge area, so you know what to study next.</li>
              </ul>
            </div>
            <p class="error" id="start-error"></p>
            <button class="btn gold big" id="start">Start ${mock.minutes}-minute mock test →</button>` : `
            <p class="step-title">${n++} · Choose your level</p>
            <div class="levels">${Object.entries(LEVELS).map(([k, l]) => `
              <button class="level ${prefs.level === k ? 'on' : ''}" data-level="${k}"><span class="emoji">${l.emoji}</span><strong>${l.name}</strong><small>${l.blurb}</small></button>`).join('')}
            </div>
            <p class="step-title">${n++} · How many questions?</p>
            <div class="counts">${[5, 10, 15, 20, 25].map((c) => `<button class="count ${prefs.count === c ? 'on' : ''}" data-count="${c}">${c}</button>`).join('')}
              <input class="count-custom" id="custom-count" type="number" min="1" max="${meta.maxQuestions}" placeholder="Custom" value="${[5, 10, 15, 20, 25].includes(prefs.count) ? '' : prefs.count}" aria-label="Custom number of questions" />
            </div>
            <p class="step-title">${n++} · ${isIntro ? 'Knowledge area' : 'Topic'} (optional)</p>
            <select id="topic" style="margin-bottom:26px"><option value="">🌟 All ${prefs.section ? esc(SECTIONS[prefs.section].name) : ''} ${isIntro ? 'knowledge areas' : 'topics'}</option>${sectionTopics(prefs.section).map((t) => `<option ${prefs.topic === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
            <p class="error" id="start-error"></p>
            <button class="btn gold big" id="start">Start quiz →</button>`}
          </div>
          <aside class="side">
            <div class="mini-stat"><div class="n">${sectionCount(prefs.section)}</div><div class="l">questions in ${prefs.section ? esc(SECTIONS[prefs.section].name) : 'the bank'}</div></div>
            <div class="mini-stat"><div class="n">${mine.length}</div><div class="l">quizzes you've finished</div></div>
            <div class="mini-stat"><div class="n">${best == null ? '—' : best + '%'}</div><div class="l">your best score</div></div>
            ${mock ? `<div class="mini-stat"><div class="n">${bestMock == null ? '—' : bestMock + '%'}</div><div class="l">your best mock test</div></div>` : ''}
          </aside>
        </div>`;
      const remember = () => store.set('fq.prefs', prefs);
      view.querySelectorAll('[data-section]').forEach((b) => b.addEventListener('click', () => { prefs.section = b.dataset.section; remember(); draw(); }));
      view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { prefs.mode = b.dataset.mode; remember(); draw(); }));
      view.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => {
        prefs.level = b.dataset.level;
        view.querySelectorAll('[data-level]').forEach((x) => x.classList.toggle('on', x === b));
      }));
      view.querySelectorAll('[data-count]').forEach((b) => b.addEventListener('click', () => {
        prefs.count = +b.dataset.count;
        $('#custom-count').value = '';
        view.querySelectorAll('[data-count]').forEach((x) => x.classList.toggle('on', x === b));
      }));
      $('#custom-count')?.addEventListener('input', (e) => {
        const c = parseInt(e.target.value, 10);
        if (c > 0) { prefs.count = Math.min(c, meta.maxQuestions); view.querySelectorAll('[data-count]').forEach((x) => x.classList.remove('on')); }
      });
      $('#topic')?.addEventListener('change', (e) => { prefs.topic = e.target.value; });
      $('#start').addEventListener('click', async () => {
        remember();
        $('#start').disabled = true;
        try {
          const body = mode === 'mock'
            ? { section: prefs.section, mode: 'mock' }
            : { section: prefs.section, mode: 'practice', level: prefs.level, count: prefs.count, topic: prefs.topic };
          const data = await api('quiz/start', body);
          quiz = { ...data, i: 0, results: [], streak: 0, bestStreak: 0 };
          if (mode === 'mock') Object.assign(quiz, { deadline: Date.now() + data.timeLimitSec * 1000, choices: data.questions.map(() => null), flags: data.questions.map(() => false) });
          saveQuiz();
          if (mode !== 'mock' && data.questions.length < prefs.count) toast(`Only ${data.questions.length} questions match that choice, so your quiz has ${data.questions.length}.`);
          location.hash = '#/quiz';
        } catch (err) {
          $('#start-error').textContent = err.message;
          $('#start').disabled = false;
        }
      });
    };
    draw();
  }

  // ---------- mock test ----------
  let mockTimer = null;
  const fmtClock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function renderMock() {
    clearInterval(mockTimer);
    const n = quiz.questions.length;
    const q = quiz.questions[quiz.i];
    const answered = quiz.choices.filter((c) => c != null).length;
    view.innerHTML = `
      <section class="quiz mock">
        <div class="quiz-head"><span class="pill mixed">⏱️ Mock test</span><span>${esc(quiz.sectionName || '')}</span><span class="spacer"></span>
          <span class="streak">✍️ ${answered}/${n} answered</span><span class="timer" id="timer" role="timer" aria-live="off">${fmtClock(quiz.deadline - Date.now())}</span></div>
        <div class="progress"><i style="width:${(answered / n) * 100}%"></i></div>
        <div class="mock-grid">
          <div class="card qcard">
            <div class="row" style="margin-bottom:6px"><span class="pill">Question ${quiz.i + 1} of ${n}</span><span class="pill">${esc(q.topic)}</span><span class="spacer"></span>
              <button class="btn light sm flag ${quiz.flags[quiz.i] ? 'on' : ''}" id="flag" aria-pressed="${quiz.flags[quiz.i]}">${quiz.flags[quiz.i] ? '🚩 Flagged' : '🏳️ Flag for review'}</button></div>
            <div class="qtext">${esc(q.q)}</div>
            <div class="options">${q.options.map((o, k) => `<button class="opt ${quiz.choices[quiz.i] === k ? 'picked' : ''}" data-k="${k}" aria-pressed="${quiz.choices[quiz.i] === k}"><span class="key">${KEYS[k]}</span><span>${esc(o)}</span></button>`).join('')}</div>
            <div class="quiz-foot"><button class="btn light" id="prev" ${quiz.i === 0 ? 'disabled' : ''}>← Back</button><span class="spacer"></span>
              ${quiz.i + 1 < n ? '<button class="btn" id="next">Next →</button>' : '<button class="btn gold" id="submit-end">Submit test</button>'}</div>
          </div>
          <aside class="card navigator">
            <h3 style="margin:0 0 4px">Questions</h3>
            <p class="muted" style="margin:0 0 12px;font-size:.85rem">Tap a number to jump. <span class="nav-key ans"></span> answered <span class="nav-key flg"></span> flagged</p>
            <div class="nav-grid">${quiz.questions.map((_, j) => `<button class="nav-q ${quiz.choices[j] != null ? 'ans' : ''} ${quiz.flags[j] ? 'flg' : ''} ${j === quiz.i ? 'cur' : ''}" data-j="${j}" aria-label="Question ${j + 1}">${j + 1}</button>`).join('')}</div>
            <button class="btn gold" id="submit" style="width:100%;margin-top:16px">Submit test</button>
          </aside>
        </div>
      </section>`;
    const go = (j) => { if (j >= 0 && j < n) { quiz.i = j; saveQuiz(); renderMock(); } };
    const choose = (k) => {
      const i = quiz.i;
      const prev = quiz.choices[i];
      quiz.choices[i] = k;
      saveQuiz();
      view.querySelectorAll('.opt').forEach((b, j) => { b.classList.toggle('picked', j === k); b.setAttribute('aria-pressed', j === k); });
      const navBtn = view.querySelector(`.nav-q[data-j="${i}"]`);
      navBtn.classList.add('ans');
      const done = quiz.choices.filter((c) => c != null).length;
      view.querySelector('.streak').textContent = `✍️ ${done}/${n} answered`;
      view.querySelector('.progress i').style.width = `${(done / n) * 100}%`;
      const p = api('quiz/answer', { attemptId: quiz.attemptId, index: i, choice: k }).catch((err) => {
        if (quiz && quiz.choices[i] === k) { quiz.choices[i] = prev; saveQuiz(); if (quiz.i === i) renderMock(); }
        toast(err.message);
      });
      quiz.pending = (quiz.pending || []).concat(p);
    };
    view.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => choose(+b.dataset.k)));
    view.querySelectorAll('.nav-q').forEach((b) => b.addEventListener('click', () => go(+b.dataset.j)));
    $('#prev').addEventListener('click', () => go(quiz.i - 1));
    $('#next')?.addEventListener('click', () => go(quiz.i + 1));
    $('#flag').addEventListener('click', () => { quiz.flags[quiz.i] = !quiz.flags[quiz.i]; saveQuiz(); renderMock(); });
    const confirmSubmit = () => {
      const left = quiz.choices.filter((c) => c == null).length;
      const flagged = quiz.flags.filter(Boolean).length;
      openModal(`<h2>Submit your mock test?</h2>
        <p>${left ? `You have <b>${left} unanswered</b> question${left > 1 ? 's' : ''}. Wrong answers cost nothing, so it's worth taking a guess.` : 'You answered every question. Nice!'}</p>
        ${flagged ? `<p class="muted">You flagged ${flagged} question${flagged > 1 ? 's' : ''} to review.</p>` : ''}
        <div class="row"><button class="btn gold" id="sub-yes">Submit and see my score</button><button class="btn light" id="sub-no">Keep working</button></div>`);
      $('#sub-no').addEventListener('click', () => ($('#modal').hidden = true));
      $('#sub-yes').addEventListener('click', () => { $('#modal').hidden = true; finishQuiz(); });
    };
    $('#submit').addEventListener('click', confirmSubmit);
    $('#submit-end')?.addEventListener('click', confirmSubmit);
    view.onkeydown = (e) => {
      if (!$('#modal').hidden) return;
      const k = KEYS.indexOf(e.key.toUpperCase());
      if (k >= 0 && k < q.options.length) choose(k);
      else if (e.key === 'ArrowRight') go(quiz.i + 1);
      else if (e.key === 'ArrowLeft') go(quiz.i - 1);
    };
    const tickClock = () => {
      const el = $('#timer');
      if (!quiz || !el) { clearInterval(mockTimer); return; }
      const left = quiz.deadline - Date.now();
      el.textContent = fmtClock(left);
      el.classList.toggle('low', left < 5 * 60 * 1000);
      if (left <= 0) {
        clearInterval(mockTimer);
        $('#modal').hidden = true;
        toast("⏰ Time's up! Submitting your test…");
        finishQuiz();
      }
    };
    mockTimer = setInterval(tickClock, 500);
    tickClock();
    view.focus();
  }

  // ---------- quiz ----------
  function renderQuiz() {
    // Pick up an unfinished quiz after a refresh, so a 50-minute mock test isn't lost.
    if (!quiz) quiz = store.get('fq.quiz');
    if (!quiz) { location.hash = '#/home'; return; }
    if (quiz.mode === 'mock') { renderMock(); return; }
    const q = quiz.questions[quiz.i];
    const n = quiz.questions.length;
    const correctSoFar = quiz.results.filter((r) => r.correct).length;
    view.innerHTML = `
      <section class="quiz">
        <div class="quiz-head">${levelPill(quiz.level)}<span>Question ${quiz.i + 1} of ${n}</span><span class="spacer"></span>
          <span class="streak ${quiz.streak >= 3 ? 'hot' : ''}">🔥 ${quiz.streak} streak</span><span class="streak">⭐ ${correctSoFar}</span></div>
        <div class="progress"><i style="width:${(quiz.i / n) * 100}%"></i></div>
        <div class="card qcard">
          <span class="pill">${esc(q.topic)}</span>
          <div class="qtext">${esc(q.q)}</div>
          <div class="options">${q.options.map((o, k) => `<button class="opt" data-k="${k}"><span class="key">${KEYS[k]}</span><span>${esc(o)}</span></button>`).join('')}</div>
          <div id="fb"></div>
          <div class="quiz-foot"><button class="btn ghost sm" id="quit" style="color:var(--muted)">Quit</button><span class="spacer"></span><button class="btn big" id="next" hidden></button></div>
        </div>
      </section>`;
    const opts = [...view.querySelectorAll('.opt')];
    let locked = false;
    const choose = async (k) => {
      if (locked) return;
      locked = true;
      opts.forEach((b) => (b.disabled = true));
      try {
        const r = await api('quiz/answer', { attemptId: quiz.attemptId, index: quiz.i, choice: k });
        quiz.results[quiz.i] = r;
        saveQuiz();
        quiz.streak = r.correct ? quiz.streak + 1 : 0;
        quiz.bestStreak = Math.max(quiz.bestStreak, quiz.streak);
        opts.forEach((b, j) => b.classList.add(j === r.answer ? 'right' : j === r.choice ? 'wrong' : 'dim'));
        const others = r.why.map((w, j) => ({ w, j })).filter(({ j }) => j !== r.choice && j !== r.answer);
        const cheers = ['Nice one!', 'Nailed it!', 'You got it!', 'Boom! Correct!', 'Brilliant!', 'Spot on!'];
        $('#fb').innerHTML = `
          <div class="feedback ${r.correct ? 'good' : 'bad'}">
            <h3>${r.correct ? '✅ ' + cheers[Math.floor(Math.random() * cheers.length)] : '❌ Not quite'}</h3>
            <p><b>${KEYS[r.choice]}.</b> ${esc(r.why[r.choice])}</p>
            ${r.correct ? '' : `<p><b>Correct answer, ${KEYS[r.answer]}.</b> ${esc(r.why[r.answer])}</p>`}
            <details class="others"><summary>Why the other options are wrong</summary><ul>${others.map(({ w, j }) => `<li><b>${KEYS[j]}.</b> ${esc(w)}</li>`).join('')}</ul></details>
          </div>`;
        if (r.correct && quiz.streak > 0 && quiz.streak % 3 === 0) { confetti(60); toast(`🔥 ${quiz.streak} in a row!`); }
        const next = $('#next');
        next.hidden = false;
        $('#fb').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        next.textContent = quiz.i + 1 < n ? 'Next question →' : 'See my results 🎉';
        next.focus({ preventScroll: true });
        view.querySelector('.streak').outerHTML = `<span class="streak ${quiz.streak >= 3 ? 'hot' : ''}">🔥 ${quiz.streak} streak</span>`;
        view.querySelector('.progress i').style.width = `${((quiz.i + 1) / n) * 100}%`;
      } catch (err) {
        toast(err.message);
        locked = false;
        opts.forEach((b) => (b.disabled = false));
      }
    };
    opts.forEach((b) => b.addEventListener('click', () => choose(+b.dataset.k)));
    view.onkeydown = (e) => {
      const k = KEYS.indexOf(e.key.toUpperCase());
      if (k >= 0 && !locked) choose(k);
    };
    $('#next').addEventListener('click', async () => {
      if (quiz.i + 1 < n) { quiz.i++; saveQuiz(); renderQuiz(); return; }
      await finishQuiz();
    });
    $('#quit').addEventListener('click', async () => {
      if (!quiz.results.length) { quiz = null; store.del('fq.quiz'); location.hash = '#/home'; return; }
      await finishQuiz();
    });
    view.focus();
  }

  function saveQuiz() {
    if (!quiz) return;
    const { pending, ...rest } = quiz;
    store.set('fq.quiz', rest);
  }

  let finishing = false;
  async function finishQuiz() {
    if (finishing || !quiz) return;
    finishing = true;
    clearInterval(mockTimer);
    try {
      await Promise.allSettled(quiz.pending || []); // let in-flight mock answers land first
      const { attempt } = await api('quiz/finish', { attemptId: quiz.attemptId });
      lastResult = { attempt, bestStreak: quiz.bestStreak };
      quiz = null;
      store.del('fq.quiz');
      location.hash = '#/results';
    } catch (err) { toast(err.message); } finally { finishing = false; }
  }

  // ---------- results ----------
  function renderResults() {
    if (!lastResult) { location.hash = '#/home'; return; }
    const { attempt: a, bestStreak } = lastResult;
    const msg = a.score === 100 ? ['🏆', 'Perfect score! You are a future business leader!'] : a.score >= 80 ? ['🌟', 'Outstanding work!'] : a.score >= 60 ? ['💪', 'Solid effort, keep it going!'] : ['📚', 'Every quiz makes you sharper. Try again!'];
    const C = 2 * Math.PI * 88;
    view.innerHTML = `
      <section class="results card">
        <div style="font-size:3rem">${msg[0]}</div>
        <h1>${msg[1]}</h1>
        <p class="muted">${levelPill(a.level)} · ${esc(a.topic)}</p>
        <div class="ring"><svg width="200" height="200" viewBox="0 0 200 200"><circle cx="100" cy="100" r="88" fill="none" stroke="#eef2ff" stroke-width="18"/>
          <circle id="arc" cx="100" cy="100" r="88" fill="none" stroke="url(#rg)" stroke-width="18" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="transition:stroke-dashoffset 1.2s ease"/>
          <defs><linearGradient id="rg"><stop offset="0" stop-color="#ffb81c"/><stop offset="1" stop-color="#ff4f8b"/></linearGradient></defs></svg>
          <div class="val"><div>${a.score}%<small>score</small></div></div></div>
        <div class="res-stats"><div><b>${a.correct}/${a.total}</b>correct</div>${a.mode === 'mock'
          ? `<div><b>${a.answered}/${a.total}</b>answered</div><div><b>${fmtDur(a.durationSec)}</b>of ${fmtDur(a.timeLimitSec)}</div>`
          : `<div><b>🔥 ${bestStreak}</b>best streak</div><div><b>${fmtDur(a.durationSec)}</b>time</div>`}</div>
        <div id="areas"></div>
        <div class="row"><button class="btn light" id="review">Review answers</button><a class="btn gold" href="#/home">${a.mode === 'mock' ? 'Back to practice' : 'Play again'}</a><a class="btn" href="#/dashboard">My scores</a></div>
      </section>`;
    showAreaBreakdown(a);
    requestAnimationFrame(() => setTimeout(() => { const arc = $('#arc'); if (arc) arc.style.strokeDashoffset = C * (1 - a.score / 100); }, 60));
    if (a.score >= 60) setTimeout(() => confetti(a.score === 100 ? 220 : 140), 400);
    $('#review').addEventListener('click', () => showReview(a.id));
  }

  // Score by knowledge area (topic), weakest first, so students know what to study next.
  async function showAreaBreakdown(a) {
    let d;
    try { d = await api(`attempt?id=${encodeURIComponent(a.id)}`); } catch { return; }
    const areas = new Map();
    for (const q of d.questions) {
      const t = areas.get(q.topic) || { right: 0, total: 0 };
      t.total++;
      if (q.choice === q.answer) t.right++;
      areas.set(q.topic, t);
    }
    if (areas.size < 2 || !$('#areas')) return;
    const rows = [...areas].map(([topic, t]) => ({ topic, ...t, pct: Math.round((100 * t.right) / t.total) })).sort((x, y) => x.pct - y.pct || y.total - x.total);
    const weak = rows.filter((r) => r.pct < 70).slice(0, 3);
    $('#areas').innerHTML = `
      <div class="areas">
        <h3>Score by knowledge area</h3>
        ${weak.length ? `<p class="muted">Study next: <b>${weak.map((r) => esc(r.topic.replace(/^FBLA /, ''))).join(', ')}</b>. Pick ${weak.length > 1 ? 'one' : 'it'} as the knowledge area in Practice mode.</p>` : '<p class="muted">70% or better in every area. Great balance!</p>'}
        ${rows.map((r) => `<div class="area-row"><span class="area-name">${esc(r.topic)}</span><span class="area-bar"><i class="${scoreClass(r.pct)}" style="width:${r.pct}%"></i></span><span class="area-score">${r.right}/${r.total}</span></div>`).join('')}
      </div>`;
  }

  async function showReview(id, user) {
    openModal('<p>Loading…</p>');
    try {
      const d = await api(`attempt?id=${encodeURIComponent(id)}${user ? '&user=' + encodeURIComponent(user) : ''}`);
      const a = d.attempt;
      $('#modal .modal-body').innerHTML = `
        <h2>Quiz review</h2>
        <p class="muted">${esc(a.displayName)} · ${levelPill(a.level)} · ${esc(a.topic)} · ${fmtDate(a.startedAt)} · ${scoreChip(a)} (${a.correct}/${a.total})</p>
        ${d.questions.map((q, i) => `
          <div class="review-q"><span class="pill">${i + 1} · ${esc(q.topic)}</span><h4>${esc(q.q)}</h4>
            ${q.options.map((o, k) => `
              <div class="opt ${k === q.answer ? 'right' : k === q.choice ? 'wrong' : ''}" style="animation:none"><span class="key">${KEYS[k]}</span><span>${esc(o)}${k === q.choice ? ' <em>(picked)</em>' : ''}</span></div>
              ${k === q.answer || k === q.choice ? `<div class="review-why">${esc(q.why[k])}</div>` : ''}`).join('')}
            ${q.choice == null ? '<p class="muted"><em>Not answered</em></p>' : ''}
          </div>`).join('')}`;
    } catch (err) { $('#modal .modal-body').innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  // ---------- charts ----------
  function lineChart(points) {
    // points: [{score, label}] oldest -> newest
    if (points.length < 2) return '<p class="muted" style="margin:0">Finish at least two quizzes to see your progress chart.</p>';
    const W = 800, H = 200, P = 28;
    const x = (i) => P + (i * (W - 2 * P)) / (points.length - 1);
    const y = (s) => H - P - (s / 100) * (H - 2 * P);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ');
    const area = `${d} L${x(points.length - 1)},${H - P} L${x(0)},${H - P} Z`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Scores over time">
      <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2457ff" stop-opacity=".25"/><stop offset="1" stop-color="#2457ff" stop-opacity="0"/></linearGradient></defs>
      ${[0, 50, 100].map((g) => `<line x1="${P}" x2="${W - P}" y1="${y(g)}" y2="${y(g)}" stroke="#e2e8f0" stroke-dasharray="4 6"/><text x="0" y="${y(g) + 4}" font-size="11" fill="#5b6478">${g}</text>`).join('')}
      <path d="${area}" fill="url(#ag)"/><path d="${d}" fill="none" stroke="#2457ff" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      ${points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.score)}" r="5" fill="#fff" stroke="#2457ff" stroke-width="3" vector-effect="non-scaling-stroke"><title>${esc(p.label)}: ${p.score}%</title></circle>`).join('')}
    </svg>`;
  }

  function statsFor(list) {
    const done = list.filter((a) => a.status === 'finished');
    const scores = done.map((a) => a.score);
    return {
      count: done.length,
      avg: scores.length ? Math.round(scores.reduce((p, c) => p + c, 0) / scores.length) : null,
      best: scores.length ? Math.max(...scores) : null,
      answered: list.reduce((p, a) => p + a.answered, 0),
      correct: list.reduce((p, a) => p + a.correct, 0),
    };
  }

  function attemptsTable(list, { showStudent } = {}) {
    if (!list.length) return `<div class="empty"><div class="emoji">🎯</div><p class="muted">No quizzes yet.</p></div>`;
    return `<div class="table-wrap"><table><thead><tr>${showStudent ? '<th>Student</th>' : ''}<th>Date</th><th>Level</th><th>Topic</th><th>Questions</th><th>Correct</th><th>Score</th><th>Time</th></tr></thead><tbody>
      ${list.map((a) => `<tr class="click" data-id="${esc(a.id)}" data-user="${esc(a.username)}">${showStudent ? `<td><b>${esc(a.displayName)}</b><br><span class="muted">@${esc(a.username)}</span></td>` : ''}
        <td>${fmtDate(a.startedAt)}</td><td>${levelPill(a.level)}</td><td>${esc(a.topic)}</td><td>${a.total}</td><td>${a.correct}/${a.answered}</td><td>${scoreChip(a)}</td><td>${fmtDur(a.durationSec)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  // ---------- student dashboard ----------
  async function renderDashboard() {
    view.innerHTML = `<div class="loading">Loading your scores…</div>`;
    let list;
    try { list = (await api('attempts')).attempts; } catch (err) { view.innerHTML = `<div class="loading">${esc(err.message)}</div>`; return; }
    const s = statsFor(list);
    const levelBest = ['easy', 'medium', 'hard', 'mixed'].map((l) => {
      const sc = list.filter((a) => a.level === l && a.status === 'finished').map((a) => a.score);
      return `<span class="pill ${l}">${LEVELS[l].emoji} ${LEVELS[l].name}: ${sc.length ? Math.max(...sc) + '%' : '—'}</span>`;
    }).join(' ');
    const chron = list.filter((a) => a.status === 'finished').slice().reverse().slice(-20);
    view.innerHTML = `
      <div class="page-head"><div><h1>My scores 📈</h1><p>Only you (and your admin) can see these.</p></div><span class="spacer"></span><a class="btn gold" href="#/home">New quiz</a></div>
      <div class="stats">
        <div class="stat"><div class="l">Quizzes finished</div><div class="n">${s.count}</div></div>
        <div class="stat"><div class="l">Average score</div><div class="n">${s.avg == null ? '—' : s.avg + '%'}</div></div>
        <div class="stat"><div class="l">Best score</div><div class="n">${s.best == null ? '—' : s.best + '%'}</div></div>
        <div class="stat"><div class="l">Questions answered</div><div class="n">${s.answered}</div><div class="s">${s.correct} correct</div></div>
      </div>
      <div class="card chart-wrap"><div class="row" style="margin-bottom:10px"><h3 style="margin:0">Progress</h3><span class="spacer"></span>${levelBest}</div>${lineChart(chron.map((a) => ({ score: a.score, label: fmtDate(a.startedAt) })))}</div>
      <div class="card"><h3>All attempts</h3><p class="muted" style="margin-top:0">Tap a row to review the questions and explanations.</p>${attemptsTable(list)}</div>`;
    view.querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', () => showReview(tr.dataset.id)));
  }

  // ---------- admin ----------
  async function renderAdmin() {
    if (session.user.role !== 'admin') { location.hash = '#/home'; return; }
    view.innerHTML = `<div class="loading">Loading all students…</div>`;
    let data;
    try { data = await api('manage/overview'); } catch (err) { view.innerHTML = `<div class="loading">${esc(err.message)}</div>`; return; }
    const s = statsFor(data.attempts);
    const today = new Date().toDateString();
    const activeToday = new Set(data.attempts.filter((a) => new Date(a.startedAt).toDateString() === today).map((a) => a.username)).size;
    view.innerHTML = `
      <div class="page-head"><div><h1>Admin dashboard 🛡️</h1><p>Every student's attempts and scores.</p></div></div>
      <div class="stats">
        <div class="stat"><div class="l">Students</div><div class="n">${data.students.length}</div><div class="s">${activeToday} active today</div></div>
        <div class="stat"><div class="l">Quizzes finished</div><div class="n">${s.count}</div></div>
        <div class="stat"><div class="l">Average score</div><div class="n">${s.avg == null ? '—' : s.avg + '%'}</div></div>
        <div class="stat"><div class="l">Questions answered</div><div class="n">${s.answered}</div><div class="s">${s.answered ? Math.round((100 * s.correct) / s.answered) : 0}% correct</div></div>
      </div>
      <div class="admin-grid">
        <div class="card"><div class="toolbar"><h3 style="margin:0">Students</h3><span class="spacer"></span><input id="stu-search" placeholder="Search students…" /></div><div id="stu-table"></div></div>
        <div class="card"><div class="toolbar"><h3 style="margin:0">All attempts</h3><span class="spacer"></span>
          <select id="f-student"><option value="">All students</option>${data.students.map((x) => `<option value="${esc(x.username)}">${esc(x.displayName)} (@${esc(x.username)})</option>`).join('')}</select>
          <select id="f-level"><option value="">All levels</option>${Object.entries(LEVELS).map(([k, l]) => `<option value="${k}">${l.name}</option>`).join('')}</select></div>
          <div id="att-table"></div></div>
      </div>`;
    const drawStudents = () => {
      const qy = $('#stu-search').value.trim().toLowerCase();
      const rows = data.students.filter((x) => !qy || x.username.includes(qy) || x.displayName.toLowerCase().includes(qy)).sort((a, b) => (b.lastActive || '').localeCompare(a.lastActive || ''));
      $('#stu-table').innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Joined</th><th>Quizzes</th><th>Average</th><th>Best</th><th>Last active</th><th></th></tr></thead><tbody>
        ${rows.map((x) => `<tr class="click" data-u="${esc(x.username)}"><td><b>${esc(x.displayName)}</b><br><span class="muted">@${esc(x.username)}</span></td><td>${fmtDate(x.createdAt)}</td><td>${x.attempts}</td>
          <td>${x.avgScore == null ? '—' : `<span class="score-chip ${scoreClass(x.avgScore)}">${x.avgScore}%</span>`}</td><td>${x.bestScore == null ? '—' : x.bestScore + '%'}</td><td>${fmtDate(x.lastActive)}</td>
          <td><div class="row" style="flex-wrap:nowrap;gap:6px"><button class="btn light sm" data-reset="${esc(x.username)}">Reset password</button><button class="btn light sm" style="color:var(--bad)" data-del="${esc(x.username)}">Delete</button></div></td></tr>`).join('')}</tbody></table></div>`
        : `<div class="empty"><div class="emoji">👋</div><p class="muted">No students yet. Share the link so they can create accounts.</p></div>`;
      $('#stu-table').querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        $('#f-student').value = tr.dataset.u;
        drawAttempts();
        $('#att-table').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }));
      $('#stu-table').querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => resetPassword(b.dataset.reset)));
      $('#stu-table').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteStudent(b.dataset.del)));
    };
    const drawAttempts = () => {
      const fs = $('#f-student').value, fl = $('#f-level').value;
      const rows = data.attempts.filter((a) => (!fs || a.username === fs) && (!fl || a.level === fl));
      $('#att-table').innerHTML = attemptsTable(rows, { showStudent: true });
      $('#att-table').querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', () => showReview(tr.dataset.id, tr.dataset.user)));
    };
    $('#stu-search').addEventListener('input', drawStudents);
    $('#f-student').addEventListener('change', drawAttempts);
    $('#f-level').addEventListener('change', drawAttempts);
    drawStudents();
    drawAttempts();
  }

  function deleteStudent(username) {
    openModal(`<h2>Delete student?</h2><p>This permanently removes <b>@${esc(username)}</b> and all of their quiz attempts. This can't be undone.</p>
      <p class="error" id="del-err"></p><div class="row"><button class="btn" style="--b:var(--bad)" id="del-yes">Delete student</button><button class="btn light" id="del-no">Cancel</button></div>`);
    $('#del-no').addEventListener('click', () => ($('#modal').hidden = true));
    $('#del-yes').addEventListener('click', async () => {
      try {
        await api('manage/delete-student', { username });
        $('#modal').hidden = true;
        toast(`Deleted @${username}`);
        renderAdmin();
      } catch (err) { $('#del-err').textContent = err.message; }
    });
  }

  function resetPassword(username) {
    openModal(`<h2>Reset password</h2><p class="muted">Set a new password for <b>@${esc(username)}</b>, then share it with the student.</p>
      <form id="rp"><label class="field" for="rp-pw">New password</label><input id="rp-pw" type="text" minlength="6" required autocomplete="off" />
      <p class="error" id="rp-err"></p><button class="btn gold">Save new password</button></form>`);
    $('#rp').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('manage/reset-password', { username, password: $('#rp-pw').value });
        $('#modal').hidden = true;
        toast(`Password updated for @${username}`);
      } catch (err) { $('#rp-err').textContent = err.message; }
    });
  }


  // ---------- install as an app ----------
  let installPrompt = null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function refreshInstallButtons() {
    const show = !standalone() && (installPrompt || isIOS);
    document.querySelectorAll('.install-btn').forEach((b) => (b.hidden = !show));
  }
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; refreshInstallButtons(); });
  addEventListener('appinstalled', () => { installPrompt = null; refreshInstallButtons(); toast('🎉 FBLA Quest is installed!'); });
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('.install-btn')) return;
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      refreshInstallButtons();
    } else if (isIOS) {
      openModal(`<h2>Add FBLA Quest to your Home Screen</h2>
        <ol style="line-height:1.9;font-size:1.05rem">
          <li>Tap the <b>Share</b> button <span aria-hidden="true">(the square with an arrow ⬆️)</span> in Safari.</li>
          <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
          <li>Tap <b>Add</b>. The FBLA Quest icon appears on your Home Screen.</li>
        </ol>`);
    }
  });
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

  render();
  refreshInstallButtons();
})();
