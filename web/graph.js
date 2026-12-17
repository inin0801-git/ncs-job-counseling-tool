/* ④ 시장 그래프 — 방사형(목표시장 내 직무 특성별 백분위)과 산점도(시장 몫 × 임금, 상단·중간·하단 음영). SVG 직접 그림(외부 라이브러리 없음).
 * 지표는 ④ 분포 결과(공고별 세분류·조회수·임금 글)에서 계산 — 공고 값을 직무(세분류) 값으로 바꿀 때는
 * 그 세분류가 나온 공고들의 값을 '그 공고에서 그 세분류의 몫'으로 가중한 중앙값:
 *   직무수요 = 시장 몫, 공고 수 = 그 세분류가 나온 공고 수, 임금 수준 = 공고 임금 하한의 월 환산(연봉÷12) 가중 중앙값,
 *   관심도 = 공고 조회수 가중 중앙값, 주된 직무비율 = 그 세분류가 공고의 1위인 비율.
 * 백분위 기준 = 공고 MIN_REF건 이상 세분류(값이 불안정한 1~2건짜리 제외). 산점도는 공고 MIN_MAP건 이상만 점으로.
 */
(() => {
"use strict";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MIN_REF = 5, MIN_MAP = 3;
const pct = v => `${(v * 100).toFixed(1)}%`;
const won = v => v == null ? "-" : `${Math.round(v).toLocaleString()}만원`;

/** 임금 글 → 월 환산 하한(만원). "월급 215만원" → 215, "연봉 4,000만원 이상" → 333(÷12). 못 읽으면 null */
function monthly(s) {
  const t = String(s || "").replace(/\\n/g, " ").replace(/,/g, "");
  const m = t.match(/(연봉|월급)\s*(\d+)\s*만원/);
  if (!m) return null;
  return m[1] === "월급" ? +m[2] : Math.round(+m[2] / 12);
}
/** 가중 중앙값: [[값, 가중치]] → 가중치 누적이 절반을 넘는 첫 값 */
function wmedian(pairs) {
  const a = pairs.filter(([v, w]) => v != null && w > 0).sort((x, y) => x[0] - y[0]);
  if (!a.length) return null;
  const half = a.reduce((t, [, w]) => t + w, 0) / 2;
  let acc = 0;
  for (const [v, w] of a) { acc += w; if (acc >= half) return v; }
  return a[a.length - 1][0];
}
/** 분포 결과 → {code: 세분류 + viewMed, salMed, salN, main, mainRate}
 *  공고 값(임금·조회수)을 직무(세분류) 값으로: 그 세분류가 나온 공고들의 값을, 공고마다 '그 공고에서 그 세분류의 몫'을
 *  가중치로 한 가중 중앙값. 몫이 큰(주 직무인) 공고일수록 그 직무의 값에 더 크게 반영된다. */
function stats(d) {
  const by = {};
  d.segs.forEach(s => { by[s.code] = { ...s, views: [], sal: [], main: 0 }; });
  d.posts.forEach(p => {
    const a = monthly(p.salary);
    p.segs.forEach((s, i) => {
      const b = by[s.code];
      if (!b) return;
      b.views.push([p.view, s.share]);
      if (a) b.sal.push([a, s.share]);
      if (i === 0) b.main++;
    });
  });
  Object.values(by).forEach(b => {
    b.viewMed = wmedian(b.views); b.salMed = wmedian(b.sal); b.salN = b.sal.length;
    b.mainRate = b.posts ? b.main / b.posts : 0;
  });
  return by;
}

// ── 방사형 ─────────────────────────────
const AXES = [
  { k: "share", lab: "직무수요", fmt: s => `시장 몫 ${APP.shareTxt(s)}` },
  { k: "posts", lab: "공고 수", fmt: s => `${s.posts}건` },
  { k: "salMed", lab: "임금 수준", fmt: s => `월 ${won(s.salMed)}` },
  { k: "viewMed", lab: "관심도(조회수)", fmt: s => s.viewMed == null ? "-" : `조회수 ${Math.round(s.viewMed).toLocaleString()}` },
  { k: "mainRate", lab: "주된 직무비율", fmt: s => pct(s.mainRate) },
];
function refSet(st) {
  const all = Object.values(st);
  const r = all.filter(s => s.posts >= MIN_REF);
  return r.length >= 5 ? r : all;
}
function pctl(ref, k, v) {
  if (v == null) return null;
  const vals = ref.map(s => s[k]).filter(x => x != null);
  return vals.length ? Math.round(vals.filter(x => x <= v).length / vals.length * 100) : null;
}
const KIND = { 경력: { cls: "k-career", color: "var(--k-career)", dash: "" }, 희망: { cls: "k-hope", color: "var(--k-hope)", dash: "5 4" } };

/** series: [{kind, seg}] (seg = stats 항목) */
function radarSVG(st, series) {
  const ref = refSet(st);
  const W = 460, H = 320, cx = 230, cy = 165, R = 110, n = AXES.length;
  const ang = i => (-90 + i * 360 / n) * Math.PI / 180;
  const P = (i, r) => [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))];
  const poly = r => AXES.map((_, i) => P(i, r).map(v => v.toFixed(1)).join(",")).join(" ");
  let g = "";
  [25, 50, 75, 100].forEach(t => { g += `<polygon points="${poly(R * t / 100)}" fill="none" stroke="var(--line)" stroke-width="1"/>`; });
  AXES.forEach((a, i) => {
    const [x, y] = P(i, R);
    g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--line)" stroke-width="1"/>`;
    const [lx, ly] = P(i, R + 22);
    const anc = Math.abs(lx - cx) < 8 ? "middle" : lx > cx ? "start" : "end";
    g += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anc}" class="g-ax">${a.lab}</text>`;
  });
  [25, 50, 75].forEach(t => { g += `<text x="${cx + 4}" y="${(cy - R * t / 100 + 4).toFixed(1)}" class="g-tick">${t}</text>`; });
  series.forEach(({ kind, seg }) => {
    const K = KIND[kind];
    const vals = AXES.map(a => pctl(ref, a.k, seg[a.k]));
    const pts = vals.map((v, i) => P(i, R * (v ?? 0) / 100));
    g += `<polygon points="${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}" fill="${K.color}" fill-opacity="0.12" stroke="${K.color}" stroke-width="2" ${K.dash ? `stroke-dasharray="${K.dash}"` : ""}/>`;
    pts.forEach(([x, y], i) => {
      const tip = `${kind} · ${seg.name}\n${AXES[i].lab}: 백분위 ${vals[i] ?? "-"} (상위 ${vals[i] == null ? "-" : 100 - vals[i] + "%"})\n값 ${AXES[i].fmt(seg)}${seg.posts < MIN_REF ? `\n공고 ${seg.posts}건 — 참고값` : ""}`;
      g += kind === "희망"
        ? `<path d="M${x.toFixed(1)},${(y - 6).toFixed(1)} l5.5,9.5 h-11 z" fill="${K.color}" stroke="var(--card)" stroke-width="1.5" data-tip="${esc(tip)}" class="g-pt"/>`
        : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${K.color}" stroke="var(--card)" stroke-width="1.5" data-tip="${esc(tip)}" class="g-pt"/>`;
    });
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="방사형 그래프: 경력·희망 직무의 특성별 시장 백분위">${g}</svg>
    <p class="g-note">기준: 공고 ${MIN_REF}건 이상 세분류 ${ref.length}개 중 백분위(100 = 가장 높음)</p>`;
}

// ── 시장 지도 ─────────────────────────────
function mapSVG(d, st, series) {
  const W = 640, H = 380, L = 84, Rr = 18, T = 30, B = 46;
  const pw = W - L - Rr, ph = H - T - B;
  const mine = new Map();
  series.forEach(({ kind, seg }) => { mine.set(seg.code, [...(mine.get(seg.code) || []), kind]); });
  const pts = Object.values(st).filter(s => s.salMed != null && (s.posts >= MIN_MAP || mine.has(s.code)));
  if (!pts.length) return `<p class="note">그릴 세분류가 없습니다.</p>`;
  // 가로 = 시장 몫(%) 로그 눈금 (몫이 0.05%~12%로 퍼져 있어 직선 눈금이면 대부분이 왼쪽에 몰림)
  const xs = pts.map(s => s.share * 100);
  const x0 = Math.log10(Math.max(0.03, Math.min(...xs) * 0.7)), x1 = Math.log10(Math.max(...xs) * 1.3);
  const X = v => L + (Math.log10(Math.max(v, 1e-6)) - x0) / (x1 - x0) * pw;
  // 세로 = 월 임금(만원). 눈금 간격은 범위에 맞춰 10·20·25·50·100 중 눈금 4~8개가 되는 것
  const ys = pts.map(s => s.salMed);
  const span = Math.max(...ys) * 1.05 - Math.min(...ys) * 0.95;
  const step = [10, 20, 25, 50, 100, 200].find(s => span / s <= 7) || 200;
  const yLo = Math.floor(Math.min(...ys) * 0.95 / step) * step, yHi = Math.ceil(Math.max(...ys) * 1.05 / step) * step;
  const Y = v => T + (1 - (v - yLo) / (yHi - yLo)) * ph;
  // 상단·중간·하단 경계(시장 몫): 상단 = 몫 5% 이상 또는 순위 상위 10%, 중간 = 상위 50%
  const ranked = [...d.segs].sort((a, b) => a.rank - b.rank);
  const nS = ranked.length;
  const tTop = Math.min(0.05, ranked[Math.max(0, Math.ceil(nS * 0.1) - 1)].share) * 100;
  const tMid = ranked[Math.max(0, Math.ceil(nS * 0.5) - 1)].share * 100;
  const xa = L, xb = L + pw, xm = Math.max(xa, Math.min(xb, X(tMid))), xt = Math.max(xa, Math.min(xb, X(tTop)));
  let g = "";
  const band = (a, b, cls, lab, tip) => {
    if (b - a < 1) return;
    g += `<rect x="${a.toFixed(1)}" y="${T}" width="${(b - a).toFixed(1)}" height="${ph}" class="${cls}" data-tip="${esc(tip)}"/>`;
    g += `<text x="${((a + b) / 2).toFixed(1)}" y="${T - 10}" text-anchor="middle" class="g-band-lab ${cls}-t">${lab}</text>`;
  };
  band(xa, xm, "g-low", "하단", `하단 — 시장 몫 ${tMid.toFixed(2)}% 미만 (순위 하위 50%)`);
  band(xm, xt, "g-mid", "중간", `중간 — 시장 몫 ${tMid.toFixed(2)}% ~ ${tTop.toFixed(2)}% (순위 상위 50%)`);
  band(xt, xb, "g-top", "상단", `상단 — 시장 몫 ${tTop.toFixed(2)}% 이상 (몫 5% 이상 또는 순위 상위 10%)`);
  // 눈금
  for (let v = yLo; v <= yHi; v += step) {
    g += `<line x1="${L}" x2="${L + pw}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)" stroke-width="1" opacity=".7"/>`;
    g += `<text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" class="g-tick">${v.toLocaleString()}</text>`;
  }
  [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20].forEach(v => {
    const x = X(v);
    if (x < L - 1 || x > L + pw + 1) return;
    g += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T}" y2="${T + ph}" stroke="var(--line)" stroke-width="1" opacity=".5"/>`;
    g += `<text x="${x.toFixed(1)}" y="${T + ph + 16}" text-anchor="middle" class="g-tick">${v}%</text>`;
  });
  g += `<text x="${L + pw / 2}" y="${H - 6}" text-anchor="middle" class="g-ax">시장 몫 (%, 로그 눈금)</text>`;
  g += `<text x="16" y="${T + ph / 2}" text-anchor="middle" class="g-ax" transform="rotate(-90 16 ${T + ph / 2})">임금 수준(월, 만원)</text>`;
  const tipOf = s => `${s.name} (${s.small_name})\n시장 ${s.rank}위 · 시장 몫 ${APP.shareTxt(s)} · 공고 ${s.posts}건\n임금 수준 월 ${won(s.salMed)} · 관심도(조회수) ${s.viewMed == null ? "-" : Math.round(s.viewMed).toLocaleString()}\n주된 직무비율 ${pct(s.mainRate)}`;
  const rOf = s => 3 + Math.sqrt(s.posts) * 1.3;
  pts.filter(s => !mine.has(s.code)).forEach(s => {
    g += `<circle cx="${X(s.share * 100).toFixed(1)}" cy="${Y(s.salMed).toFixed(1)}" r="${rOf(s).toFixed(1)}" class="g-dot" data-tip="${esc(tipOf(s))}"/>`;
  });
  // 구직자 직무 이름표 — 항상 자기 점 바로 옆. 오른쪽에 자리가 있으면 오른쪽, 없으면 왼쪽.
  // 두 이름표가 서로 겹치거나 다른 점을 가리면 ① 왼쪽 점의 이름표를 왼쪽으로 옮겨 보고 ② 그래도 겹치면 위·아래로 벌림
  const tw = s => s.name.length * 12.5 + 4;                      // 굵은 12px 한글 기준 대략 너비
  const labs = pts.filter(s => mine.has(s.code)).map(s => {
    const x = X(s.share * 100), y = Y(s.salMed), r = rOf(s) + 4;
    return { s, x, y, r, right: x + r + 8 + tw(s) <= L + pw, ly: y + 4 };
  });
  const box = l => { const w = tw(l.s), x0 = l.right ? l.x + l.r + 8 : l.x - l.r - 8 - w; return [x0, x0 + w, l.ly - 12, l.ly + 3]; };
  const hit = (a, b) => { const A = box(a), B = box(b); return A[0] < B[1] && B[0] < A[1] && A[2] < B[3] && B[2] < A[3]; };
  const covers = (l, p) => { const B = box(l); return p.x + p.r > B[0] && p.x - p.r < B[1] && p.y + p.r > B[2] && p.y - p.r < B[3]; };
  if (labs.length === 2) {
    const [a, b] = labs[0].x <= labs[1].x ? labs : [labs[1], labs[0]];      // a = 왼쪽 점
    const bad = () => hit(a, b) || covers(a, b) || covers(b, a);
    if (bad() && a.x - a.r - 8 - tw(a.s) >= L) a.right = false;
    if (bad()) {
      const up = a.y <= b.y ? a : b, dn = up === a ? b : a;
      up.ly = up.y - up.r - 2;
      dn.ly = dn.y + dn.r + 14;
    }
  }
  labs.forEach(l => { l.lx = l.right ? l.x + l.r + 8 : l.x - l.r - 8; });
  labs.forEach(({ s }) => {
    const x = X(s.share * 100), y = Y(s.salMed), kinds = mine.get(s.code);
    const tip = `구직자 ${kinds.join("·")} · ${tipOf(s)}${s.posts < MIN_MAP ? `\n공고 ${s.posts}건 — 참고값` : ""}`;
    kinds.forEach((k, i) => {
      const K = KIND[k], dx = kinds.length > 1 ? (i ? 7 : -7) : 0, r = rOf(s) + 2;
      g += k === "희망"
        ? `<path d="M${(x + dx).toFixed(1)},${(y - r - 2).toFixed(1)} l${(r + 2).toFixed(1)},${(1.75 * r + 3).toFixed(1)} h${(-2 * r - 4).toFixed(1)} z" fill="${K.color}" stroke="var(--card)" stroke-width="2" data-tip="${esc(tip)}" class="g-pt"/>`
        : `<circle cx="${(x + dx).toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${K.color}" stroke="var(--card)" stroke-width="2" data-tip="${esc(tip)}" class="g-pt"/>`;
    });
  });
  labs.forEach(({ s, lx, ly, right }) => {
    const kinds = mine.get(s.code);
    g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${right ? "start" : "end"}" class="g-lab ${kinds.includes("희망") ? "g-lab-hope" : "g-lab-career"}">${esc(s.name)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="산점도: 세분류별 시장 몫과 월 임금 수준, 구직자 직무 강조">${g}</svg>
    <p class="g-note">점 = 공고 ${MIN_MAP}건 이상 세분류 ${pts.filter(s => !mine.has(s.code)).length}개(크기 = 공고 수) · 음영 = 시장 몫 기준 위치</p>`;
}

/** 그래프 안 data-tip 요소에 마우스를 올리면 정보 창 */
function bindTip(box) {
  if (box.dataset.tipBound) return;
  box.dataset.tipBound = "1";
  const tip = document.createElement("div");
  tip.className = "g-tip";
  tip.hidden = true;
  box.appendChild(tip);
  box.addEventListener("mousemove", e => {
    const t = e.target.closest("[data-tip]");
    if (!t || !box.contains(t)) { tip.hidden = true; return; }
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    const r = box.getBoundingClientRect();
    let x = e.clientX - r.left + 14, y = e.clientY - r.top + 14;
    if (x + tip.offsetWidth > r.width) x = e.clientX - r.left - tip.offsetWidth - 14;
    if (y + tip.offsetHeight > r.height) y = e.clientY - r.top - tip.offsetHeight - 14;
    tip.style.left = `${Math.max(0, x)}px`;
    tip.style.top = `${Math.max(0, y)}px`;
  });
  box.addEventListener("mouseleave", () => { tip.hidden = true; });
}

window.P4Graph = { stats, radarSVG, mapSVG, bindTip, MIN_REF };
})();
