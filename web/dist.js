/* ④ 목표 구직시장 NCS 직무 분포 — ②에서 수집한 공고를 NCS 세분류로 나눠 소분류 → 세분류 막대로 보이고,
 * ③에서 확정한 구직자 세분류의 시장 내 위치(순위·상위 %)와 해석 문구를 붙인다.
 * 공고 분석: 직무 탐색 범위(② KECO 소분류의 NCS 중분류) → 공고마다 최종 탐색 범위(중분류 상위 3) → k3 m1 t0.40 β0.7.
 * 막대 값 = 직무수요(몫) — 공고 하나의 세분류 몫(합 1)을 전체 공고에 걸쳐 더해 정규화한 값. 세분류를 누르면 ⑤ 공고 TOP10 대상으로 고른다.
 */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const A = window.APP;
let CUR = null;        // 지금 보이는 분포 결과
let poll = null;

async function api(url, body) {
  const r = await fetch(url, body === undefined ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch { /* 본문 없음 */ }
  if (!r.ok) { const e = new Error(d.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return d;
}
function setStatus(t, kind = "") {
  const el = $("#p4-status");
  el.textContent = t;
  el.className = `status${kind ? " " + kind : ""}`;
}
const pct = v => `${(v * 100).toFixed(1)}%`;
const num = v => (Math.round(v * 10) / 10).toLocaleString();

// ── 분석 시작·불러오기 ─────────────────────────────
async function ensure(force = false) {
  const m = A.S.market;
  if (!m || m.state !== "done") return;
  if (!force && CUR && CUR.market_id === m.jobId) return render();
  if (!force) {
    try {
      CUR = A.S.dist = await api(`/api/dist?id=${encodeURIComponent(m.jobId)}`);
      setStatus(`저장된 분석 결과 (${CUR.stamp})`);
      return render();
    } catch (e) { if (e.status !== 404) return setStatus(`분포를 읽지 못했습니다 — ${e.message}`, "err"); }
  }
  setStatus("공고 NCS 분석 시작…");
  $("#p4-run").disabled = true;
  try {
    const d = await api("/api/dist/start", { market_id: m.jobId, force });
    if (d.done) { CUR = A.S.dist = d.dist; $("#p4-run").disabled = false; setStatus("완료"); return render(); }
    watch(d.job.id, m.jobId);
  } catch (e) {
    $("#p4-run").disabled = false;
    setStatus(`분석 실패 — ${e.message}`, "err");
  }
}
function watch(jobId, marketId) {
  clearInterval(poll);
  $("#p4-progress").hidden = false;
  const tick = async () => {
    let j;
    try { j = await api(`/api/job?id=${jobId}`); } catch { return; }
    const w = j.stage === "임베딩" && j.total ? 10 + j.done / j.total * 85 : j.stage === "직무조각" && j.total ? j.done / j.total * 10 : 5;
    $("#p4-pfill").style.width = `${Math.min(100, w)}%`;
    $("#p4-ptext").textContent = `${j.stage || "준비"}${j.message ? ` · ${j.message}` : ""} · ${Math.floor(j.elapsed)}초`;
    if (j.state === "running" || j.state === "queued") return;
    clearInterval(poll);
    $("#p4-progress").hidden = true;
    $("#p4-run").disabled = false;
    if (j.state !== "done") return setStatus(j.state === "cancelled" ? "멈춤" : `분석 실패 — ${j.error}`, "err");
    try { CUR = A.S.dist = await api(`/api/dist?id=${encodeURIComponent(marketId)}`); } catch (e) { return setStatus(e.message, "err"); }
    setStatus(`완료 · ${Math.round(j.elapsed)}초`);
    render();
  };
  tick();
  poll = setInterval(tick, 1000);
}

// ── 구직자 위치 ─────────────────────────────
function level(d, s) {
  if (!s) return ["none", "없음", "이 목표시장 공고에서는 보이지 않는 직무입니다. 직무 전환·교육을 검토하거나 〈② 목표시장 설정〉에서 지역·직종을 다시 살펴보세요."];
  const p = s.rank / d.n_segs;
  if (s.share >= 0.05 || p <= 0.1) return ["top", "상단", "목표시장에서 수요가 많은 직무입니다. 이 직무로 바로 구직하는 전략이 맞습니다. 〈⑤ 공고 TOP10〉에서 조회수 높은 공고를 확인하세요."];
  if (p <= 0.5) return ["mid", "중간", "관련 공고가 있습니다. 같은 소분류의 인접 직무도 함께 보며 지원 폭을 넓히세요."];
  return ["low", "하단", "공고가 적은 직무입니다. 인접 직무로의 전환이나 교육을 함께 검토하세요."];
}
/** 세분류 하나의 위치 블록 */
function posBlock(d, c, by) {
  const s = by[c.code];
  const [cls, lab, msg] = level(d, s);
  const where = s ? `시장 ${s.rank}위 / ${d.n_segs}개 · 상위 ${Math.max(1, Math.round(s.rank / d.n_segs * 100))}% · 직무수요(몫) ${A.shareTxt(s)} · 나온 공고 ${s.posts}건`
    : "이 시장 공고에서 나오지 않음";
  const out = c.in_scope === false ? `<span class="tag out">목표시장 범위 밖</span>` : "";
  return `<div class="pos ${cls}">
    <div class="pos-h"><b>${esc(c.name)}</b> <small>${esc(c.small_name || "")}</small> ${out}<span class="lv ${cls}">${lab}</span></div>
    <div class="pos-w num">${where}</div>
    <div class="pos-m">${msg}</div>
    ${s ? `<button type="button" class="pick-seg" data-code="${esc(c.code)}">이 직무 공고 조회수 TOP10 보기</button>` : ""}
  </div>`;
}
/** 구직자 직무의 시장 내 위치 — ③처럼 경력 직무 | 희망 직무 두 칸 (둘 다 체크된 세분류는 두 칸 모두) */
function seekerCard(d) {
  const sk = A.S.seeker;
  if (!sk || !sk.confirmed?.length) {
    return `<div class="card"><h2>구직자 직무의 시장 내 위치</h2><p class="note">〈③ 구직자 직무〉에서 구직자 직무를 분석하고 세분류를 확정하면 여기에 위치가 표시됩니다.</p></div>`;
  }
  const by = Object.fromEntries(d.segs.map(s => [s.code, s]));
  const col = (kind, label, cls) => {
    const list = sk.confirmed.filter(c => c.kinds.includes(kind));
    return `<div class="pos-col ${cls}"><h3><span class="tag ${cls}">구직자 ${kind}</span> ${label} <small>${list.length}개</small></h3>
      ${list.length ? list.map(c => posBlock(d, c, by)).join("") : `<p class="note">〈③ 구직자 직무〉에서 ${label}의 세분류를 체크하면 여기에 나옵니다.</p>`}</div>`;
  };
  return `<div class="card"><h2>구직자 직무의 시장 내 위치 <small>〈③ 구직자 직무〉에서 확정(체크)한 세분류 — 더 보려면 〈③ 구직자 직무〉에서 체크를 추가${sk.stale ? " · 〈③ 구직자 직무〉 다시 분석 필요" : ""}</small></h2>
    <div class="pos-cols">${col("경력", "경력 직무", "k-career")}${col("희망", "희망 직무", "k-hope")}</div></div>`;
}
/** 위치 기준표 (상단·중간·하단·없음) */
function levelTable() {
  return `<div class="card"><h2>위치 기준</h2>
    <table class="lv-table"><thead><tr><th>위치</th><th>기준</th><th>해석</th></tr></thead><tbody>
      <tr><td><span class="lv top">상단</span></td><td>시장 몫 5% 이상 또는 상위 10%</td><td>바로 구직</td></tr>
      <tr><td><span class="lv mid">중간</span></td><td>상위 50%</td><td>인접 직무 함께 검토</td></tr>
      <tr><td><span class="lv low">하단</span></td><td>그 아래</td><td>전환·교육 검토</td></tr>
      <tr><td><span class="lv none">없음</span></td><td>이 시장 공고에 안 나옴</td><td>전환·교육 또는 목표시장 재검토</td></tr>
    </tbody></table></div>`;
}
// ── 지표 정의 옆 작은 선 아이콘 (SVG 직접 — 외부 아이콘 글꼴 없이) ─────────────
const ico = d => `<svg class="g-ico" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const ICON = {
  demand: ico('<path d="M2 14h12M4 12V8M8 12V4M12 12V6"/>'),                                    // 막대 = 수요
  posts: ico('<rect x="3" y="2" width="10" height="12" rx="1.5"/><path d="M5.5 6h5M5.5 9h5M5.5 12h3"/>'),  // 문서 = 공고
  wage: ico('<circle cx="8" cy="8" r="6"/><path d="M5 6l1.5 4.5L8 7l1.5 3.5L11 6M4.8 8h6.4"/>'),     // 동전(₩) = 임금
  view: ico('<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>'), // 눈 = 조회수
  main: ico('<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="3"/><circle cx="8" cy="8" r=".8"/>'), // 과녁 = 주된 업무
  pctl: ico('<path d="M3 13L13 3"/><circle cx="4.5" cy="4.5" r="1.8"/><circle cx="11.5" cy="11.5" r="1.8"/>'), // % = 백분위
  band: ico('<rect x="2" y="3" width="12" height="10" rx="1"/><path d="M6 3v10M10 3v10"/><circle cx="12" cy="6.5" r=".9"/><circle cx="7.8" cy="9.5" r=".9"/>'), // 구역 = 음영
};

// ── 시장 그래프 (방사형 + 산점도) — 경력 1개·희망 1개를 골라 [그래프에 반영] ─────────────
let GST = null;          // P4Graph.stats(CUR) 캐시
function graphPick(d) {
  const by = Object.fromEntries(d.segs.map(s => [s.code, s]));
  const conf = A.S.seeker?.confirmed || [];
  const g = A.S.graph || {};
  const ok = (k, c) => c && conf.some(x => x.code === c && x.kinds.includes(k)) && by[c];
  const first = k => (conf.find(x => x.kinds.includes(k) && by[x.code]) || {}).code || "";
  return { career: ok("경력", g.career) ? g.career : (g.career === "" ? "" : first("경력")),
           hope: ok("희망", g.hope) ? g.hope : (g.hope === "" ? "" : first("희망")) };
}
function graphCard(d) {
  const by = Object.fromEntries(d.segs.map(s => [s.code, s]));
  const conf = A.S.seeker?.confirmed || [];
  const sel = graphPick(d);
  const opts = k => [`<option value="">(그리지 않음)</option>`].concat(conf.filter(c => c.kinds.includes(k)).map(c =>
    `<option value="${esc(c.code)}"${!by[c.code] ? " disabled" : ""}${sel[k === "경력" ? "career" : "hope"] === c.code ? " selected" : ""}>${esc(c.name)}${by[c.code] ? ` · 공고 ${by[c.code].posts}건` : " (이 시장에 없음)"}</option>`)).join("");
  return `<div class="card wide"><h2>시장 그래프 <small>경력 직무 1개 · 희망 직무 1개를 골라 [그래프에 반영]</small></h2>
    <div class="gsel">
      <label><span class="tag k-career">구직자 경력</span> <select id="g-career">${opts("경력")}</select></label>
      <label><span class="tag k-hope">구직자 희망</span> <select id="g-hope">${opts("희망")}</select></label>
      <button type="button" class="primary" id="g-apply">그래프에 반영</button>
      <span class="g-legend"><span class="g-sw k-career"></span>경력(실선·원) <span class="g-sw k-hope"></span>희망(점선·삼각형)</span>
    </div>
    <p class="note g-empty" id="g-empty" hidden>그릴 직무가 없습니다. 위에서 경력·희망 직무 중 하나 이상을 고르고 [그래프에 반영]을 누르세요(〈③ 구직자 직무〉에서 체크한 세분류).</p>
    <div class="gcharts" id="g-charts">
      <div class="gbox"><h3>방사형 — 목표시장 내 직무 특성별 백분위(0~100)</h3><div class="gwrap" id="g-radar"></div></div>
      <div class="gbox"><h3>산점도 — 시장 몫 × 임금</h3><div class="gwrap" id="g-map"></div></div>
    </div>
    <details class="g-def">
      <summary class="g-def-h">(지표 정의) 지표를 어떻게 냈나요?</summary>
      <p class="g-def-lead">모든 지표는 ② 목표시장 설정에서 모은 이 목표시장의 고용24 공고로 계산합니다. 공고 하나에 여러 직무가 함께 적혀 있으면, 그 공고에서 각 직무가 차지하는 비중만큼 나눠서 셉니다.</p>
      <dl>
        <dt>${ICON.demand}직무수요</dt><dd>이 시장의 공고 가운데 이 직무가 차지하는 비중입니다. 높을수록 이 직무를 찾는 공고가 많다는 뜻입니다.</dd>
        <dt>${ICON.posts}공고 수</dt><dd>이 직무가 들어 있는 공고가 몇 건인지 셉니다.</dd>
        <dt>${ICON.wage}임금 수준</dt><dd>이 직무가 들어 있는 공고들의 월 임금 중앙값입니다. 이때, 이 직무가 그 공고의 주된 업무일수록 그 공고의 임금을 더 무겁게 셉니다. 공고에 적힌 <b>최저 금액</b> 기준이고, 연봉은 12로 나눠 월로 바꿨습니다. 실제로 받는 임금과는 다를 수 있습니다.</dd>
        <dt>${ICON.view}관심도(조회수)</dt><dd>임금 수준과 같은 방법으로 공고 조회수의 한가운데 값을 씁니다(수집한 날 기준). 구직자들이 많이 본 직무일수록 높지만, 그만큼 지원자가 많다는 의미는 아닐 수 있습니다.</dd>
        <dt>${ICON.main}주된 직무비율</dt><dd>이 직무가 들어 있는 공고 가운데, 이 직무가 그 공고의 <b>가장 중요한 업무</b>로 나온 비율입니다. 높을수록 이 직무 자체를 뽑으려는 공고가 많다는 뜻입니다.</dd>
        <dt>${ICON.pctl}백분위(방사형)</dt><dd>이 시장의 다른 직무들과 비교한 상대 위치(0~100)입니다. 80이면 다른 직무의 80%보다 같거나 높다는 뜻입니다. 공고가 ${P4Graph.MIN_REF}건이 안 되는 직무는 신뢰하기 어려워서 비교 대상에서 뺐습니다.</dd>
        <dt>${ICON.band}산점도 음영</dt><dd>직무수요에 따라 위 '위치 기준'의 상단·중간·하단 구역을 색으로 나눴습니다(하단의 '위치 기준' 표 참고). 오른쪽일수록 공고가 많고, 위쪽일수록 임금이 높습니다.</dd>
      </dl>
    </details>
  </div>`;
}
function drawGraphs() {
  const d = CUR;
  if (!d || !$("#g-radar")) return;
  GST = GST && GST._for === d ? GST : Object.assign(P4Graph.stats(d), { _for: d });
  const sel = { career: $("#g-career").value, hope: $("#g-hope").value };
  A.S.graph = sel;
  A.save();
  const series = [["경력", sel.career], ["희망", sel.hope]].filter(([, c]) => c && GST[c]).map(([kind, c]) => ({ kind, seg: GST[c] }));
  // 고른 직무가 없으면 두 그래프 모두 그리지 않음(산점도 배경 점도 남기지 않음) — 안내 한 줄만
  $("#g-empty").hidden = series.length > 0;
  $("#g-charts").hidden = !series.length;
  $("#g-radar").innerHTML = series.length ? P4Graph.radarSVG(GST, series) : "";
  $("#g-map").innerHTML = series.length ? P4Graph.mapSVG(d, GST, series) : "";
  P4Graph.bindTip($("#g-radar"));
  P4Graph.bindTip($("#g-map"));
}

/** 구직자 표시: '구직자 경력'·'구직자 희망' 태그 (색 다름) */
const KCLS = { 경력: "k-career", 희망: "k-hope" };
const kindTags = kinds => (kinds || []).map(k => `<span class="tag ${KCLS[k] || "soft"}">구직자 ${esc(k)}</span>`).join(" ");
// 막대 색: 희망 = 빨강, 경력 = 파랑 (둘 다면 섞지 않고 희망 색)
const kindCls = kinds => !kinds?.length ? "" : kinds.includes("희망") ? " mine k-hope" : " mine k-career";

// ── 분포 ─────────────────────────────
const TOP_SMALL = 20;
function distCard(d) {
  const mine = {};
  (A.S.seeker?.confirmed || []).forEach(c => { mine[c.code] = c.kinds; });
  const bySmall = {};
  d.segs.forEach(s => { (bySmall[s.small] = bySmall[s.small] || []).push(s); });
  const shown = d.smalls.slice(0, TOP_SMALL);
  const rest = d.smalls.slice(TOP_SMALL);
  const max = Math.max(...d.segs.map(s => s.share), 1e-9);
  const smax = Math.max(...d.smalls.map(s => s.share), 1e-9);
  const pick = A.S.pick?.code;
  const body = shown.map((sm, i) => {
    const kinds = [...new Set((bySmall[sm.code] || []).flatMap(s => mine[s.code] || []))];
    const rows = (bySmall[sm.code] || []).map(s => `
      <button type="button" class="row drow${kindCls(mine[s.code])}${pick === s.code ? " picked" : ""}" data-code="${esc(s.code)}" title="누르면 〈⑤ 공고 TOP10〉의 대상으로 고릅니다">
        <span class="name">${esc(s.name)} ${kindTags(mine[s.code])}</span>
        <span class="track"><span class="fill" style="width:${s.share / max * 100}%"></span></span>
        <span class="pct num">${A.shareTxt(s)}</span><span class="cnt num">${s.posts}</span>
      </button>`).join("");
    return `<details class="occ2 sm${kinds.length ? " has-mine" : ""}"${i < 3 || kinds.length ? " open" : ""}>
      <summary class="smrow">
        <span class="lab"><span class="vbar" title="직무수요(몫) ${A.shareTxt(sm)} (가장 큰 소분류 대비 높이)"><span style="height:${sm.share / smax * 100}%"></span></span><b>${esc(sm.name)}</b> <small class="path">${esc(sm.path.split(" > ").slice(0, 2).join(" › "))}</small> ${kindTags(kinds)}</span>
        <span></span>
        <span class="pct num">${A.shareTxt(sm)}</span><span class="cnt num">${sm.posts}</span>
      </summary>
      <div class="body">${rows}</div></details>`;
  }).join("");
  return `<div class="card wide"><h2>NCS 소분류 → 세분류 분포 <small>상위 ${shown.length}개 소분류 (전체 ${d.smalls.length}개)</small>
      <span class="dist-tools"><button type="button" data-open="1">전체 펼침</button><button type="button" data-open="mine">구직자 관련</button><button type="button" data-open="0">전체 닫음</button></span></h2>
    <p class="note">직무수요(몫)가 큰 <b>상위 ${TOP_SMALL}개 소분류만</b> 보입니다${rest.length ? ` — 나머지 ${rest.length}개 소분류는 생략` : ""}.<br>
      직무수요(몫): 공고 하나는 여러 세분류들의 몫(합계 1)으로 이루어져 있습니다. 이러한 세분류 몫을 전체 공고에 걸쳐 더한 것을 정규화(0~1)한 값이 직무수요(몫)입니다.<br>
      소분류 이름 왼쪽 세로 막대 = 가장 큰 소분류 대비 해당 소분류 직무수요(몫)의 상대적 크기.<br>
      막대 색: <span class="tag k-career">구직자 경력</span> 파랑 · <span class="tag k-hope">구직자 희망</span> 빨강(둘 다면 희망 색). 세분류를 누르면 〈⑤ 공고 TOP10〉에서 그 직무의 조회수 TOP10 공고를 봅니다.</p>
    <div class="thead"><span>소분류 / 세분류</span><span></span><span>직무수요(몫)</span><span>공고 수</span></div>${body}</div>`;
}
function summaryCard(d) {
  const st = d.stats || {};
  const range = d.range ? `직무 탐색 범위 NCS 중분류 ${d.range.length}개 → 공고마다 최종 탐색 범위 3개로 좁힘(${st.거르기공고 ?? "-"}건). 중분류별로 최종 탐색 범위에 든 공고 수: `
      + d.range.slice().sort((a, b) => b.kept_posts - a.kept_posts).map(m => `${esc(m.code)} ${esc(m.name)} ${m.kept_posts}`).join(" · ")
    : "직종 KECO 정보가 없어 NCS 전체 범위에서 공고마다 상위 3개 중분류로 거름";
  return `<div class="card wide"><h2>분석 요약 <small>${esc(d.label)} · ${esc(d.stamp)}</small></h2>
    <div class="summary" style="margin-top:10px">
      <div class="tile"><div class="k">분석 공고</div><div class="v num">${d.n_posts}건</div><div class="s">NCS 머리말 공고 ${st.머리말공고 ?? 0}건 포함</div></div>
      <div class="tile"><div class="k">세분류가 나온 공고</div><div class="v num">${d.n_classified}건</div><div class="s">안 나옴 ${d.n_posts - d.n_classified}건 (점수 0.40 미만)</div></div>
      <div class="tile"><div class="k">나온 세분류</div><div class="v num">${d.n_segs}개</div><div class="s">소분류 ${d.smalls.length}개</div></div>
      <div class="tile"><div class="k">걸린 시간</div><div class="v num">${Math.round(d.seconds)}초</div><div class="s">직무조각 ${st.조각 ?? "-"}개</div></div>
    </div>
    <p class="note">${range}</p></div>`;
}
function render() {
  if (!CUR) { $("#p4-result").innerHTML = ""; return; }
  A.shareFix(CUR);   // 몫 표시값: 세분류 합 = 소분류
  // 구성: 요약 → 구직자 직무(경력 | 희망) → 시장 그래프 → 위치 기준표 → 참고: NCS 소분류 → 세분류 분포(항상 펼침)
  $("#p4-result").innerHTML = summaryCard(CUR) + seekerCard(CUR) + graphCard(CUR) + levelTable()
    + `<section class="ref-dist"><div class="ref-h">참고: NCS 소분류 → 세분류 분포 <small>(상위 20개 소분류. 펼치면 세분류 표시)</small></div>${distCard(CUR)}</section>`;
  drawGraphs();
}

function pickSeg(code) {
  const s = CUR?.segs.find(x => x.code === code);
  if (!s) return;
  A.S.pick = { code: s.code, name: s.name, small_name: s.small_name };
  A.renderCtx();
  render();
  setStatus(`〈⑤ 공고 TOP10〉 대상: ${s.name} — 위 탭 〈⑤ 공고 TOP10〉에서 조회수 TOP10 공고를 봅니다.`);
}

function init() {
  $("#p4-run").addEventListener("click", () => ensure(true));
  $("#p4-result").addEventListener("click", e => {
    if (e.target.closest("#g-apply")) return drawGraphs();
    const t = e.target.closest("[data-open]");
    if (t) {
      const v = t.dataset.open;   // "1" 전체 펼침 · "mine" 구직자 태그가 있는 소분류만 · "0" 전체 닫음
      $("#p4-result").querySelectorAll("details.sm").forEach(d => { d.open = v === "1" || (v === "mine" && d.classList.contains("has-mine")); });
      return;
    }
    const b = e.target.closest("[data-code]");
    if (!b) return;
    pickSeg(b.dataset.code);
    if (b.classList.contains("pick-seg")) A.go(5);
  });
  document.addEventListener("tab:show", e => { if (e.detail.no === 4 && !e.detail.locked) ensure(); });
  document.addEventListener("market:done", () => { CUR = A.S.dist = null; A.S.pick = null; if (A.S.current === 4) ensure(); });
  if (A.S.current === 4 && !A.lockReason(4)) ensure();
}
init();
})();
