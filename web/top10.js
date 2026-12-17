/* ⑤ 직무별 공고 조회수 TOP10 — ④ 분포 결과(A.S.dist)의 공고 중 고른 NCS 세분류가 나온 공고를 조회수 순으로 10개.
 * 열: 순위 · 공고 제목(고용24 링크) · 기업 · 임금 · 마감일 · 조회수 · 근거 문장(이 공고에서 그 세분류 몫).
 * 조회수는 ② 수집 시점 값. 마감일이 지난 공고는 늘 뺀다(지원할 수 없으므로). 선택: 이 세분류가 공고의 1위(주된 직무)인 것만.
 */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const A = window.APP;
const N = 10;
const LINK_OK = /^https:\/\/www\.work24\.go\.kr\//;   // 고용24 주소만 링크로

function setStatus(t, kind = "") {
  const el = $("#p5-status");
  el.textContent = t;
  el.className = `status${kind ? " " + kind : ""}`;
}
/** 수집기의 줄 구분 " \n "(글자 그대로) → " · " */
const flat = s => String(s ?? "").replace(/\s*\\n\s*/g, " · ").trim();
const pct = v =>`${(v * 100).toFixed(1)}%`;
const DATE_RE = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/;

/** "2026.12.10 (목) 09:00" → Date (자정), 못 읽으면 null ("채용시까지" 등) */
function closeDate(s) {
  const m = String(s || "").match(DATE_RE);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
/** 마감일 칸 글: 날짜면 "2026.12.31", 아니면 괄호 설명을 뺀 글("채용시까지") */
function closeText(s) {
  const t = flat(s), m = t.match(DATE_RE);
  return m ? m[0] : t.replace(/\s*\(.*?\)\s*/g, " ").trim();
}
function today() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

async function dist() {
  if (A.S.dist) return A.shareFix(A.S.dist);
  const id = A.S.market?.jobId;
  if (!id) return null;
  const r = await fetch(`/api/dist?id=${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!r.ok) return null;
  return A.shareFix(A.S.dist = await r.json());
}

// ── 고르기 상자: 구직자 확정 세분류(항상) · 〈④ NCS 분포〉 참고표 상위 20개 소분류에 속한 세분류(참고표 순서) ─────────────
const TOP_SMALL = 20;   // dist.js 참고표와 같은 값
function topSegs(d) {
  const order = new Map(d.smalls.slice(0, TOP_SMALL).map((sm, i) => [sm.code, i]));
  return d.segs.filter(s => order.has(s.small))
    .sort((a, b) => order.get(a.small) - order.get(b.small) || a.rank - b.rank);
}
function fillSelect(d) {
  const by = Object.fromEntries(d.segs.map(s => [s.code, s]));
  const mine = (A.S.seeker?.confirmed || []).filter(c => by[c.code]);
  const mineCodes = new Set(mine.map(c => c.code));
  const top = topSegs(d).filter(s => !mineCodes.has(s.code));
  let pick = A.S.pick?.code;
  if (!pick || !(mineCodes.has(pick) || top.some(s => s.code === pick))) pick = mine[0]?.code || top[0]?.code;   // 목록 밖이면 첫 항목
  const opt = (s, note = "") => `<option value="${esc(s.code)}"${s.code === pick ? " selected" : ""}>${esc(s.small_name)} › ${esc(s.name)} · 공고 ${s.posts}건${note}</option>`;
  $("#p5-seg").innerHTML =
    (mine.length ? `<optgroup label="구직자 확정 세분류">${mine.map(c => opt(by[c.code], ` · 구직자 ${c.kinds.join("·")}`)).join("")}</optgroup>` : "")
    + `<optgroup label="〈④ NCS 분포〉 참고표 상위 ${TOP_SMALL}개 소분류의 세분류">${top.map(s => opt(s, ` · ${s.rank}위`)).join("")}</optgroup>`;
  if (pick) {
    $("#p5-seg").value = pick;
    if (A.S.pick?.code !== pick) { const s = by[pick]; A.S.pick = { code: s.code, name: s.name, small_name: s.small_name }; A.renderCtx(); }
  }
  // 구직자 직무 바로 고르기 단추 (경력 | 희망)
  const btn = c => `<button type="button" class="qk${c.code === pick ? " on" : ""}" data-code="${esc(c.code)}">${esc(c.name)}</button>`;
  const grp = (k, cls) => {
    const l = mine.filter(c => c.kinds.includes(k));
    return l.length ? `<span class="qk-g"><span class="tag ${cls}">구직자 ${k}</span>${l.map(btn).join("")}</span>` : "";
  };
  $("#p5-quick").innerHTML = mine.length ? `<span class="qk-lab">구직자 직무 바로 보기</span>${grp("경력", "k-career")}${grp("희망", "k-hope")}` : "";
}
let GST = null;   // ④와 같은 지표 (graph.js P4Graph.stats)

async function render() {
  const d = await dist();
  if (!d) { $("#p5-result").innerHTML = ""; return setStatus("〈④ NCS 분포〉 결과가 없습니다. 〈④ NCS 분포〉를 먼저 여세요.", "warn"); }
  fillSelect(d);
  const code = $("#p5-seg").value;
  const seg = d.segs.find(s => s.code === code);
  if (!seg) { $("#p5-result").innerHTML = ""; return setStatus("세분류를 고르세요.", "warn"); }
  const onlyMain = $("#p5-main").checked;
  const t0 = today();
  let rows = d.posts.map(p => {
    const i = p.segs.findIndex(s => s.code === code);
    if (i < 0) return null;
    const cd = closeDate(p.close);
    return { p, s: p.segs[i], main: i === 0, closed: cd ? cd < t0 : false };
  }).filter(Boolean);
  const all = rows.length;
  const nClosed = rows.filter(r => r.closed).length;
  rows = rows.filter(r => !r.closed);   // 마감 지난 공고는 늘 뺌
  if (onlyMain) rows = rows.filter(r => r.main);
  rows.sort((a, b) => b.p.view - a.p.view || b.s.share - a.s.share || String(a.p.id).localeCompare(String(b.p.id)));
  const top = rows.slice(0, N);
  const cond = [nClosed ? `마감 지난 ${nClosed}건 뺌` : "", onlyMain ? "주된 직무인 공고만" : ""].filter(Boolean).join(" · ");
  setStatus("");
  const last = seg.name.charCodeAt(seg.name.length - 1) - 0xAC00;   // 받침 있으면 '이', 없으면 '가'
  const iga = last >= 0 && last < 11172 ? (last % 28 ? "이" : "가") : "이(가)";
  const count = `<b>${esc(seg.name)}</b>${iga} 나온 공고 <b>${all}건</b>${cond ? ` → ${esc(cond)} ${rows.length}건` : ""} 중 <b>조회수 상위 ${top.length}건</b>`;
  const mine = (A.S.seeker?.confirmed || []).find(c => c.code === code);
  const body = top.map((r, k) => {
    const { p, s } = r;
    const title = LINK_OK.test(p.url || "")
      ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a>` : esc(p.title);
    const [sal, ...salMore] = flat(p.salary).split(" · ");
    return `<tr>
      <td class="rk num">${k + 1}</td>
      <td class="tt">${title}<div class="sub">${esc(p.occ || "")}</div></td>
      <td class="co">${esc(flat(p.comp))}</td>
      <td class="sal">${esc(sal)}${salMore.length ? `<div class="sub">${esc(salMore.join(" · "))}</div>` : ""}</td>
      <td class="cl num">${esc(closeText(p.close))}</td>
      <td class="num vw">${p.view.toLocaleString()}</td>
      <td class="ev2">${s.evidence ? `<q>${esc(flat(s.evidence))}</q>` : "<span class='muted'>(NCS 머리말 공고)</span>"}
        <div class="sub">이 공고에서 이 직무의 몫 ${pct(s.share)}${r.main ? " · 주된 직무" : ""}</div></td>
    </tr>`;
  }).join("");
  GST = GST && GST._for === d ? GST : (window.P4Graph ? Object.assign(P4Graph.stats(d), { _for: d }) : {});
  const g = GST[code] || {};
  const won = v => v == null ? "-" : `월 ${Math.round(v).toLocaleString()}만원`;
  $("#p5-result").innerHTML = `<div class="card wide">
    <h2 class="p5-h"><span class="p5-small">${esc(seg.small_name)} ›</span> <span class="p5-segname">${esc(seg.name)}</span>
      ${mine ? mine.kinds.map(k => `<span class="tag ${k === "경력" ? "k-career" : "k-hope"}">구직자 ${esc(k)}</span>`).join(" ") : ""}</h2>
    <div class="p5-kpi">
      <span><b>${seg.rank}위</b> / ${d.n_segs}개 <small>시장 순위</small></span>
      <span><b>${A.shareTxt(seg)}</b> <small>직무수요(몫)</small></span>
      <span><b>${seg.posts}건</b> <small>공고 수</small></span>
      <span><b>${won(g.salMed)}</b> <small>임금 수준</small></span>
      <span><b>${g.viewMed == null ? "-" : Math.round(g.viewMed).toLocaleString()}</b> <small>관심도(조회수)</small></span>
      <span><b>${g.mainRate == null ? "-" : pct(g.mainRate)}</b> <small>주된 직무비율</small></span>
    </div>
    <p class="note">${esc(d.label)} · 수집 ${esc(d.stamp)} · 조회수는 수집 시점 값 · 마감일이 지난 공고는 뺌 · 제목을 누르면 고용24 공고가 새 창으로 열립니다.<br>
      고르기 상자에는 구직자 확정 세분류와 〈④ NCS 분포〉 참고표에 있는 상위 ${TOP_SMALL}개 소분류의 세분류가 있습니다.</p>
    <p class="p5-count">${count}</p>
    ${top.length ? `<div class="tbl-wrap"><table class="top10">
      <colgroup><col class="c-rk"><col class="c-tt"><col class="c-co"><col class="c-sal"><col class="c-cl"><col class="c-vw"><col class="c-ev"></colgroup>
      <thead><tr><th>순위</th><th>공고 제목</th><th>기업</th><th>임금</th><th>마감일</th><th>조회수</th><th>근거 문장</th></tr></thead>
      <tbody>${body}</tbody></table></div>` : `<p class="empty">조건에 맞는 공고가 없습니다.</p>`}
  </div>`;
}

function init() {
  $("#p5-seg").addEventListener("change", () => {
    const d = A.S.dist;
    const s = d?.segs.find(x => x.code === $("#p5-seg").value);
    if (s) { A.S.pick = { code: s.code, name: s.name, small_name: s.small_name }; A.renderCtx(); }
    render();
  });
  $("#p5-quick").addEventListener("click", e => {
    const b = e.target.closest("button[data-code]");
    if (!b) return;
    $("#p5-seg").value = b.dataset.code;
    $("#p5-seg").dispatchEvent(new Event("change"));
  });
  $("#p5-main").addEventListener("change", render);
  document.addEventListener("tab:show", e => { if (e.detail.no === 5 && !e.detail.locked) render(); });
  if (A.S.current === 5 && !A.lockReason(5)) render();
}
init();
})();
