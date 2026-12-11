/* 推料小牛 監控台：手寫的 SVG 圖表（不依賴任何外部函式庫，現場沒網路也能用） */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const GRID = '#e4eaf0', AXIS = '#141414', SURFACE = '#ffffff', INK = '#141414';
  const RED = '#d92b1c', BLUE = '#1746c7';
  // 單一色相由淺到深（飼料的土黃色）：0 次最淺、6 次最深
  const RAMP = ['#f0ede4', '#ecd9a8', '#e2c47c', '#d3aa52', '#b98c33', '#906b20', '#5e4312'];

  function el(tag, attrs, parent, text) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  function h(tag, cls, parent, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }

  /* ---------- 共用的提示框 ---------- */
  let tip;
  function showTip(pt, build) {
    if (!tip) { tip = h('div', 'tip', document.body); tip.setAttribute('role', 'status'); }
    tip.textContent = '';
    build(tip);
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let x = pt.x + 14, y = pt.y + 14;
    if (x + r.width > window.innerWidth - 8) x = pt.x - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = pt.y - r.height - 14;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }
  function tipHead(t, text) { h('div', 'tip-head', t, text); }
  function tipRow(t, value, name, color, key) {
    const row = h('div', 'tip-row', t);
    if (color) { const k = h('span', 'tip-key ' + (key || 'line'), row); k.style.background = color; }
    h('strong', '', row, value);
    h('span', 'tip-name', row, name);
  }

  function width(host, min) { return Math.max(min || 320, Math.floor(host.clientWidth)); }

  /* ---------- 折線圖（十字線＋一次列出所有系列） ---------- */
  function line(host, o) {
    host.textContent = '';
    const W = width(host), H = o.height || 260;
    const m = { l: 34, r: o.endLabels && o.endLabels.length ? 92 : 14, t: 14, b: 26 };
    const n = o.xCount || o.labels.length;
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const x = (i) => m.l + (n <= 1 ? 0 : (i * pw) / (n - 1));
    const y = (v) => m.t + ph - (v / o.yMax) * ph;
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.title || '', tabindex: 0, class: 'chart-svg' }, host);

    for (const v of o.yTicks) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: v === 0 ? AXIS : GRID, 'stroke-width': 1 }, svg);
      el('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }, svg, String(v));
    }
    for (const t of o.ticks || []) {
      el('text', { x: x(t.i), y: H - 8, 'text-anchor': 'middle', class: 'ax' }, svg, t.label);
    }
    for (const r of o.refLines || []) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(r.y), y2: y(r.y), stroke: INK, 'stroke-width': 1 }, svg);
      el('text', { x: W - m.r, y: y(r.y) - 5, 'text-anchor': 'end', class: 'ax' }, svg, r.label);
    }

    let maxIdx = 0;
    for (const s of o.series) {
      let d = '', last = -1, pen = false;
      s.values.forEach((v, i) => {
        if (v == null) { pen = false; return; }
        d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1);
        pen = true; last = i;
      });
      if (last < 0) continue;
      maxIdx = Math.max(maxIdx, last);
      el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      el('circle', { cx: x(last), cy: y(s.values[last]), r: 4, fill: s.color, stroke: SURFACE, 'stroke-width': 2 }, svg);
      if (o.endLabels && o.endLabels.includes(s.name)) {
        el('text', { x: x(last) + 10, y: y(s.values[last]) + 4, class: 'lab' }, svg, s.name + '  ' + o.fmt(s.values[last]));
      }
    }

    const cross = el('g', { visibility: 'hidden' }, svg);
    const hair = el('line', { y1: m.t, y2: m.t + ph, stroke: INK, 'stroke-width': 1 }, cross);
    const dots = o.series.map((s) => el('circle', { r: 4.5, fill: s.color, stroke: SURFACE, 'stroke-width': 2 }, cross));
    let idx = -1;
    function focusAt(i, pt) {
      idx = Math.max(0, Math.min(maxIdx, i));
      if (!o.series.some((s) => s.values[idx] != null)) { cross.setAttribute('visibility', 'hidden'); hideTip(); return; }
      cross.setAttribute('visibility', 'visible');
      hair.setAttribute('x1', x(idx)); hair.setAttribute('x2', x(idx));
      o.series.forEach((s, k) => {
        const v = s.values[idx];
        dots[k].setAttribute('visibility', v == null ? 'hidden' : 'inherit');
        if (v != null) { dots[k].setAttribute('cx', x(idx)); dots[k].setAttribute('cy', y(v)); }
      });
      showTip(pt, (t) => {
        tipHead(t, o.labels[idx] != null ? o.labels[idx] : '');
        for (const s of o.series) if (s.values[idx] != null) tipRow(t, o.fmt(s.values[idx]), s.name, s.color, 'line');
      });
    }
    function leave() { cross.setAttribute('visibility', 'hidden'); hideTip(); idx = -1; }
    const hit = el('rect', { x: m.l - 6, y: m.t, width: pw + 12, height: ph, fill: 'transparent' }, svg);
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      focusAt(Math.round(((e.clientX - r.left - m.l) / pw) * (n - 1)), { x: e.clientX, y: e.clientY });
    });
    hit.addEventListener('pointerleave', leave);
    svg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = idx < 0 ? maxIdx : idx + (e.key === 'ArrowRight' ? 1 : -1);
      const r = svg.getBoundingClientRect();
      focusAt(next, { x: r.left + x(Math.max(0, Math.min(maxIdx, next))), y: r.top + m.t + 10 });
    });
    svg.addEventListener('blur', leave);
  }

  /* ---------- 手畫感的圈：兩圈不完全重合的橢圓 ---------- */
  function roughEllipse(cx, cy, rx, ry, seed) {
    let a = seed * 9301 + 49297;
    const rnd = () => { a = (a * 9301 + 49297) % 233280; return a / 233280; };
    let d = '';
    for (let loop = 0; loop < 2; loop++) {
      const start = -2.6 + loop * 0.5, n = 22, grow = 1 + loop * 0.05;
      for (let i = 0; i <= n; i++) {
        const t = start + (i / n) * (Math.PI * 2 + 0.35), j = 1 + (rnd() - 0.5) * 0.07;
        const px = cx + Math.cos(t) * rx * j * grow, py = cy + Math.sin(t) * ry * j * (2 - grow);
        d += (i ? 'L' : 'M') + px.toFixed(1) + ',' + py.toFixed(1);
      }
    }
    return d;
  }

  /* ---------- 小倍數圖：每個牛位一列，各自跟自己的正常範圍比 ---------- */
  function multiples(host, o) {
    host.textContent = '';
    const W = width(host), rows = o.rows.length, rowH = o.rowH || 104, padY = 14;
    const m = { l: 118, r: 26, t: 10, b: 26 };
    const n = o.labels.length, pw = W - m.l - m.r, H = m.t + rows * rowH + m.b;
    const x = (i) => m.l + (n <= 1 ? 0 : (i * pw) / (n - 1));
    const rowTop = (r) => m.t + r * rowH;
    const y = (r, v) => rowTop(r) + padY + (rowH - 2 * padY) * (1 - Math.max(0, Math.min(o.yMax, v)) / o.yMax);
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.title || '', tabindex: 0, class: 'chart-svg' }, host);

    o.rows.forEach((row, r) => {
      if (r) el('line', { x1: 0, x2: W, y1: rowTop(r), y2: rowTop(r), stroke: '#d6d6d6', 'stroke-width': 1 }, svg);
      for (const v of o.yTicks) {
        el('line', { x1: m.l, x2: W - m.r, y1: y(r, v), y2: y(r, v), stroke: v === 0 ? AXIS : GRID, 'stroke-width': 1 }, svg);
        el('text', { x: m.l - 8, y: y(r, v) + 4, 'text-anchor': 'end', class: 'ax' }, svg, String(v));
      }
      el('text', { x: 0, y: rowTop(r) + padY + 12, class: 'name' }, svg, row.name);
      const lastV = row.values[n - 1];
      el('text', { x: 0, y: rowTop(r) + padY + 40, class: 'fig', style: 'fill:' + (row.flags[n - 1] ? (row.flags[n - 1] > 0 ? RED : BLUE) : INK) }, svg, o.fmt(lastV));
      el('text', { x: 0, y: rowTop(r) + padY + 58, class: 'ax' }, svg, o.unit);
      // 正常範圍
      let up = '', down = '';
      row.base.forEach((b, i) => {
        if (!b) return;
        up += (up ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(r, b.mean + b.thr).toFixed(1);
        down = 'L' + x(i).toFixed(1) + ',' + y(r, b.mean - b.thr).toFixed(1) + down;
      });
      if (up) el('path', { d: up + down + 'Z', fill: INK, 'fill-opacity': 0.09 }, svg);
      // 線：平常是墨線，離開正常範圍的那一段換成紅筆（偏高）或藍筆（偏低）
      let d = '', pen = false;
      row.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(r, v).toFixed(1); pen = true; });
      el('path', { d, fill: 'none', stroke: INK, 'stroke-width': 1.75, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      for (let i = 1; i < n; i++) {
        if (!row.flags[i] || row.values[i - 1] == null) continue;
        el('line', { x1: x(i - 1), y1: y(r, row.values[i - 1]), x2: x(i), y2: y(r, row.values[i]), stroke: row.flags[i] > 0 ? RED : BLUE, 'stroke-width': 3, 'stroke-linecap': 'round' }, svg);
      }
      el('circle', { cx: x(n - 1), cy: y(r, lastV), r: 4, fill: row.flags[n - 1] ? (row.flags[n - 1] > 0 ? RED : BLUE) : INK, stroke: SURFACE, 'stroke-width': 2 }, svg);
    });
    for (const t of o.ticks || []) el('text', { x: x(t.i), y: H - 8, 'text-anchor': 'middle', class: 'ax' }, svg, t.label);

    // 紅筆圈起來的警示期間
    (o.notes || []).forEach((nt, k) => {
      const row = o.rows[nt.row], color = nt.dir > 0 ? RED : BLUE;
      let lo = Infinity, hi = -Infinity;
      for (let i = nt.from; i <= nt.to; i++) { const yy = y(nt.row, row.values[i]); lo = Math.min(lo, yy); hi = Math.max(hi, yy); }
      const x0 = Math.max(m.l + 4, x(nt.from) - 14), x1 = Math.min(W - 6, x(nt.to) + 14);
      const cx = (x0 + x1) / 2, cy = (lo + hi) / 2, rx = Math.max(20, (x1 - x0) / 2), ry = Math.max(15, (hi - lo) / 2 + 12);
      el('path', { d: roughEllipse(cx, cy, rx, ry, 3 + k * 7 + nt.row), fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, svg);
      // 紅筆字寫在圈的下面（偏高）或上面（偏低），不壓到線
      const ty = nt.dir > 0 ? Math.min(rowTop(nt.row) + rowH - 8, cy + ry + 20) : Math.max(rowTop(nt.row) + 18, cy - ry - 8);
      const tw = nt.text.length * 15;
      el('text', { x: Math.max(m.l + 4, Math.min(W - m.r - tw, cx - tw / 2)), y: ty, class: 'pen', fill: color, 'pointer-events': 'none' }, svg, nt.text);
    });

    const cross = el('g', { visibility: 'hidden', 'pointer-events': 'none' }, svg);
    const hair = el('line', { y1: m.t, y2: m.t + rows * rowH, stroke: INK, 'stroke-width': 1 }, cross);
    const dots = o.rows.map(() => el('circle', { r: 4.5, fill: INK, stroke: SURFACE, 'stroke-width': 2 }, cross));
    let idx = -1;
    function focusAt(i, pt) {
      idx = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute('visibility', 'visible');
      hair.setAttribute('x1', x(idx)); hair.setAttribute('x2', x(idx));
      o.rows.forEach((row, r) => {
        const v = row.values[idx];
        dots[r].setAttribute('visibility', v == null ? 'hidden' : 'inherit');
        if (v != null) { dots[r].setAttribute('cx', x(idx)); dots[r].setAttribute('cy', y(r, v)); }
      });
      showTip(pt, (t) => {
        tipHead(t, o.labels[idx]);
        o.rows.forEach((row) => {
          if (row.values[idx] == null) return;
          const f = row.flags[idx];
          tipRow(t, o.fmt(row.values[idx]) + ' 次', row.name + (f > 0 ? '（偏高）' : f < 0 ? '（偏低）' : ''), null);
        });
      });
    }
    function leave() { cross.setAttribute('visibility', 'hidden'); hideTip(); idx = -1; }
    const hit = el('rect', { x: m.l - 6, y: m.t, width: pw + 12, height: rows * rowH, fill: 'transparent' }, svg);
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      focusAt(Math.round(((e.clientX - r.left - m.l) / pw) * (n - 1)), { x: e.clientX, y: e.clientY });
    });
    hit.addEventListener('pointerleave', leave);
    svg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = Math.max(0, Math.min(n - 1, idx < 0 ? n - 1 : idx + (e.key === 'ArrowRight' ? 1 : -1)));
      const r = svg.getBoundingClientRect();
      focusAt(next, { x: r.left + x(next), y: r.top + m.t + 10 });
    });
    svg.addEventListener('blur', leave);
  }

  /* ---------- 熱度圖（每一格就是感應區） ---------- */
  function heat(host, o) {
    host.textContent = '';
    const W = width(host), left = 58, right = 6, top = 4;
    const cols = o.values[0].length, rows = o.rows.length;
    const cw = (W - left - right) / cols, chh = o.cellH || 26, rowGap = o.marks ? 8 : 2;
    const H = top + rows * (chh + rowGap) + 22;
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.title || '', class: 'chart-svg' }, host);
    const classOf = (v) => Math.max(0, Math.min(6, o.classOf ? o.classOf(v) : Math.round(v)));
    for (let r = 0; r < rows; r++) {
      const yy = top + r * (chh + rowGap);
      el('text', { x: left - 10, y: yy + chh / 2 + 4, 'text-anchor': 'end', class: 'lab' }, svg, o.rows[r]);
      for (let c = 0; c < cols; c++) {
        const v = o.values[r][c], k = classOf(v);
        const cell = el('rect', { x: left + c * cw + 1, y: yy, width: Math.max(1, cw - 2), height: chh, fill: RAMP[k], class: 'cell' }, svg);
        if (o.cellText && cw > 34) {
          el('text', { x: left + c * cw + cw / 2, y: yy + chh / 2 + 4, 'text-anchor': 'middle', class: 'incell', fill: k >= 5 ? '#ffffff' : INK, 'pointer-events': 'none' }, svg, o.cellText(v));
        }
        cell.addEventListener('pointermove', (e) => showTip({ x: e.clientX, y: e.clientY }, (t) => o.tip(t, r, c, v)));
        cell.addEventListener('pointerleave', hideTip);
      }
    }
    for (const mk of o.marks || []) {
      const yy = top + mk.row * (chh + rowGap) + chh + 2.5;
      el('line', { x1: left + mk.from * cw + 1, x2: left + (mk.to + 1) * cw - 1, y1: yy, y2: yy, stroke: mk.color, 'stroke-width': 3, 'stroke-linecap': 'round' }, svg);
    }
    for (const t of o.ticks || []) {
      el('text', { x: left + t.i * cw + cw / 2, y: H - 6, 'text-anchor': 'middle', class: 'ax' }, svg, t.label);
    }
  }

  /* ---------- 單一牛位的每日長條（含自身基準範圍） ---------- */
  function columns(host, o) {
    host.textContent = '';
    const W = width(host), H = o.height || 240;
    const m = { l: 34, r: 14, t: 14, b: 26 };
    const n = o.values.length, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const bw = pw / n, y = (v) => m.t + ph - (Math.max(0, Math.min(o.yMax, v)) / o.yMax) * ph;
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.title || '', class: 'chart-svg' }, host);
    for (const v of o.yTicks) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: v === 0 ? AXIS : GRID, 'stroke-width': 1 }, svg);
      el('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }, svg, String(v));
    }
    // 基準範圍：每天一段，平均 ± 門檻
    let band = '', mean = '';
    o.base.forEach((b, i) => {
      if (!b) return;
      const x0 = m.l + i * bw, x1 = x0 + bw;
      band += 'M' + x0.toFixed(1) + ',' + y(b.mean + b.thr).toFixed(1) + 'H' + x1.toFixed(1) + 'V' + y(b.mean - b.thr).toFixed(1) + 'H' + x0.toFixed(1) + 'Z';
      mean += 'M' + x0.toFixed(1) + ',' + y(b.mean).toFixed(1) + 'H' + x1.toFixed(1);
    });
    el('path', { d: band, fill: INK, 'fill-opacity': 0.09 }, svg);
    const colW = Math.min(24, Math.max(2, bw - 2));
    o.values.forEach((v, i) => {
      if (v <= 0) return;
      const x0 = m.l + i * bw + (bw - colW) / 2, yy = y(v), r = 0;
      const fill = o.flags[i] > 0 ? o.colors.high : o.flags[i] < 0 ? o.colors.low : o.colors.normal;
      const base = m.t + ph;
      el('path', { d: 'M' + x0 + ',' + base + 'V' + (yy + r) + 'Q' + x0 + ',' + yy + ' ' + (x0 + r) + ',' + yy + 'H' + (x0 + colW - r) + 'Q' + (x0 + colW) + ',' + yy + ' ' + (x0 + colW) + ',' + (yy + r) + 'V' + base + 'Z', fill }, svg);
    });
    el('path', { d: mean, fill: 'none', stroke: INK, 'stroke-width': 1.5 }, svg);
    for (const t of o.ticks || []) {
      el('text', { x: m.l + t.i * bw + bw / 2, y: H - 8, 'text-anchor': 'middle', class: 'ax' }, svg, t.label);
    }
    const hl = el('rect', { y: m.t, width: bw, height: ph, fill: INK, 'fill-opacity': 0.08, visibility: 'hidden', 'pointer-events': 'none' }, svg);
    const hit = el('rect', { x: m.l, y: m.t, width: pw, height: ph, fill: 'transparent' }, svg);
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left - m.l) / bw)));
      hl.setAttribute('x', m.l + i * bw); hl.setAttribute('visibility', 'visible');
      showTip({ x: e.clientX, y: e.clientY }, (t) => o.tip(t, i));
    });
    hit.addEventListener('pointerleave', () => { hl.setAttribute('visibility', 'hidden'); hideTip(); });
  }

  /* ---------- 橫條（同一個量、同一個顏色） ---------- */
  function hbars(host, o) {
    host.textContent = '';
    const W = width(host, 240), left = 58, right = 52, rowH = 34, top = 6;
    const H = top + o.rows.length * rowH + 4;
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.title || '', class: 'chart-svg' }, host);
    const pw = W - left - right;
    el('line', { x1: left, x2: left, y1: top, y2: H - 4, stroke: AXIS, 'stroke-width': 1 }, svg);
    o.rows.forEach((row, i) => {
      const yy = top + i * rowH + (rowH - 16) / 2, w = Math.max(2, (row.value / o.max) * pw);
      el('text', { x: left - 10, y: yy + 12, 'text-anchor': 'end', class: 'lab' }, svg, row.name);
      const bar = el('rect', { x: left, y: yy + 2, width: w, height: 12, fill: o.color, class: 'cell' }, svg);
      el('text', { x: left + w + 8, y: yy + 12, class: 'lab' }, svg, row.label);
      bar.addEventListener('pointermove', (e) => showTip({ x: e.clientX, y: e.clientY }, (t) => o.tip(t, i)));
      bar.addEventListener('pointerleave', hideTip);
    });
  }

  /* ---------- 小趨勢線 ---------- */
  function spark(host, values, max, color) {
    host.textContent = '';
    const W = 132, H = 30, n = values.length;
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' }, host);
    const x = (i) => 3 + (i * (W - 10)) / (n - 1), y = (v) => H - 4 - (v / max) * (H - 8);
    el('path', { d: values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(''), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    el('circle', { cx: x(n - 1), cy: y(values[n - 1]), r: 3.5, fill: color, stroke: SURFACE, 'stroke-width': 2 }, svg);
  }

  /* ---------- 圖表的表格版本 ---------- */
  function table(host, head, rows) {
    host.textContent = '';
    const tb = h('table', 'data', host);
    const tr = h('tr', '', h('thead', '', tb));
    head.forEach((c) => h('th', '', tr, c));
    const body = h('tbody', '', tb);
    rows.forEach((r) => { const row = h('tr', '', body); r.forEach((c, i) => h(i ? 'td' : 'th', '', row, String(c))); });
  }

  window.Charts = { line, multiples, heat, columns, hbars, spark, table, showTip, hideTip, tipHead, tipRow, RAMP, h };
})();
