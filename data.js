/* 推料小牛 監控台：資料模型、模擬紀錄產生器、異常判斷
 *
 * 一筆巡邏紀錄 record：
 *   { id, t(毫秒時間), day(第幾天，0 = 最早，DAYS = 今天), slot(第幾個排程時段，-1 = 手動),
 *     stalls: [{ dist(側向距離 cm), feed(有沒有飼料), pushed(有沒有推) } × 4],
 *     dur(用時 秒), src('sim' 模擬 | 'live' 現場展示) }
 *
 * 之後接上實車時，只要把真的紀錄換成同樣格式，下面的統計與異常判斷都不用改。
 */
(function () {
  'use strict';

  const STALLS = 4;
  const DAYS = 60;            // 長期資料涵蓋到昨天為止的 60 個完整日
  const THRESH_CM = 15;       // 側向距離小於這個值就判定「有飼料」
  const SLOTS = [
    { h: 6, label: '06:00' }, { h: 9, label: '09:00' }, { h: 12, label: '12:00' },
    { h: 15, label: '15:00' }, { h: 18, label: '18:00' }, { h: 21, label: '21:00' },
  ];
  const SEED = 11;

  // 模擬用：各時段還有剩料的機率（剛餵完高，過幾小時就吃得差不多）
  const SLOT_BASE = [0.97, 0.75, 0.22, 0.06, 0.95, 0.32];
  const STALL_FACTOR = [1.0, 0.92, 1.08, 0.96];

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const round1 = (v) => Math.round(v * 10) / 10;

  function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function dayDate(day, now) {
    const x = startOfDay(now); x.setDate(x.getDate() - (DAYS - day)); return x;
  }
  function fmtMD(d) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  function fmtHM(d) { return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  // 模擬情境：牛位 1 從第 47 天起剩料變多（採食變差）；牛位 4 在第 17–22 天很早就吃光（給料不足）
  function leftoverProb(stall, day, slot) {
    let p = Math.min(0.98, SLOT_BASE[slot] * STALL_FACTOR[stall]);
    if (stall === 0 && day >= 47) {
      const r = Math.min(1, (day - 46) / 4);
      p = p + (0.97 - p) * 0.95 * r;
    }
    if (stall === 3 && day >= 17 && day <= 22) p *= 0.22;
    return p;
  }

  function generate(now) {
    const rng = mulberry32(SEED);
    const records = [];
    const nowMs = now.getTime();
    for (let d = 0; d <= DAYS; d++) {
      const date = dayDate(d, now);
      for (let k = 0; k < SLOTS.length; k++) {
        const t = new Date(date);
        t.setHours(SLOTS[k].h, Math.floor(rng() * 4), Math.floor(rng() * 60));
        const stalls = [];
        let pushes = 0;
        for (let s = 0; s < STALLS; s++) {
          const feed = rng() < leftoverProb(s, d, k);
          const dist = round1(feed ? 5.5 + rng() * 4.5 : 22 + rng() * 7);
          stalls.push({ dist, feed, pushed: feed });
          if (feed) pushes++;
        }
        const dur = Math.round(31 + pushes * 4.5 + rng() * 3);
        if (t.getTime() > nowMs) continue;          // 今天還沒到的時段不產生
        records.push({ id: 'R' + String(d).padStart(2, '0') + k, t: t.getTime(), day: d, slot: k, stalls, dur, src: 'sim' });
      }
    }
    return records;
  }

  // daily[s][d]：牛位 s 在第 d 天被推料的次數（只算完整的 0..DAYS-1 天）
  function dailyCounts(records) {
    const daily = Array.from({ length: STALLS }, () => new Array(DAYS).fill(0));
    for (const r of records) {
      if (r.day < 0 || r.day >= DAYS) continue;
      r.stalls.forEach((st, s) => { if (st.pushed) daily[s][r.day]++; });
    }
    return daily;
  }

  function movingAvg(values, win) {
    return values.map((_, i) => {
      const a = Math.max(0, i - win + 1);
      let sum = 0;
      for (let k = a; k <= i; k++) sum += values[k];
      return sum / (i - a + 1);
    });
  }

  /* 異常判斷（每個牛位跟「自己的過去」比）
   *   基準 = 4 天前往回最多 28 個「沒有被標記」的日子的平均與標準差
   *   當日標記 = 最近 3 天平均 與 基準平均 相差超過 max(1.5 個標準差, 1 次)
   *   警示事件 = 同方向的標記連續 3 天以上（中間允許斷 2 天）
   */
  function analyze(daily) {
    const out = [];
    for (let s = 0; s < daily.length; s++) {
      const v = daily[s], n = v.length;
      const raw = new Array(n).fill(0);
      const base = new Array(n).fill(null);
      for (let t = 0; t < n; t++) {
        const pool = [];
        for (let k = t - 4; k >= 0 && pool.length < 28; k--) if (raw[k] === 0) pool.push(v[k]);
        if (pool.length < 10) continue;
        const mean = pool.reduce((a, b) => a + b, 0) / pool.length;
        const sd = Math.sqrt(pool.reduce((a, b) => a + (b - mean) * (b - mean), 0) / pool.length);
        const thr = Math.max(1.5 * sd, 1.0);
        base[t] = { mean, sd, thr };
        const recent = (v[t] + v[t - 1] + v[t - 2]) / 3;
        if (recent - mean > thr) raw[t] = 1;
        else if (mean - recent > thr) raw[t] = -1;
      }
      const episodes = [];
      let cur = null;
      for (let t = 0; t < n; t++) {
        if (raw[t] !== 0) {
          if (cur && cur.dir === raw[t] && t - cur.end <= 3) { cur.end = t; cur.count++; }
          else { if (cur) episodes.push(cur); cur = { stall: s, dir: raw[t], start: t, end: t, count: 1 }; }
        }
      }
      if (cur) episodes.push(cur);
      const kept = episodes.filter((e) => e.count >= 3);
      const flags = new Array(n).fill(0);
      for (const e of kept) {
        for (let t = e.start; t <= e.end; t++) flags[t] = e.dir;
        e.active = e.end >= n - 2;
        e.days = e.end - e.start + 1;
        e.baseMean = base[e.start].mean;
        const a = Math.max(e.start, e.end - 2);
        let sum = 0; for (let t = a; t <= e.end; t++) sum += v[t];
        e.recentMean = sum / (e.end - a + 1);
      }
      out.push({ flags, base, episodes: kept });
    }
    return out;
  }

  // rates[s][k]：牛位 s 在時段 k 偵測到飼料的比例（dayFrom..dayTo，含頭尾）
  function slotRates(records, dayFrom, dayTo) {
    const hit = Array.from({ length: STALLS }, () => new Array(SLOTS.length).fill(0));
    const tot = Array.from({ length: STALLS }, () => new Array(SLOTS.length).fill(0));
    for (const r of records) {
      if (r.slot < 0 || r.day < dayFrom || r.day > dayTo) continue;
      r.stalls.forEach((st, s) => { tot[s][r.slot]++; if (st.feed) hit[s][r.slot]++; });
    }
    return hit.map((row, s) => row.map((h, k) => (tot[s][k] ? h / tot[s][k] : 0)));
  }

  function toCSV(records) {
    const head = ['日期', '時間'];
    for (let s = 1; s <= STALLS; s++) head.push('牛位' + s + '側向距離cm', '牛位' + s + '動作');
    head.push('推料格數', '用時秒', '資料來源');
    const lines = [head.join(',')];
    for (const r of records) {
      const d = new Date(r.t);
      const row = [d.getFullYear() + '/' + fmtMD(d), fmtHM(d)];
      let pushes = 0;
      for (const st of r.stalls) { row.push(st.dist.toFixed(1), st.pushed ? '推料' : '通過'); if (st.pushed) pushes++; }
      row.push(pushes, r.dur, r.src === 'live' ? '現場展示' : '模擬');
      lines.push(row.join(','));
    }
    return '﻿' + lines.join('\r\n');
  }

  const api = { STALLS, DAYS, THRESH_CM, SLOTS, generate, dailyCounts, movingAvg, analyze, slotRates, toCSV, dayDate, fmtMD, fmtHM, mulberry32, round1 };
  if (typeof window !== 'undefined') window.FeedData = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
