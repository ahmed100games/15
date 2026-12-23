(function () {
  'use strict';

  /* ============ إعدادات ============ */
  const AKEY = 'mrFXKw.Wsm-Ow:QnWeLlzDgUIopm0nTKHJi1GN-r_Fd3d4nwrNvM-Gkvg';
  const NS = 'case15';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const SOL = CASE.solution;

  const ROLE_INFO = {
    field: {
      name: 'المحقق الميداني',
      short: 'ميداني',
      desc: 'إنت في الغرفة. شايف المكان بعينك: الأثاث، الآثار، الأبواب، ومين كان فين. الورق والتقارير مش عندك.'
    },
    lab: {
      name: 'محلل المعمل',
      short: 'معمل',
      desc: 'إنت في المعمل والأرشيف. معاك التشريح والسجلات والتحاليل. مفيش حاجة بتشوفها بعينك، بس الورق بيقول كل حاجة.'
    }
  };

  const S = {
    pid: null,
    nick: '',
    code: null,
    isHost: false,
    role: null,
    state: null,
    chat: [],
    ably: null,
    ch: null,
    members: [],
    picks: { suspect: null, method: null, motive: null },
    shownResult: null,
    timer: null,
    screen: 'scr-home'
  };

  const $ = (id) => document.getElementById(id);
  window.__C15 = S;
  const ar = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

  /* ============ أدوات ============ */
  function show(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
    S.screen = id;
    window.scrollTo(0, 0);
  }

  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms || 3200);
  }

  function openModal(id) { $(id).hidden = false; }
  function closeModal(id) { $(id).hidden = true; }

  function genCode() {
    let out = '';
    for (let i = 0; i < 4; i++) out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return out;
  }

  function readNick() {
    const v = ($('nick').value || '').trim().slice(0, 16);
    if (!v) { $('home-hint').textContent = 'اكتب اسمك الأول.'; $('nick').focus(); return null; }
    localStorage.setItem('c15_nick', v);
    return v;
  }

  function cardById(id) {
    const all = CASE.cards.field.concat(CASE.cards.lab);
    return all.find((c) => c.id === id) || null;
  }

  function otherId() {
    if (!S.state) return null;
    return Object.keys(S.state.players).find((id) => id !== S.pid) || null;
  }

  /* ============ الاتصال ============ */
  function connect(code, isHost) {
    S.code = code;
    S.isHost = isHost;

    const lib = window.AblyPubSub || window.Ably;
    if (!lib) { toast('مكتبة الاتصال مش محمّلة. حدّث الصفحة.', 6000); return; }
    const opts = {
      key: AKEY,
      clientId: S.pid,
      echoMessages: false,
      disconnectedRetryTimeout: 4000,
      suspendedRetryTimeout: 8000
    };
    const ably = typeof lib.createClient === 'function' ? lib.createClient(opts) : new lib.Realtime(opts);
    S.ably = ably;

    const ch = ably.channels.get(NS + ':room:' + code);
    S.ch = ch;

    ch.subscribe(onMessage);
    ch.presence.subscribe(() => refreshMembers());

    ably.connection.on('failed', () => toast('الاتصال بالسيرفر اتقطع. حدّث الصفحة وجرب تاني.', 6000));
    ably.connection.on('disconnected', () => toast('الشبكة فصلت… بحاول أرجع.', 3000));
    ably.connection.on('connected', () => { if (S.code) refreshMembers(); });

    ch.attach()
      .then(async () => {
        await ch.presence.enter({ nick: S.nick, host: isHost });
        try {
          const h = await ch.history({ limit: 40, direction: 'backwards' });
          const items = (h.items || []).slice().reverse();
          items.forEach((it) => {
            const d = it.data;
            if (!d) return;
            if (d.t === 'chat' && !S.chat.some((m) => m.ts === d.ts && m.from === d.from)) pushChat(d);
          });
        } catch (e) { /* التاريخ اختياري */ }
        publish({ t: 'hello', from: S.pid });
        await refreshMembers();
        setTimeout(roomCheck, 3000);
      })
      .catch((err) => {
        toast('مش قادر أوصل للسيرفر: ' + (err && err.message ? err.message : 'خطأ'), 6000);
      });
  }

  function publish(data) {
    if (!S.ch) return;
    S.ch.publish('m', data).catch(() => {});
  }

  function sendIntent(kind, extra) {
    const d = Object.assign({ t: 'intent', kind: kind, from: S.pid }, extra || {});
    if (S.isHost) hostIntent(d);
    else publish(d);
  }

  async function refreshMembers() {
    if (!S.ch) return;
    try {
      const set = await S.ch.presence.get();
      S.members = (set || []).map((m) => ({ clientId: m.clientId, data: m.data || {} }));
      S.members.sort((a, b) => (b.data.host ? 1 : 0) - (a.data.host ? 1 : 0));
    } catch (e) { return; }
    if (S.state && !S.isHost) {
      S.hostGone = !S.members.some((m) => m.data && m.data.host);
      renderAccuseStatus();
    }
    renderPlayers();
    renderPartner();
    if (S.state && S.state.phase === 'lobby') renderLobbyButtons();
    if (!S.isHost && !S.state) roomCheck();
  }

  function roomCheck() {
    if (S.state || S.isHost) return;
    const host = S.members.find((m) => m.data.host);
    if (!host) {
      teardown();
      show('scr-home');
      $('home-hint').textContent = 'مفيش غرفة شغالة بالكود ده. اتأكد من الكود أو اطلب من صاحبك يعمل غرفة جديدة.';
    }
  }

  function teardown() {
    try { if (S.ch) S.ch.presence.leave(); } catch (e) {}
    try { if (S.ably) S.ably.close(); } catch (e) {}
    S.ch = null; S.ably = null; S.state = null; S.role = null;
    S.code = null; S.isHost = false; S.members = []; S.chat = [];
    S.shownResult = null;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
    sessionStorage.removeItem('c15_room');
    sessionStorage.removeItem('c15_host');
  }

  /* ============ الرسائل ============ */
  function onMessage(msg) {
    const d = msg && msg.data;
    if (!d || !d.t) return;
    if (d.from === S.pid && d.t !== 'state') return;

    if (d.t === 'state') { adoptState(d.state); return; }
    if (d.t === 'hello') { if (S.state) sendState(); return; }
    if (d.t === 'chat') { pushChat(d); return; }
    if (d.t === 'intent') { hostIntent(d); return; }
  }

  function sendState() {
    if (S.state) publish({ t: 'state', state: S.state, from: S.pid });
  }

  function adoptState(st) {
    if (!st) return;
    if (S.state && typeof st.rev === 'number' && typeof S.state.rev === 'number' && st.rev < S.state.rev) return;
    S.state = st;
    S.hostGone = false;
    const me = st.players && st.players[S.pid];
    if (me && me.role) S.role = me.role;
    persistState();
    renderAll();
  }

  function persistState() {
    try {
      if (S.state && S.code) localStorage.setItem('c15_state_' + S.code, JSON.stringify(S.state));
    } catch (e) {}
  }

  function bump() {
    if (!S.isHost || !S.state) return;
    S.state.rev = (S.state.rev || 0) + 1;
    persistState();
    sendState();
    renderAll();
  }

  /* ============ منطق صاحب الغرفة ============ */
  function hostIntent(d) {
    if (!S.isHost || !S.state) return;
    switch (d.kind) {
      case 'start':
        startGame();
        break;
      case 'share': {
        const id = d.cardId;
        if (!id) return;
        if (!CASE.cards.field.concat(CASE.cards.lab).some((c) => c.id === id)) return;
        if (S.state.shared.some((x) => x.id === id)) return;
        S.state.shared.push({ id: id, by: d.from });
        bump();
        break;
      }
      case 'accuse': {
        if (!d.picks || !d.picks.suspect || !d.picks.method || !d.picks.motive) return;
        S.state.accusations[d.from] = d.picks;
        evaluate();
        bump();
        break;
      }
      case 'retry':
        S.state.accusations = {};
        S.state.result = null;
        S.shownResult = null;
        bump();
        break;
    }
  }

  function startGame() {
    if (!S.state || S.state.phase !== 'lobby') return;
    const members = S.members.slice(0, 2);
    if (members.length < 2) return;

    const roles = Math.random() < 0.5 ? ['field', 'lab'] : ['lab', 'field'];
    const players = {};
    members.forEach((m, i) => {
      players[m.clientId] = { nick: (m.data && m.data.nick) || 'لاعب', role: roles[i] };
    });

    S.state.players = players;
    S.state.phase = 'playing';
    S.state.startedAt = Date.now();
    S.state.shared = [];
    S.state.accusations = {};
    S.state.result = null;
    bump();
  }

  function evaluate() {
    const ids = Object.keys(S.state.players);
    if (!ids.length) return;
    if (!ids.every((id) => S.state.accusations[id])) return;

    const ok = ids.every((id) => {
      const p = S.state.accusations[id];
      return p.suspect === SOL.suspect && p.method === SOL.method && p.motive === SOL.motive;
    });

    S.state.result = { ok: ok, at: Date.now() };
    if (ok) {
      S.state.phase = 'ended';
      S.state.endedAt = Date.now();
    }
  }

  /* ============ الرسم ============ */
  function renderAll() {
    if (!S.state) return;
    const meNow = S.state.players && S.state.players[S.pid];
    if (meNow && meNow.role) S.role = meNow.role;

    if (S.state.phase === 'lobby') {
      if (S.screen !== 'scr-lobby') show('scr-lobby');
      $('room-code').textContent = S.code || '----';
      renderPlayers();
      renderLobbyButtons();
      return;
    }

    if (!S.state.result && !$('m-result').hidden) closeModal('m-result');

    if (S.state.phase === 'playing' || S.state.phase === 'ended') {
      if (S.screen !== 'scr-game' && S.screen !== 'scr-end') show('scr-game');
      renderGame();
      if (S.state.result && !S.state.result.ok) renderFail();
      if (S.state.result && S.state.result.ok) renderEnd();
    }
  }

  function renderLobbyButtons() {
    const count = S.members.length;
    const start = $('btn-start');
    if (S.isHost) {
      start.style.display = '';
      start.disabled = count < 2;
      $('lobby-hint').textContent = count < 2
        ? 'لازم تكونوا اتنين عشان القضية تبدأ.'
        : 'صاحبك وصل. اضغط ابدأ.';
      $('lobby-note').textContent = count < 2 ? 'مستنيين صاحبك يدخل...' : 'كلكم موجودين.';
    } else {
      start.style.display = 'none';
      $('lobby-hint').textContent = 'مستني صاحب الغرفة يبدأ القضية.';
      $('lobby-note').textContent = count < 2 ? 'مستنيين صاحب الغرفة...' : 'انتوا اتنين. مستنيين البداية...';
    }
  }

  function renderPlayers() {
    const wrap = $('players');
    if (!wrap) return;
    wrap.innerHTML = '';
    const list = S.members.slice();
    const count = Math.max(2, list.length);
    for (let i = 0; i < count; i++) {
      const m = list[i];
      const el = document.createElement('div');
      el.className = 'player' + (m ? '' : ' empty');
      const av = document.createElement('div');
      av.className = 'avatar';
      av.textContent = m ? ((m.data && m.data.nick) || '؟').slice(0, 1) : '؟';
      const box = document.createElement('div');
      const nm = document.createElement('div');
      nm.className = 'pname';
      nm.textContent = m ? ((m.data && m.data.nick) || 'لاعب') : 'مكان فاضي';
      const mt = document.createElement('div');
      mt.className = 'pmeta';
      if (m) {
        const isMe = m.clientId === S.pid;
        const isHost = !!(m.data && m.data.host);
        mt.textContent = (isMe ? 'إنت' : 'متصل') + (isHost ? ' · صاحب الغرفة' : '');
      } else {
        mt.textContent = 'مستني حد يدخل';
      }
      box.appendChild(nm);
      box.appendChild(mt);
      el.appendChild(av);
      el.appendChild(box);
      wrap.appendChild(el);
    }
  }

  function renderPartner() {
    const el = $('partner');
    if (!el || !S.state) return;
    const oid = otherId();
    const p = oid && S.state.players[oid];
    el.textContent = p ? 'معاك: ' + p.nick : '';
  }

  function renderGame() {
    if (!S.state) return;
    const info = ROLE_INFO[S.role];
    $('role-chip').textContent = info ? info.short : '—';
    $('my-role-name').textContent = info ? info.name : 'الدور لسه بيتوزع';
    $('role-desc').textContent = info ? info.desc : '';
    $('room-tag').textContent = S.code || '····';
    $('case-brief').innerHTML = CASE.brief;
    renderPartner();
    renderMyCards();
    renderShared();
    renderAccuseStatus();
    startTimer();
  }

  function renderMyCards() {
    const wrap = $('my-cards');
    if (!wrap) return;
    wrap.innerHTML = '';
    const mine = (S.role && CASE.cards[S.role]) || [];
    const sharedIds = new Set((S.state.shared || []).map((x) => x.id));

    if (!mine.length) {
      wrap.innerHTML = '<p class="empty-note">الدور بيتوزع أول ما القضية تبدأ.</p>';
      return;
    }

    mine.forEach((c) => {
      const card = document.createElement('article');
      card.className = 'card' + (sharedIds.has(c.id) ? ' shared' : '');

      const top = document.createElement('div');
      top.className = 'c-top';
      const ico = document.createElement('span');
      ico.className = 'c-ico';
      ico.textContent = c.ico || '•';
      const title = document.createElement('span');
      title.className = 'c-title';
      title.textContent = c.title;
      top.appendChild(ico);
      top.appendChild(title);

      const body = document.createElement('div');
      body.className = 'c-body';
      body.textContent = c.body;

      const foot = document.createElement('div');
      foot.className = 'c-foot';
      const by = document.createElement('span');
      by.className = 'c-by';
      by.textContent = sharedIds.has(c.id) ? 'متشارك مع صاحبك' : '';
      const btn = document.createElement('button');
      btn.className = 'share-btn' + (sharedIds.has(c.id) ? ' done' : '');
      btn.textContent = sharedIds.has(c.id) ? 'اتشارك ✓' : 'شارك';
      if (!sharedIds.has(c.id)) {
        btn.addEventListener('click', () => {
          btn.disabled = true;
          btn.textContent = 'بيتبعت…';
          sendIntent('share', { cardId: c.id });
        });
      }
      foot.appendChild(by);
      foot.appendChild(btn);

      card.appendChild(top);
      card.appendChild(body);
      card.appendChild(foot);
      wrap.appendChild(card);
    });
  }

  function renderShared() {
    const wrap = $('shared-cards');
    if (!wrap) return;
    wrap.innerHTML = '';
    const shared = (S.state.shared || []).slice().reverse();
    $('shared-count').textContent = ar(shared.length);
    const board = $('board');
    if (shared.length > (S.lastShared || 0) && board && board.dataset.tab !== 'shared') {
      const dot = $('tab-dot');
      if (dot) dot.hidden = false;
    }
    S.lastShared = shared.length;

    if (!shared.length) {
      wrap.innerHTML = '<p class="empty-note">لسه مفيش أدلة متشاركة. اضغط «شارك» على أي دليل عندك.</p>';
      return;
    }

    shared.forEach((item) => {
      const c = cardById(item.id);
      if (!c) return;
      const card = document.createElement('article');
      card.className = 'card shared compact';
      const top = document.createElement('div');
      top.className = 'c-top';
      const ico = document.createElement('span');
      ico.className = 'c-ico';
      ico.textContent = c.ico || '•';
      const title = document.createElement('span');
      title.className = 'c-title';
      title.textContent = c.title;
      top.appendChild(ico);
      top.appendChild(title);
      const body = document.createElement('div');
      body.className = 'c-body';
      body.textContent = c.body;
      const foot = document.createElement('div');
      foot.className = 'c-foot';
      const by = document.createElement('span');
      by.className = 'c-by';
      const who = S.state.players && S.state.players[item.by];
      by.textContent = 'من: ' + (who ? who.nick : 'لاعب');
      foot.appendChild(by);
      card.appendChild(top);
      card.appendChild(body);
      card.appendChild(foot);
      wrap.appendChild(card);
    });
  }

  function renderAccuseStatus() {
    const el = $('accuse-status');
    if (!el || !S.state) return;
    const acc = S.state.accusations || {};
    const mine = acc[S.pid];
    const oid = otherId();
    const theirs = oid ? acc[oid] : null;

    if (S.state.result && S.state.result.ok) {
      el.className = 'accuse-status ok';
      el.textContent = 'القضية اتقفلت.';
      return;
    }
    if (S.hostGone) {
      el.className = 'accuse-status';
      el.textContent = 'صاحب الغرفة فصل. استناه يرجع عشان تكملوا.';
      return;
    }
    if (mine && theirs) { el.className = 'accuse-status'; el.textContent = 'الاتنين بعتوا. النتيجة ظهرت.'; return; }
    if (mine) { el.className = 'accuse-status ok'; el.textContent = 'إنت بعت الاتهام. مستني صاحبك.'; return; }
    if (theirs) { el.className = 'accuse-status'; el.textContent = 'صاحبك بعت اتهامه. دورك.'; return; }
    el.className = 'accuse-status';
    el.textContent = 'لما تجمعوا الأدلة، افتحوا ملف الاتهام.';
  }

  function setTab(t) {
    const board = $('board');
    if (!board) return;
    board.dataset.tab = t;
    document.querySelectorAll('.mtab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    if (t === 'chat') {
      $('tab-dot-chat').hidden = true;
      const box = $('chat');
      box.scrollTop = box.scrollHeight;
    }
    if (t === 'shared') $('tab-dot').hidden = true;
  }

  function startTimer() {
    if (S.timer) return;
    const tick = () => {
      const el = $('timer');
      if (!el || !S.state || !S.state.startedAt) return;
      const end = S.state.endedAt || Date.now();
      const sec = Math.max(0, Math.floor((end - S.state.startedAt) / 1000));
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      el.textContent = ar(mm + ':' + ss);
    };
    tick();
    S.timer = setInterval(tick, 1000);
  }

  /* ============ نهاية ============ */
  function renderFail() {
    const r = S.state.result;
    if (S.shownResult === r.at) return;
    S.shownResult = r.at;
    $('res-title').textContent = 'الاتهام مش مظبوط';
    $('res-text').textContent = 'مين أو إزاي أو ليه — واحد من التلاتة غلط. راجعوا الأدلة اللي اتشاركت، واتكلموا تاني، وبعدين حاولوا مرة كمان.';
    openModal('m-result');
  }

  function renderEnd() {
    const st = S.state;
    $('toast').hidden = true;
    const sec = Math.max(0, Math.floor(((st.endedAt || Date.now()) - st.startedAt) / 1000));
    const mm = Math.floor(sec / 60), ss = sec % 60;

    $('end-title').textContent = CASE.ending.title;
    const body = $('end-body');
    body.innerHTML = '';
    const p1 = document.createElement('p');
    p1.textContent = CASE.ending.intro;
    body.appendChild(p1);

    const ul = document.createElement('ul');
    ul.className = 'chain';
    CASE.ending.chain.forEach((line) => {
      const li = document.createElement('li');
      li.textContent = line;
      ul.appendChild(li);
    });
    body.appendChild(ul);

    const p2 = document.createElement('p');
    p2.textContent = CASE.ending.closing;
    body.appendChild(p2);

    const stats = $('end-stats');
    stats.innerHTML = '';
    const items = [
      ['الوقت', ar(mm + ':' + String(ss).padStart(2, '0'))],
      ['الغرفة', S.code || '—'],
      ['اللاعبين', ar(Object.keys(st.players || {}).length)]
    ];
    items.forEach(([k, v]) => {
      const d = document.createElement('div');
      d.className = 'stat';
      d.innerHTML = '<b></b><span></span>';
      d.querySelector('b').textContent = v;
      d.querySelector('span').textContent = k;
      stats.appendChild(d);
    });

    show('scr-end');
  }

  /* ============ الشات ============ */
  function pushChat(d) {
    const isNew = !S.chat.some((m) => m.ts === d.ts && m.from === d.from);
    if (isNew && d.from !== S.pid) {
      const board = $('board');
      if (board && board.dataset.tab !== 'chat') $('tab-dot-chat').hidden = false;
    }
    S.chat.push(d);
    if (S.chat.length > 200) S.chat.shift();
    const box = $('chat');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'msg ' + (d.from === S.pid ? 'me' : 'them');
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = d.nick || 'لاعب';
    const body = document.createElement('span');
    body.textContent = d.text;
    el.appendChild(who);
    el.appendChild(body);
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  }

  function sendChat() {
    const input = $('chat-input');
    const text = (input.value || '').trim().slice(0, 300);
    if (!text) return;
    const d = { t: 'chat', from: S.pid, nick: S.nick, text: text, ts: Date.now() };
    publish(d);
    pushChat(d);
    input.value = '';
  }

  /* ============ الاتهام ============ */
  function buildOptions() {
    fillGroup('opt-suspect', CASE.suspects.map((s) => ({ id: s.id, name: s.name, meta: s.role })), 'suspect');
    fillGroup('opt-method', CASE.methods.map((m) => ({ id: m.id, name: m.label, meta: '' })), 'method');
    fillGroup('opt-motive', CASE.motives.map((m) => ({ id: m.id, name: m.label, meta: '' })), 'motive');
    $('btn-accuse-send').disabled = !(S.picks.suspect && S.picks.method && S.picks.motive);
  }

  function fillGroup(wrapId, items, key) {
    const wrap = $(wrapId);
    wrap.innerHTML = '';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'opt' + (S.picks[key] === it.id ? ' sel' : '');
      b.dataset.id = it.id;

      const av = document.createElement('span');
      av.className = 'o-av';
      av.textContent = it.name.slice(0, 1);

      const main = document.createElement('span');
      main.className = 'o-main';
      const nm = document.createElement('span');
      nm.className = 'o-name';
      nm.textContent = it.name;
      main.appendChild(nm);
      if (it.meta) {
        const mt = document.createElement('span');
        mt.className = 'o-meta';
        mt.textContent = it.meta;
        main.appendChild(document.createElement('br'));
        main.appendChild(mt);
      }

      b.appendChild(av);
      b.appendChild(main);
      b.addEventListener('click', () => {
        S.picks[key] = it.id;
        Array.from(wrap.children).forEach((c) => c.classList.toggle('sel', c.dataset.id === it.id));
        $('btn-accuse-send').disabled = !(S.picks.suspect && S.picks.method && S.picks.motive);
      });
      wrap.appendChild(b);
    });
  }

  function openAccuse() {
    if (!S.state || S.state.phase !== 'playing') return;
    if (S.state.accusations && S.state.accusations[S.pid]) {
      toast('إنت بعت اتهامك خلاص. مستني صاحبك.');
      return;
    }
    buildOptions();
    openModal('m-accuse');
  }

  function sendAccusation() {
    if (!(S.picks.suspect && S.picks.method && S.picks.motive)) return;
    sendIntent('accuse', { picks: { suspect: S.picks.suspect, method: S.picks.method, motive: S.picks.motive } });
    closeModal('m-accuse');
    toast('اتبعت. مستني صاحبك يبعت اتهامه.');
  }

  /* ============ الأزرار ============ */
  function bind() {
    $('btn-create').addEventListener('click', () => {
      const nick = readNick();
      if (!nick) return;
      S.nick = nick;
      const code = genCode();
      S.state = {
        code: code, rev: 1, phase: 'lobby', hostId: S.pid,
        players: {}, shared: [], accusations: {}, startedAt: 0, endedAt: 0, result: null
      };
      sessionStorage.setItem('c15_room', code);
      sessionStorage.setItem('c15_host', '1');
      show('scr-lobby');
      $('room-code').textContent = code;
      connect(code, true);
    });

    $('btn-join').addEventListener('click', () => {
      const nick = readNick();
      if (!nick) return;
      const code = ($('code-input').value || '').trim().toUpperCase();
      if (code.length !== 4) { $('home-hint').textContent = 'الكود ٤ حروف. اتأكد منه.'; return; }
      S.nick = nick;
      S.state = null;
      sessionStorage.setItem('c15_room', code);
      sessionStorage.setItem('c15_host', '0');
      show('scr-lobby');
      $('room-code').textContent = code;
      $('lobby-note').textContent = 'بدور على الغرفة...';
      connect(code, false);
    });

    $('btn-start').addEventListener('click', () => sendIntent('start'));
    $('btn-copy').addEventListener('click', () => copyText(inviteLink(), 'لينك الدعوة اتنسخ'));
    $('btn-copy-code').addEventListener('click', () => copyText(S.code || '', 'الكود اتنسخ'));
    $('btn-leave').addEventListener('click', () => { teardown(); show('scr-home'); });
    $('btn-rules').addEventListener('click', () => openModal('m-rules'));
    $('btn-accuse').addEventListener('click', openAccuse);
    $('btn-accuse-send').addEventListener('click', sendAccusation);
    $('btn-retry').addEventListener('click', () => {
      closeModal('m-result');
      S.picks = { suspect: null, method: null, motive: null };
      sendIntent('retry');
    });
    $('btn-again').addEventListener('click', () => { teardown(); location.href = location.pathname; });

    $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); sendChat(); });

    document.querySelectorAll('.mtab').forEach((b) => {
      b.addEventListener('click', () => setTab(b.dataset.tab));
    });

    document.querySelectorAll('[data-close]').forEach((b) => {
      b.addEventListener('click', () => closeModal(b.dataset.close));
    });

    document.querySelectorAll('.modal').forEach((m) => {
      m.addEventListener('click', (e) => { if (e.target === m && m.id !== 'm-result') m.hidden = true; });
    });

    $('code-input').addEventListener('input', (e) => {
      e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });
  }

  function inviteLink() {
    return location.origin + location.pathname + '?room=' + (S.code || '');
  }

  function copyText(text, okMsg) {
    if (!text) return;
    const done = () => toast(okMsg || 'اتنسخ');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('انسخ اللينك يدوي: ' + text, 6000); }
    document.body.removeChild(ta);
  }

  /* ============ بدء ============ */
  function init() {
    S.pid = sessionStorage.getItem('c15_pid');
    if (!S.pid) {
      S.pid = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem('c15_pid', S.pid);
    }

    $('nick').value = localStorage.getItem('c15_nick') || '';

    const room = new URLSearchParams(location.search).get('room');
    if (room) {
      $('code-input').value = room.toUpperCase().slice(0, 4);
      $('home-hint').textContent = 'الكود اتحدد من اللينك: ' + room.toUpperCase() + '. اكتب اسمك واضغط ادخل.';
    }

    bind();

    var savedRoom = sessionStorage.getItem('c15_room');
    var savedHost = sessionStorage.getItem('c15_host') === '1';
    if (savedRoom && savedRoom.length === 4 && $('nick').value) {
      S.nick = $('nick').value;
      var cached = localStorage.getItem('c15_state_' + savedRoom);
      if (cached) { try { S.state = JSON.parse(cached); } catch (e) {} }
      show('scr-lobby');
      $('room-code').textContent = savedRoom;
      $('lobby-note').textContent = 'برجع للغرفة...';
      connect(savedRoom, savedHost);
      return;
    }

    show('scr-home');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
