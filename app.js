/* 推料小牛 監控台：畫面邏輯
 *
 * 即時巡邏的資料流：資料來源 → 一行一行的事件文字 → onLine() → 畫面
 * 現在的資料來源是下面的 runPatrol()（模擬小車）。之後接實車時，把序列埠讀到的每一行
 * 一樣丟給 onLine() 就可以，其他畫面不用改。
 *
 * 顏色只有三個意思：紅＝人要去看的地方，藍＝感測器量到的值，螢光黃＝現在在哪裡。
 */
(function () {
  'use strict';

  const F = window.FeedData, C = window.Charts, h = C.h;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const NAMES = ['牛位 1', '牛位 2', '牛位 3', '牛位 4'];
  const INK = '#141414', RED = '#d92b1c', BLUE = '#1746c7', GREY = '#a8a8a8';
  const now0 = new Date();

  const state = {
    tab: 'live', range: 30, selStall: 0, recShown: 60,
    records: F.generate(now0),
    feed: [true, false, true, false],        // 預設第 1、3 格有飼料
    speed: 1, running: false, samples: [], cur: null,
    timing: loadTiming(),
  };
  let model = null;

  function loadTiming() {
    const def = { travel: 3, sense: 1.5, push: 4 };
    try { return Object.assign(def, JSON.parse(localStorage.getItem('feedbot.timing') || '{}')); } catch (e) { return def; }
  }
  function recompute() {
    const daily = F.dailyCounts(state.records);
    const an = F.analyze(daily);
    model = { daily, an, episodes: an.flatMap((a) => a.episodes) };
  }
  const dirWord = (d) => (d > 0 ? '剩料偏高' : '剩料偏低');
  function stamp(kind, label, parent) { return h('span', 'stamp stamp-' + kind, parent, label); }
  const md = (day) => F.fmtMD(F.dayDate(day, now0));
  function dayTicks(from, n) {
    const step = n <= 7 ? 1 : n <= 30 ? 5 : 10, t = [];
    for (let i = n - 1; i >= 0; i -= step) t.push({ i, label: md(from + i) });
    return t;
  }

  /* ================= 分頁 ================= */
  const tabs = $$('[role="tab"]'), panels = $$('[role="tabpanel"]');
  const nativeFocusgroup = Object.hasOwn(HTMLElement.prototype, 'focusGroup');
  function selectTab(tab) {
    if (tab.getAttribute('aria-selected') === 'true' && state.tab === tab.dataset.tab) return;
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.toggleAttribute('focusgroupstart', on);
      if (!nativeFocusgroup) t.tabIndex = on ? 0 : -1;
    });
    panels.forEach((p) => { p.hidden = p.getAttribute('aria-labelledby') !== tab.id; });
    state.tab = tab.dataset.tab;
    history.replaceState(null, '', '#' + state.tab);
    C.hideTip();
    render();
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('focus', () => selectTab(t));          // 選取跟著焦點走
    if (!nativeFocusgroup) {
      t.tabIndex = t.getAttribute('aria-selected') === 'true' ? 0 : -1;
      t.addEventListener('keydown', (e) => {
        const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        let j = null;
        if (move) j = (i + move + tabs.length) % tabs.length;
        if (e.key === 'Home') j = 0;
        if (e.key === 'End') j = tabs.length - 1;
        if (j == null) return;
        e.preventDefault();
        tabs[j].focus();
      });
    }
  });
  function gotoTab(name) { const t = tabs.find((x) => x.dataset.tab === name); if (t) { selectTab(t); window.scrollTo(0, 0); } }
  window.addEventListener('hashchange', () => gotoTab(location.hash.slice(1)));

  function render() {
    if (state.tab === 'live') renderLiveChart();
    else if (state.tab === 'trend') renderTrend();
    else if (state.tab === 'health') renderHealth();
    else if (state.tab === 'records') renderRecords();
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });

  $$('[data-toggle-table]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = btn.closest('.sec'), on = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '圖表' : '表格';
      sec.querySelectorAll('.chart, .legend, .scale').forEach((n) => { n.hidden = on; });
      sec.querySelector('.tablewrap').hidden = !on;
      render();
    });
  });

  /* ================= 時鐘 ================= */
  function tickClock() {
    const d = new Date(), w = '日一二三四五六'[d.getDay()];
    $('#clock').textContent = F.fmtMD(d) + '（' + w + '）' + d.toTimeString().slice(0, 8);
  }
  tickClock(); setInterval(tickClock, 1000);

  /* ================= 走道平面圖 ================= */
  const X0 = 70, XEND = 930, STALLX = [180, 400, 620, 840], TY = 236, PILE_Y = 160, FENCE_Y = 100, PUSH_DY = 36;
  const scene = $('#scene');
  const robot = { x: X0, arm: 0, sensing: false };
  const piles = STALLX.map(() => ({ present: false, pushP: 0, dist: 7 }));
  let robotG, armG, beamG, coneText, pileG = [];

  function buildScene() {
    const s = [];
    // 方格紙底
    s.push('<defs><pattern id="gp" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#e4eaf0" stroke-width="1"/></pattern></defs>');
    s.push('<rect width="1000" height="312" fill="url(#gp)"/>');
    // 走道上鋪的白紙和黑膠帶，照實車的測試場地畫
    s.push('<rect x="36" y="204" width="928" height="64" fill="#ffffff" stroke="#bdbdbd" stroke-width="1"/>');
    s.push('<text x="10" y="62" font-size="12" fill="#5c5c5c">牛欄</text>');
    s.push('<text x="10" y="152" font-size="12" fill="#5c5c5c">飼料區</text>');
    s.push('<text x="10" y="196" font-size="12" fill="#5c5c5c">走道</text>');
    for (let k = 0; k <= 4; k++) s.push('<line x1="' + (70 + k * 220) + '" y1="16" x2="' + (70 + k * 220) + '" y2="' + FENCE_Y + '" stroke="' + INK + '" stroke-width="1"/>');
    s.push('<line x1="50" y1="' + FENCE_Y + '" x2="970" y2="' + FENCE_Y + '" stroke="' + INK + '" stroke-width="3"/>');
    STALLX.forEach((x, i) => {
      s.push('<text x="' + (x - 100) + '" y="38" font-size="16" font-weight="700" fill="' + INK + '">牛位 ' + (i + 1) + '</text>');
      const ep = model.episodes.find((e) => e.active && e.stall === i);
      if (ep) {
        const c = ep.dir > 0 ? RED : BLUE;
        s.push('<g transform="rotate(-3 ' + (x + 62) + ' 33)"><rect x="' + (x + 24) + '" y="22" width="76" height="22" fill="#ffffff" stroke="' + c + '" stroke-width="1.5"/>' +
          '<text x="' + (x + 62) + '" y="38" font-size="13" font-weight="700" text-anchor="middle" fill="' + c + '">' + dirWord(ep.dir) + '</text></g>');
      }
      // 牛頭：線稿，從柵欄探出來
      s.push('<ellipse cx="' + (x - 15) + '" cy="80" rx="6" ry="3.5" fill="#ffffff" stroke="' + INK + '" stroke-width="1.4"/><ellipse cx="' + (x + 15) + '" cy="80" rx="6" ry="3.5" fill="#ffffff" stroke="' + INK + '" stroke-width="1.4"/>');
      s.push('<ellipse cx="' + x + '" cy="94" rx="13" ry="17" fill="#ffffff" stroke="' + INK + '" stroke-width="1.6"/><ellipse cx="' + x + '" cy="106" rx="7" ry="4" fill="none" stroke="' + INK + '" stroke-width="1.2"/>');
    });
    // 黑線與牛位的橫線標記
    s.push('<line x1="50" y1="' + TY + '" x2="950" y2="' + TY + '" stroke="' + INK + '" stroke-width="6"/>');
    STALLX.forEach((x) => s.push('<line x1="' + x + '" y1="' + (TY - 20) + '" x2="' + x + '" y2="' + (TY + 20) + '" stroke="' + INK + '" stroke-width="6"/>'));
    s.push('<text x="' + X0 + '" y="295" font-size="12" text-anchor="middle" fill="#5c5c5c">起點</text>');
    s.push('<text x="' + XEND + '" y="295" font-size="12" text-anchor="middle" fill="#5c5c5c">終點</text>');
    s.push('<line x1="400" y1="259" x2="400" y2="281" stroke="#5c5c5c" stroke-width="0.8"/><text x="400" y="295" font-size="12" text-anchor="middle" fill="#5c5c5c">橫線＝牛位標記</text>');
    s.push('<line x1="510" y1="241" x2="510" y2="281" stroke="#5c5c5c" stroke-width="0.8"/><text x="510" y="295" font-size="12" text-anchor="middle" fill="#5c5c5c">黑線＝行走路線</text>');
    // 飼料：一粒一粒的點
    const rng = F.mulberry32(7), gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;
    const oat = ['#b8862f', '#d0a44c', '#9a6e22'];
    STALLX.forEach((x, i) => {
      s.push('<g class="pile" data-i="' + i + '">');
      for (let k = 0; k < 110; k++) {
        const cx = x + gauss() * 120, cy = PILE_Y + gauss() * 30;
        s.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (2.6 + rng() * 2.6).toFixed(1) + '" fill="' + oat[k % 3] + '"/>');
      }
      s.push('</g>');
    });
    STALLX.forEach((x, i) => {
      s.push('<rect class="zone" data-i="' + i + '" x="' + (x - 104) + '" y="112" width="208" height="84" fill="transparent" tabindex="0" role="button" aria-label="切換牛位 ' + (i + 1) + ' 有沒有飼料"/>');
      s.push('<rect class="zone-ring" x="' + (x - 104) + '" y="112" width="208" height="84" fill="none" stroke="' + INK + '" stroke-width="1"/>');
    });
    // 小車：線稿。圓形底盤、兩個輪子、朝飼料區的超音波、後方收起的推料臂（木棒＋黑色耙子）
    s.push('<g id="robot" pointer-events="none">' +
      '<g id="beam">' +
      '<line class="ray" id="ray1" x1="-5" y1="-33" stroke="' + BLUE + '" stroke-width="1.4" stroke-dasharray="6 6"/>' +
      '<line class="ray" id="ray2" x1="5" y1="-33" stroke="' + BLUE + '" stroke-width="1.4" stroke-dasharray="6 6"/>' +
      '<line id="dimL" x1="50" x2="50" y1="-31" stroke="' + BLUE + '" stroke-width="1.2"/>' +
      '<line x1="44" x2="56" y1="-31" y2="-31" stroke="' + BLUE + '" stroke-width="1.2"/><line id="dimB" x1="44" x2="56" stroke="' + BLUE + '" stroke-width="1.2"/>' +
      '<text id="coneText" x="60" font-size="15" font-weight="700" fill="' + BLUE + '"></text>' +
      '</g>' +
      '<rect x="-14" y="-39" width="28" height="9" fill="' + INK + '"/><rect x="-14" y="30" width="28" height="9" fill="' + INK + '"/>' +
      '<circle r="30" fill="#ffffff" stroke="' + INK + '" stroke-width="2.2"/>' +
      '<rect x="-15" y="-9" width="26" height="19" fill="#ffffff" stroke="' + INK + '" stroke-width="1.3"/>' +
      '<rect x="-9" y="-29" width="18" height="8" fill="' + BLUE + '"/><circle cx="-4" cy="-25" r="2.2" fill="#ffffff"/><circle cx="4" cy="-25" r="2.2" fill="#ffffff"/>' +
      '<path d="M17,-6 L24,0 L17,6" fill="none" stroke="' + INK + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<g id="arm"><rect x="-78" y="-23.5" width="80" height="7" fill="#f0dcae" stroke="' + INK + '" stroke-width="1.2"/>' +
      '<rect x="-84" y="-36" width="7" height="32" fill="' + INK + '"/></g>' +
      '</g>');
    scene.innerHTML = s.join('');
    robotG = $('#robot'); armG = $('#arm'); beamG = $('#beam'); coneText = $('#coneText');
    pileG = $$('#scene .pile');
    $$('#scene .zone').forEach((z) => {
      const toggle = () => { if (!state.running) setFeed(+z.dataset.i, !state.feed[+z.dataset.i]); };
      z.addEventListener('click', toggle);
      z.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  }
  function applyRobot() {
    robotG.setAttribute('transform', 'translate(' + robot.x.toFixed(1) + ' ' + TY + ')');
    armG.setAttribute('transform', 'rotate(' + (90 * robot.arm).toFixed(1) + ' 0 -20)');
    beamG.classList.toggle('on', robot.sensing);
    if (!robot.sensing) return;
    // 量到哪裡：旁邊有飼料就到飼料邊緣，沒有就一路到柵欄。把量到的距離畫成尺寸標註
    const i = STALLX.findIndex((x) => Math.abs(x - robot.x) < 40);
    const p = i >= 0 ? piles[i] : null;
    const endY = p && p.present ? PILE_Y + 28 - (PUSH_DY + 8) * p.pushP : FENCE_Y + 3;
    const L = TY - endY;
    $('#ray1').setAttribute('x2', -16); $('#ray1').setAttribute('y2', -L);
    $('#ray2').setAttribute('x2', 16); $('#ray2').setAttribute('y2', -L);
    $('#dimL').setAttribute('y2', -L);
    $('#dimB').setAttribute('y1', -L); $('#dimB').setAttribute('y2', -L);
    coneText.setAttribute('y', -(31 + L) / 2 + 5);
  }
  function applyPile(i) {
    const p = piles[i], g = pileG[i], x = STALLX[i];
    g.style.display = p.present ? '' : 'none';
    g.setAttribute('transform', 'translate(' + x + ' ' + (PILE_Y - PUSH_DY * p.pushP).toFixed(1) + ') scale(' + (1 - 0.22 * p.pushP).toFixed(3) + ' ' + (1 - 0.3 * p.pushP).toFixed(3) + ') translate(' + -x + ' ' + -PILE_Y + ')');
  }
  function resetScene() {
    robot.x = X0; robot.arm = 0; robot.sensing = false;
    state.feed.forEach((on, i) => { piles[i] = { present: on, pushP: 0, dist: F.round1(6 + Math.random() * 3) }; applyPile(i); });
    applyRobot();
  }
  function setFeed(i, on) {
    state.feed[i] = on;
    $$('[data-feed]').forEach((c) => { c.checked = state.feed[+c.dataset.feed]; });
    resetScene();
    setPos('起點');
  }

  /* ================= 實車對照照片 ================= */
  const SHOTS = {
    idle: ['img/robot.jpg', '推料小牛實體'],
    move: ['img/move.jpg', '實車：沿黑線前進'],
    sense: ['img/sense.jpg', '實車：停在橫線上，量側向距離'],
    push: ['img/push.jpg', '實車：放下推料臂推料'],
    next: ['img/next.jpg', '實車：前往下一個牛位'],
  };
  Object.keys(SHOTS).forEach((k) => { const im = new Image(); im.src = SHOTS[k][0]; });
  function setShot(key) {
    const img = $('#shot');
    if (img.getAttribute('src') !== SHOTS[key][0]) img.setAttribute('src', SHOTS[key][0]);
    img.alt = SHOTS[key][1];
    $('#shotCap').textContent = SHOTS[key][1];
  }

  /* ================= 虛擬時鐘（可變速、可取消） ================= */
  const CANCEL = { cancel: true };
  const clock = { vt: 0, last: performance.now(), tweens: [], lastStream: 0 };
  function tween(ms, fn) {
    return new Promise((res, rej) => { clock.tweens.push({ t0: clock.vt, ms: Math.max(1, ms), fn, res, rej }); });
  }
  const sleep = (ms) => tween(ms, () => {});
  function cancelAll() { const t = clock.tweens; clock.tweens = []; t.forEach((w) => w.rej(CANCEL)); }
  function tick() {
    const now = performance.now();
    let dt = now - clock.last; clock.last = now;
    if (!state.running) return;
    if (dt > 300) dt = 300;
    clock.vt += dt * state.speed;
    const keep = [];
    for (const tw of clock.tweens) {
      const p = Math.min(1, (clock.vt - tw.t0) / tw.ms);
      tw.fn(p);
      if (p >= 1) tw.res(); else keep.push(tw);
    }
    clock.tweens = keep;
    while (clock.vt - clock.lastStream >= 200) {
      clock.lastStream += 200;
      emit('D,' + sensorReading().toFixed(1));
    }
    $('#runTimer').textContent = (clock.vt / 1000).toFixed(1) + ' 秒';
  }
  (function loop() { tick(); requestAnimationFrame(loop); })();
  setInterval(tick, 120);       // 分頁在背景時 requestAnimationFrame 會停，用它接手

  // 模擬的側向超音波：旁邊有還沒推的飼料時距離短，其他時候量到的是遠處的柵欄
  function sensorReading() {
    let v = 25.5;
    for (let i = 0; i < 4; i++) {
      if (!piles[i].present) continue;
      const dx = Math.abs(robot.x - STALLX[i]);
      if (dx < 70) {
        const near = piles[i].dist + (20.5 - piles[i].dist) * piles[i].pushP;
        v += (near - v) * (dx < 40 ? 1 : (70 - dx) / 30);
      }
    }
    return Math.max(2, v + (Math.random() - 0.5) * 0.9);
  }

  /* ================= 資料來源：模擬小車 ================= */
  function expectedMs() {
    const t = state.timing, nFeed = state.feed.filter(Boolean).length;
    return (t.travel * 3.91 + 4 * t.sense + 4 * 0.35 + nFeed * t.push + (4 - nFeed) * 0.3) * 1000;
  }
  function drive(to, ms) {
    const from = robot.x;
    return tween(ms, (p) => { robot.x = from + (to - from) * p; applyRobot(); });
  }
  async function runPatrol() {
    if (state.running) return;
    resetScene();
    clock.vt = 0; clock.lastStream = 0; clock.last = performance.now();
    state.running = true;
    const t = state.timing;
    try {
      emit('RUN,START,' + (todayCount() + 1));
      for (let i = 0; i < 4; i++) {
        emit('S,' + (i + 1) + ',MOVE');
        await drive(STALLX[i], t.travel * 1000 * (i === 0 ? 0.5 : 1));
        emit('S,' + (i + 1) + ',ARRIVE');
        robot.sensing = true; applyRobot();
        await sleep(t.sense * 1000);
        const dist = piles[i].present ? piles[i].dist : F.round1(24 + Math.random() * 4);
        robot.sensing = false; applyRobot();
        emit('S,' + (i + 1) + ',DIST,' + dist.toFixed(1));
        const feed = dist < F.THRESH_CM;
        emit('S,' + (i + 1) + ',FEED,' + (feed ? 1 : 0));
        await sleep(350);
        if (feed) {
          emit('S,' + (i + 1) + ',PUSH,START');
          await tween(t.push * 1000, (p) => {
            robot.arm = p < 0.05 ? 0 : p < 0.55 ? (p - 0.05) / 0.5 : p < 0.8 ? 1 : (1 - p) / 0.2;
            piles[i].pushP = Math.max(0, Math.min(1, (p - 0.4) / 0.2));
            applyRobot(); applyPile(i);
          });
          emit('S,' + (i + 1) + ',PUSH,DONE');
        } else {
          emit('S,' + (i + 1) + ',SKIP');
          await sleep(300);
        }
      }
      emit('S,0,MOVE');
      await drive(XEND, t.travel * 1000 * 0.41);
      emit('RUN,END,' + Math.round(clock.vt));
    } catch (e) {
      if (e !== CANCEL) throw e;
    }
  }
  function stopPatrol() {
    if (!state.running) return;
    state.running = false;
    cancelAll();
    robot.sensing = false; robot.arm = 0; applyRobot();
    setRunState('stop', '已停止');
    setStep(null);
    setShot('idle');
    $('#stArm').textContent = '收起';
    addLog('已手動停止', '');
    scene.classList.remove('busy');
    syncButtons();
  }

  /* ================= 事件處理：一行文字 → 畫面 ================= */
  function emit(line) { onLine(line); }

  function onLine(line) {
    const p = line.split(',');
    if (p[0] === 'D') {
      const v = parseFloat(p[1]);
      $('#stDist').textContent = v.toFixed(1);
      if (robot.sensing) coneText.textContent = v.toFixed(1) + ' cm';
      state.samples.push(v);
      if (state.tab === 'live') renderLiveChart();
      return;
    }
    if (p[0] === 'RUN' && p[1] === 'START') {
      state.cur = { n: +p[2], results: [null, null, null, null] };
      state.samples = [];
      setRunState('run', '巡邏中');
      $('#log').textContent = '';
      renderResults();
      addLog('開始巡邏（今天第 ' + p[2] + ' 趟）', line);
      scene.classList.add('busy');
      syncButtons();
      return;
    }
    if (p[0] === 'RUN' && p[1] === 'END') {
      const ms = +p[2], res = state.cur.results;
      state.running = false;
      const pushes = res.filter((r) => r && r.pushed).length;
      addLog('巡邏完成，用時 ' + (ms / 1000).toFixed(1) + ' 秒，推料 ' + pushes + ' 格', line);
      state.records.push({ id: 'L' + Date.now(), t: Date.now(), day: F.DAYS, slot: -1, stalls: res.map((r) => r || { dist: 0, feed: false, pushed: false }), dur: Math.round(ms / 1000), src: 'live' });
      setRunState('done', '完成');
      setStep(null); setPos('終點');
      $('#runTimer').textContent = (ms / 1000).toFixed(1) + ' 秒';
      $('#stToday').textContent = todayCount();
      scene.classList.remove('busy');
      syncButtons();
      // 把這一趟接回長期監測：警示中的牛位今天又偵測到剩料
      res.forEach((r, i) => {
        const ep = model.episodes.find((e) => e.active && e.stall === i && e.dir > 0);
        if (!ep || !r || !r.feed) return;
        const n = state.records.filter((x) => x.day === F.DAYS && x.stalls[i].feed).length;
        addNote(NAMES[i] + ' 今天第 ' + n + ' 次偵測到剩料，剩料偏高已經連續 ' + (ep.days + 1) + ' 天。', i);
      });
      return;
    }
    if (p[0] === 'S') {
      const n = +p[1], i = n - 1, cur = state.cur;
      if (p[2] === 'MOVE') { setStep('move'); setShot(n === 1 ? 'move' : 'next'); setPos(n ? '前往牛位 ' + n : '前往終點'); addLog(n ? '前往牛位 ' + n : '前往終點', line); }
      else if (p[2] === 'ARRIVE') { setStep('sense', ['move', 'stop']); setShot('sense'); setPos('牛位 ' + n); addLog('到達牛位 ' + n + '，停車量距離', line); }
      else if (p[2] === 'DIST') { cur.results[i] = { dist: parseFloat(p[3]), feed: null, pushed: false }; addLog('牛位 ' + n + ' 側向距離 ' + p[3] + ' cm', line); renderResults(); }
      else if (p[2] === 'FEED') {
        cur.results[i].feed = p[3] === '1';
        setStep('judge', ['move', 'stop', 'sense']);
        addLog(p[3] === '1' ? '判定有飼料（小於 ' + F.THRESH_CM + ' cm）' : '判定沒有飼料', line);
        renderResults();
      }
      else if (p[2] === 'PUSH' && p[3] === 'START') { setStep('act', ['move', 'stop', 'sense', 'judge']); setShot('push'); $('#stArm').textContent = '推料中'; addLog('放下推料臂，把飼料推回去', line); }
      else if (p[2] === 'PUSH' && p[3] === 'DONE') { cur.results[i].pushed = true; cur.results[i].done = true; $('#stArm').textContent = '收起'; addLog('牛位 ' + n + ' 推料完成', line); renderResults(); }
      else if (p[2] === 'SKIP') { setStep('act', ['move', 'stop', 'sense', 'judge']); cur.results[i].done = true; addLog('牛位 ' + n + ' 直接通過', line); renderResults(); }
    }
  }

  function todayCount() { return state.records.filter((r) => r.day === F.DAYS).length; }
  function setRunState(s, text) { const e = $('#runState'); e.dataset.s = s; e.textContent = text; }
  function setPos(text) { $('#stPos').textContent = text; }
  function setStep(cur, done) {
    $$('#steps li').forEach((li) => {
      li.classList.toggle('on', li.dataset.step === cur);
      li.classList.toggle('done', !!done && done.includes(li.dataset.step));
    });
  }
  function addLog(text, raw) {
    const log = $('#log'), li = h('li', '', log);
    h('time', '', li, new Date().toTimeString().slice(0, 8));
    h('span', '', li, text);
    h('code', '', li, raw);
    log.scrollTop = log.scrollHeight;
  }
  function addNote(text, stall) {
    const log = $('#log'), li = h('li', 'log-note', log);
    h('span', '', li, text);
    const b = h('button', 'linkbtn', li, '看牛位健康');
    b.type = 'button';
    b.addEventListener('click', () => { state.selStall = stall; gotoTab('health'); });
    log.scrollTop = log.scrollHeight;
  }
  function syncButtons() {
    $('#btnStart').setAttribute('aria-disabled', String(state.running));
    $('#btnStop').setAttribute('aria-disabled', String(!state.running));
  }
  function renderResults() {
    const tb = $('#results');
    tb.textContent = '';
    const hr = h('tr', '', h('thead', '', tb));
    ['牛位', '側向距離', '判斷', '動作'].forEach((c) => h('th', '', hr, c));
    const body = h('tbody', '', tb);
    for (let i = 0; i < 4; i++) {
      const r = state.cur && state.cur.results[i];
      const tr = h('tr', r && r.pushed ? 'pushed' : '', body);
      h('th', '', tr, NAMES[i]);
      const d = h('td', 'num', tr, r ? r.dist.toFixed(1) : '--'); h('small', '', d, ' cm');
      h('td', '', tr, !r ? '' : r.feed === null ? '判斷中' : r.feed ? '有飼料' : '沒有飼料');
      h('td', 'act', tr, !r ? '還沒到' : r.feed === null ? '' : r.feed ? (r.done ? '已推料' : '推料中') : (r.done ? '直接通過' : ''));
    }
  }
  function renderLiveChart() {
    const total = Math.max(expectedMs(), state.samples.length * 200);
    const count = Math.ceil(total / 200) + 1, ticks = [];
    for (let s = 0; s * 5 <= count - 1; s += 5) ticks.push({ i: s * 5, label: s + ' 秒' });
    C.line($('#liveChart'), {
      title: '側向超音波距離隨時間的變化',
      labels: Array.from({ length: count }, (_, i) => (i * 0.2).toFixed(1) + ' 秒'),
      xCount: count, height: 170, yMax: 30, yTicks: [0, 10, 20, 30], ticks,
      refLines: [{ y: F.THRESH_CM, label: '判斷門檻 ' + F.THRESH_CM + ' cm' }],
      series: [{ name: '側向距離', color: BLUE, values: state.samples }],
      fmt: (v) => v.toFixed(1) + ' cm',
    });
  }

  $('#btnStart').addEventListener('click', runPatrol);
  $('#btnStop').addEventListener('click', stopPatrol);
  $$('[data-speed]').forEach((b) => b.addEventListener('click', () => {
    state.speed = +b.dataset.speed;
    $$('[data-speed]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $$('[data-feed]').forEach((c) => c.addEventListener('change', () => {
    if (state.running) { c.checked = state.feed[+c.dataset.feed]; return; }
    setFeed(+c.dataset.feed, c.checked);
  }));
  [['#tTravel', 'travel'], ['#tSense', 'sense'], ['#tPush', 'push']].forEach(([sel, key]) => {
    const input = $(sel);
    input.value = state.timing[key];
    input.addEventListener('change', () => {
      const v = parseFloat(input.value);
      if (!(v >= +input.min && v <= +input.max)) { input.value = state.timing[key]; return; }
      state.timing[key] = v;
      try { localStorage.setItem('feedbot.timing', JSON.stringify(state.timing)); } catch (e) { /* 存不了就只在這次有效 */ }
      if (!state.running) renderLiveChart();
    });
  });

  /* ================= 長期趨勢 ================= */
  $$('[data-range]').forEach((b) => b.addEventListener('click', () => {
    state.range = +b.dataset.range;
    $$('[data-range]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderTrend();
  }));
  const mean3 = (v) => v.map((_, i) => { const a = Math.max(0, i - 2); let t = 0; for (let k = a; k <= i; k++) t += v[k]; return t / (i - a + 1); });

  function renderTrend() {
    const n = state.range, D = F.DAYS, from = D - n, daily = model.daily, slots = F.SLOTS.length;
    const labels = Array.from({ length: n }, (_, i) => md(from + i));
    const sum = (a, b) => { let t = 0; for (let s = 0; s < 4; s++) for (let d = a; d < b; d++) t += daily[s][d]; return t; };
    const pushes = sum(from, D), patrols = n * slots, saved = 1 - pushes / (patrols * 4);
    const active = model.episodes.filter((e) => e.active);

    // 開頭一句話講完重點，數字放大
    const lead = $('#lead'); lead.textContent = '';
    const say = (t) => lead.appendChild(document.createTextNode(t));
    const big = (t) => h('b', '', lead, t);
    say('近 ' + n + ' 天巡邏 '); big(String(patrols)); say(' 趟，推料 '); big(String(pushes)); say(' 次');
    if (from - n >= 0) {
      const prev = sum(from - n, from), dl = (pushes - prev) / prev;
      say('，比前 ' + n + ' 天' + (dl >= 0 ? '多 ' : '少 ') + Math.abs(dl * 100).toFixed(0) + '%');
    }
    say('。和每趟每格都推相比，少做了 '); big((saved * 100).toFixed(0) + '%'); say(' 的推料動作。');
    if (active.length) { say('目前 '); h('mark', '', lead, active.map((e) => NAMES[e.stall]).join('、')); say(' 在警示中。'); }
    else say('四個牛位都在自己的正常範圍內。');

    // 每個牛位一列，各自跟自己的正常範圍比
    $('#trendTitle').textContent = active.length ? active.map((e) => NAMES[e.stall]).join('、') + ' 離開了自己的正常範圍' : '四個牛位都在自己的正常範圍內';
    const m3 = daily.map((v) => mean3(v).slice(from));
    const notes = model.episodes.filter((e) => e.end >= from).map((e) => ({
      row: e.stall, dir: e.dir, from: Math.max(e.start, from) - from, to: e.end - from,
      text: e.active ? (e.start >= from ? md(e.start) + ' 起' : '') + '連續' + (e.dir > 0 ? '偏高' : '偏低') : md(e.start) + '–' + md(e.end) + (e.dir > 0 ? ' 偏高' : ' 偏低'),
    }));
    C.multiples($('#trendChart'), {
      title: '各牛位最近 3 天平均的每日推料次數，和各自的正常範圍',
      labels, yMax: 6, yTicks: [0, 3, 6], unit: '次／日', ticks: dayTicks(from, n), notes,
      rows: NAMES.map((nm, s) => ({ name: nm, values: m3[s], base: model.an[s].base.slice(from), flags: model.an[s].flags.slice(from) })),
      fmt: (v) => v.toFixed(1),
    });
    C.table($('#trendTable'), ['日期'].concat(NAMES), labels.map((l, i) => [l].concat(m3.map((m) => m[i].toFixed(1)))));

    // 牛位 × 日
    const marks = model.episodes.filter((e) => e.end >= from).map((e) => ({ row: e.stall, from: Math.max(e.start, from) - from, to: e.end - from, color: e.dir > 0 ? RED : BLUE, dir: e.dir }));
    C.heat($('#dayHeat'), {
      title: '每個牛位每天的推料次數',
      rows: NAMES, values: daily.map((v) => v.slice(from)), ticks: dayTicks(from, n), marks, cellH: 26,
      tip: (t, r, c, v) => {
        C.tipHead(t, NAMES[r] + '・' + labels[c]);
        C.tipRow(t, v + ' 次', '推料（當天 ' + slots + ' 趟）', C.RAMP[Math.min(6, v)], 'box');
        const f = model.an[r].flags[from + c];
        if (f) h('div', 'tip-name', t, '在' + dirWord(f) + '的警示期間');
      },
    });
    const sc = $('#dayScale'); sc.textContent = '';
    h('span', '', sc, '0 次');
    C.RAMP.forEach((c) => { h('i', '', sc).style.background = c; });
    h('span', '', sc, '6 次');
    [[1, RED], [-1, BLUE]].forEach(([dir, color]) => {
      if (!marks.some((m) => m.dir === dir)) return;
      h('span', 'gap', sc); h('i', '', sc).style.cssText = 'height:3px;background:' + color; h('span', '', sc, dirWord(dir) + '的警示期間');
    });
    C.table($('#dayTable'), ['日期'].concat(NAMES), labels.map((l, i) => [l].concat(daily.map((v) => v[from + i]))));

    // 牛位 × 時段
    const rates = F.slotRates(state.records, from, D - 1);
    const slotAvg = F.SLOTS.map((_, k) => rates.reduce((a, r) => a + r[k], 0) / rates.length);
    $('#slotTitle').textContent = F.SLOTS[slotAvg.indexOf(Math.max.apply(null, slotAvg))].label + ' 那一趟最常有剩料';
    C.heat($('#slotHeat'), {
      title: '各牛位在各巡邏時段偵測到飼料的比例',
      rows: NAMES, values: rates, cellH: 36,
      ticks: F.SLOTS.map((s, i) => ({ i, label: s.label })),
      classOf: (v) => Math.floor(v * 7), cellText: (v) => Math.round(v * 100) + '%',
      tip: (t, r, c, v) => { C.tipHead(t, NAMES[r] + '・' + F.SLOTS[c].label + ' 這一趟'); C.tipRow(t, Math.round(v * 100) + '%', '的日子偵測到飼料', null); },
    });
    C.table($('#slotTable'), ['牛位'].concat(F.SLOTS.map((s) => s.label)), rates.map((row, s) => [NAMES[s]].concat(row.map((v) => Math.round(v * 100) + '%'))));

    // 各牛位需要推料的比例
    const share = daily.map((v) => v.slice(from).reduce((a, b) => a + b, 0) / patrols);
    $('#shareTitle').textContent = NAMES[share.indexOf(Math.max.apply(null, share))] + ' 最常需要推料';
    C.hbars($('#shareBars'), {
      title: '各牛位需要推料的比例', max: 1, color: INK,
      rows: share.map((v, s) => ({ name: NAMES[s], value: v, label: Math.round(v * 100) + '%' })),
      tip: (t, i) => { C.tipHead(t, NAMES[i]); C.tipRow(t, Math.round(share[i] * patrols) + ' 次', '推料，共經過 ' + patrols + ' 次', null); },
    });
    C.table($('#shareTable'), ['牛位', '推料次數', '經過次數', '比例'], share.map((v, s) => [NAMES[s], Math.round(v * patrols), patrols, Math.round(v * 100) + '%']));
  }

  /* ================= 牛位健康 ================= */
  function renderHealth() {
    const D = F.DAYS, daily = model.daily;
    const active = model.episodes.filter((e) => e.active), past = model.episodes.filter((e) => !e.active);

    const host = $('#alerts'); host.textContent = '';
    if (!active.length) {
      const a = h('div', 'alert', host), hd = h('div', 'alert-head', a);
      stamp('good', '正常', hd); h('strong', '', hd, '四個牛位都在自己的正常範圍內');
    }
    for (const e of active) {
      const high = e.dir > 0;
      const a = h('div', 'alert ' + (high ? 'crit' : 'warn'), host), hd = h('div', 'alert-head', a);
      stamp(high ? 'crit' : 'warn', dirWord(e.dir), hd);
      h('strong', '', hd, NAMES[e.stall]);
      h('span', 'alert-days', hd, '已持續 ' + e.days + ' 天（' + md(e.start) + ' 起）');
      const dl = h('dl', '', a);
      const row = (k, v) => { h('dt', '', dl, k); h('dd', '', dl, v); };
      row('觀察', '最近 3 天平均每天推料 ' + e.recentMean.toFixed(1) + ' 次，這一格自己的基準是 ' + e.baseMean.toFixed(1) + ' 次。');
      row('可能原因', high ? '這頭牛吃得比平常少，或是挑食把飼料撥到走道上。' : '飼料比平常早吃完，給料量可能不夠。');
      row('建議', high ? '到現場看這頭牛的採食和精神狀況。' : '檢查這一格的給料量。');
      const b = h('button', 'btn small', a, '看' + NAMES[e.stall] + ' 的每日紀錄');
      b.type = 'button';
      b.addEventListener('click', () => { state.selStall = e.stall; renderHealth(); $('#detailChart').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
    }
    // 排程建議：近 30 天幾乎不用推的時段
    const rates = F.slotRates(state.records, D - 30, D - 1);
    const avg = F.SLOTS.map((_, k) => rates.reduce((a, r) => a + r[k], 0) / rates.length);
    const kMin = avg.indexOf(Math.min.apply(null, avg));
    if (avg[kMin] < 0.25) {
      const a = h('div', 'alert', host), hd = h('div', 'alert-head', a);
      stamp('info', '排程建議', hd);
      h('strong', '', hd, F.SLOTS[kMin].label + ' 這一趟很少需要推料');
      const dl = h('dl', '', a);
      h('dt', '', dl, '觀察'); h('dd', '', dl, '近 30 天，這一趟平均只有 ' + Math.round(avg[kMin] * 100) + '% 的牛位偵測到飼料。');
      h('dt', '', dl, '建議'); h('dd', '', dl, '這一趟可以只巡有警示的牛位，省電也少打擾牛。');
    }

    const cards = $('#stallCards'); cards.textContent = '';
    NAMES.forEach((nm, s) => {
      const ep = active.find((e) => e.stall === s);
      const last7 = daily[s].slice(D - 7).reduce((a, b) => a + b, 0) / 7, base = model.an[s].base[D - 1];
      const b = h('button', 'stall', cards);
      b.type = 'button'; b.setAttribute('aria-pressed', String(state.selStall === s));
      const hd = h('div', 'stall-head', b);
      h('span', 'stall-name', hd, nm);
      if (ep) stamp(ep.dir > 0 ? 'crit' : 'warn', dirWord(ep.dir), hd); else stamp('good', '正常', hd);
      const num = h('div', 'stall-num', b, last7.toFixed(1)); h('small', '', num, ' 次／日');
      const ft = h('div', 'stall-foot', b);
      h('span', '', ft, '自身基準 ' + (base ? base.mean.toFixed(1) : '--') + ' 次');
      C.spark(h('span', '', ft), F.movingAvg(daily[s], 7).slice(D - 30), 6, ep ? (ep.dir > 0 ? RED : BLUE) : INK);
      b.addEventListener('click', () => { state.selStall = s; renderHealth(); });
    });

    // 選到的牛位：60 天每日長條＋自身基準範圍
    const s = state.selStall, an = model.an[s];
    $('#detailTitle').textContent = NAMES[s] + ' 的每日推料次數';
    const lg = $('#detailLegend'); lg.textContent = '';
    const key = (cls, color, text) => { const sp = h('span', '', lg), i = h('i', cls, sp); if (color) i.style.background = color; sp.appendChild(document.createTextNode(text)); };
    key('k-box', GREY, '一般日');
    if (an.flags.includes(1)) key('k-box', RED, '剩料偏高（警示期間）');
    if (an.flags.includes(-1)) key('k-box', BLUE, '剩料偏低（警示期間）');
    key('k-band', null, '正常範圍');
    const ml = h('span', '', lg); h('i', 'k-line', ml).style.borderColor = INK; ml.appendChild(document.createTextNode('基準平均'));
    const state2 = (f) => (f ? dirWord(f) : '一般');
    C.columns($('#detailChart'), {
      title: NAMES[s] + ' 60 天的每日推料次數與自身基準',
      values: daily[s], base: an.base, flags: an.flags, yMax: 6, yTicks: [0, 2, 4, 6], height: 250, ticks: dayTicks(0, D),
      colors: { normal: GREY, high: RED, low: BLUE },
      tip: (t, i) => {
        C.tipHead(t, md(i));
        C.tipRow(t, daily[s][i] + ' 次', '推料', an.flags[i] > 0 ? RED : an.flags[i] < 0 ? BLUE : GREY, 'box');
        const b = an.base[i];
        if (b) C.tipRow(t, Math.max(0, b.mean - b.thr).toFixed(1) + '–' + Math.min(6, b.mean + b.thr).toFixed(1) + ' 次', '正常範圍', null);
        if (an.flags[i]) h('div', 'tip-name', t, state2(an.flags[i]) + '的警示期間');
      },
    });
    C.table($('#detailTable'), ['日期', '推料次數', '基準平均', '狀態'], daily[s].map((v, i) => [md(i), v, an.base[i] ? an.base[i].mean.toFixed(1) : '--', state2(an.flags[i])]));

    const pl = $('#pastAlerts'); pl.textContent = '';
    if (!past.length) h('li', 'muted', pl, '沒有已結束的警示。');
    for (const e of past) {
      const li = h('li', '', pl);
      stamp(e.dir > 0 ? 'crit' : 'warn', dirWord(e.dir), li);
      h('strong', '', li, NAMES[e.stall]);
      h('span', '', li, md(e.start) + '–' + md(e.end) + '（' + e.days + ' 天）');
      h('span', 'muted', li, '當時每天約 ' + e.recentMean.toFixed(1) + ' 次，基準 ' + e.baseMean.toFixed(1) + ' 次。' + (e.dir > 0 ? '建議巡視這頭牛。' : '建議檢查給料量。'));
    }
  }

  /* ================= 巡邏紀錄 ================= */
  function renderRecords() {
    const recs = state.records.slice().sort((a, b) => b.t - a.t);
    const live = recs.filter((r) => r.src === 'live').length;
    $('#recCount').textContent = '共 ' + recs.length + ' 趟（模擬 ' + (recs.length - live) + ' 趟、現場展示 ' + live + ' 趟），新的在最上面。';
    const tb = $('#recTable'); tb.textContent = '';
    const hr = h('tr', '', h('thead', '', tb));
    ['日期', '時間'].concat(NAMES.map((n) => n + '（cm）'), ['推料格數', '用時', '來源']).forEach((c) => h('th', '', hr, c));
    const body = h('tbody', '', tb);
    recs.slice(0, state.recShown).forEach((r) => {
      const d = new Date(r.t), tr = h('tr', r.src === 'live' ? 'live' : '', body);
      h('th', '', tr, F.fmtMD(d));
      h('td', '', tr, F.fmtHM(d));
      let pushes = 0;
      r.stalls.forEach((st) => { if (st.pushed) pushes++; h('td', st.pushed ? 'pushed' : 'passed', tr, (st.pushed ? '推料 ' : '通過 ') + st.dist.toFixed(1)); });
      h('td', '', tr, String(pushes));
      h('td', '', tr, r.dur + ' 秒');
      h('td', '', tr, r.src === 'live' ? '現場展示' : '模擬');
    });
    $('#btnMore').hidden = state.recShown >= recs.length;
  }
  $('#btnMore').addEventListener('click', () => { state.recShown += 120; renderRecords(); });
  $('#btnCsv').addEventListener('click', () => {
    const recs = state.records.slice().sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([F.toCSV(recs)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = '推料小牛_巡邏紀錄.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  /* ================= 啟動 ================= */
  recompute();
  buildScene();
  $$('[data-feed]').forEach((c) => { c.checked = state.feed[+c.dataset.feed]; });
  resetScene();
  renderResults();
  syncButtons();
  $('#stToday').textContent = todayCount();
  const nAct = model.episodes.filter((e) => e.active).length;
  const badge = $('#alertCount');
  badge.hidden = !nAct; badge.textContent = nAct;
  if (nAct) badge.setAttribute('aria-label', nAct + ' 則警示');
  const first = tabs.find((t) => t.dataset.tab === location.hash.slice(1));
  if (first && first.dataset.tab !== 'live') selectTab(first); else render();
})();
