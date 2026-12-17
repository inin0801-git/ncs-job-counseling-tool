/* ② 목표 구직시장 설정 — 필터 폼, 건수 미리보기, 목록·상세 수집 작업과 진행률.
 * 필수: 지역 = 시군구 여러 개(세종은 시도 전체, 최대 10), 직종 = KECO 2025 소분류 여러 개(중분류→소분류, 서버가 고용24 직종 코드 목록으로 바꿔 검색).
 * 선택: 임금·경력·고용형태·학력.
 * 수집은 서버 백그라운드 작업(/api/market/start) — 화면은 1초마다 /api/job 으로 진행률을 묻는다.
 */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const A = window.APP;

async function api(url, body) {
  const r = await fetch(url, body === undefined ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch { /* 본문 없음 */ }
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

let REG = null, PICK = null;   // PICK: KECO 2025 중분류→소분류 선택 부품 (keco-picker.js)
let previewed = null;   // 미리보기한 조건(JSON 문자열) — 조건이 바뀌면 다시 미리보기

function setStatus(t, kind = "") {
  const el = $("#p2-status");
  el.textContent = t;
  el.className = `status${kind ? " " + kind : ""}`;
}

// ── 지역: 시도 → 시군구 여러 개 선택 (고용24 region 에 쉼표로 이어 넣으면 건수가 더해짐) ──
const RSEL = new Set();          // 고른 시군구 코드(세종은 시도 코드) — 고른 차례
const RMAX = 10;
let RNAME = {};                  // 코드 → "서울 강남구"
const sidoOf = code => REG.sido.find(x => x.code === code || x.sigungu.some(g => g.code === code));
function fillSido() {
  $("#p2-sido").innerHTML = REG.sido.map(s => {
    const n = (s.sigungu.length ? s.sigungu : [s]).filter(g => RSEL.has(g.code)).length;
    return `<option value="${s.code}">${esc(s.name)}${n ? ` (${n}개 선택)` : ""}</option>`;
  }).join("");
}
function fillSgg() {
  const cur = $("#p2-sido").value;
  fillSido();
  $("#p2-sido").value = cur;
  const s = REG.sido.find(x => x.code === cur);
  const items = s.sigungu.length ? s.sigungu.map(g => [g.code, g.name.replace(new RegExp(`^${s.name}\\s*`), "")])
    : [[s.code, `${s.name} 전체`]];
  const allOn = items.every(([c]) => RSEL.has(c));
  $("#p2-sgg").innerHTML = (items.length > 1 ? `<label class="kp-all"><input type="checkbox" data-all="1"${allOn ? " checked" : ""}> 이 시도 시군구 모두 (${items.length}개)</label>` : "")
    + items.map(([c, n]) => `<label class="kp-sub"><input type="checkbox" value="${c}"${RSEL.has(c) ? " checked" : ""}><span>${esc(n)}</span></label>`).join("");
  renderRChips();
}
function renderRChips() {
  const sel = [...RSEL];
  $("#p2-rchips").innerHTML = sel.length
    ? `<span class="kp-lab">선택 ${sel.length}개</span>` + sel.map(c => `<button type="button" data-code="${c}" title="빼기">${esc(RNAME[c] || c)}</button>`).join("")
      + `<button type="button" class="kp-clear" data-clear="1">모두 빼기</button>`
    : `<span class="kp-lab">아직 고르지 않았습니다 — 시도를 고른 뒤 시군구를 체크하세요.</span>`;
}
function setRegions(codes) {
  RSEL.clear();
  codes.filter(c => RNAME[c] && c !== "all").slice(0, RMAX).forEach(c => RSEL.add(c));
  const s = codes.length && sidoOf(codes[0]);
  if (s) $("#p2-sido").value = s.code;
  fillSgg();
}
function regionText() {
  const l = [...RSEL].map(c => RNAME[c] || c);
  return l.length <= 2 ? l.join(", ") : `${l[0]} 외 ${l.length - 1}곳`;
}
function filters() {
  const f = { region: [...RSEL].join(","), keco: PICK ? PICK.get() : [] };
  const pay = $("#p2-pay").value;
  if (pay) { f.payGbn = pay; if ($("#p2-minpay").value) f.minPay = $("#p2-minpay").value; }
  if ($("#p2-career").value) f.careerTypes = $("#p2-career").value;
  if ($("#p2-emp").value) f.employGbn = $("#p2-emp").value;
  if ($("#p2-edu").value) f.academicGbn = $("#p2-edu").value;
  return f;
}
const selText = id => $(id).selectedOptions[0]?.text || "";
/** 고른 소분류 요약 — 2개까지는 이름, 넘으면 "첫째 외 n개" */
function kecoText() {
  const l = PICK ? PICK.labels() : [];
  return l.length <= 2 ? l.join(", ") : `${l[0]} 외 ${l.length - 1}개`;
}
function summary(f) {
  const parts = [regionText(), kecoText()];
  if (f.payGbn) parts.push(`${f.payGbn === "Y" ? "연봉" : "월급"}${f.minPay ? ` ${Number(f.minPay).toLocaleString()}만원↑` : ""}`);
  if (f.careerTypes) parts.push(selText("#p2-career"));
  if (f.employGbn) parts.push(selText("#p2-emp"));
  if (f.academicGbn) parts.push(selText("#p2-edu"));
  return parts.join(" · ");
}
function missing(f) {
  if (!f.region) return "지역(시군구)을 하나 이상 고르세요.";
  if (!f.keco.length) return "직종(KECO 소분류)을 하나 이상 고르세요.";
  return "";
}

function onChange() {
  $("#p2-minpay").disabled = !$("#p2-pay").value;
  const key = JSON.stringify(filters());
  if (previewed !== key) {
    $("#p2-start").disabled = true;
    if (previewed) setStatus("조건이 바뀌었습니다. 건수를 다시 미리보세요.");
  }
}

// ── 미리보기 ─────────────────────────────
async function doPreview() {
  const f = filters();
  const why = missing(f);
  if (why) return setStatus(why, "warn");
  $("#p2-preview").disabled = true;
  setStatus("고용24 검색건수 확인 중…");
  try {
    const d = await api("/api/market/preview", { filters: f });
    previewed = JSON.stringify(f);
    const over = d.total > d.cap;
    const est = Math.round(Math.min(d.total, d.cap) * 0.25 + Math.ceil(Math.min(d.total, d.cap) / 50) * 0.8);
    $("#p2-result").innerHTML = `<div class="card">
      <h2>검색 결과 <small>${esc(summary(f))} · 고용24 직종 코드 ${d.n_occ}개로 검색</small></h2>
      <div class="summary" style="margin-top:10px">
        <div class="tile"><div class="k">고용24 자체공고</div><div class="v num">${d.total.toLocaleString()}건</div></div>
        <div class="tile"><div class="k">수집할 공고</div><div class="v num">${Math.min(d.total, d.cap).toLocaleString()}건</div><div class="s">${over ? `상한 ${d.cap}건 — 최근 등록순` : "전부"}</div></div>
        <div class="tile"><div class="k">예상 수집 시간</div><div class="v num">약 ${est < 60 ? `${Math.max(1, est)}초` : `${Math.round(est / 60)}분`}</div><div class="s">상세 1건 약 0.25초</div></div>
      </div>
      ${over ? `<div class="notice warn">검색 결과가 상한(${d.cap}건)보다 많습니다. 최근 등록된 ${d.cap}건만 수집하므로 시장 전체를 대표하지 못할 수 있습니다. 2차 직종이나 선택 조건으로 더 좁히기를 권장합니다.</div>` : ""}
      ${d.total === 0 ? `<div class="notice warn">조건에 맞는 공고가 없습니다. 조건을 넓혀 주세요.</div>` : ""}
      ${d.sample.length ? `<p class="note">예시: ${d.sample.slice(0, 3).map(s => esc(`${s.LIST_JOB_TITLE} (${s.LIST_COMP_NM})`)).join(" · ")}</p>` : ""}
    </div>`;
    $("#p2-start").disabled = d.total === 0;
    setStatus(d.total ? "확인 완료 — [시장 수집 시작]을 누르세요." : "공고 없음", d.total ? "" : "warn");
  } catch (e) {
    setStatus(`미리보기 실패 — ${e.message}`, "err");
  } finally {
    $("#p2-preview").disabled = false;
  }
}

// ── 수집 ─────────────────────────────
let poll = null;
async function doStart() {
  const f = filters();
  const label = summary(f);
  try {
    const d = await api("/api/market/start", { filters: f, label });
    A.S.market = { summary: label, jobId: d.job.id, state: "running", filters: f, keco: [...f.keco],
                   kecoLabels: PICK.labels(), range: PICK.range(), progress: "수집 시작" };
    document.dispatchEvent(new CustomEvent("market:start", { detail: { keco: [...f.keco] } }));
    A.renderCtx();
    lockForm(true);
    watch(d.job.id);
  } catch (e) {
    setStatus(`수집 시작 실패 — ${e.message}`, "err");
  }
}
function lockForm(on) {
  $("#p2-form").querySelectorAll("select, input, #p2-preview, #p2-start").forEach(el => { if (!el.closest("#p2-keco")) el.disabled = on; });
  $("#p2-rchips").querySelectorAll("button").forEach(el => { el.disabled = on; });
  PICK?.disable(on);
  $("#p2-cancel").hidden = !on;
  if (!on) { onChange(); $("#p2-minpay").disabled = !$("#p2-pay").value; }
}
function watch(id) {
  clearInterval(poll);
  $("#p2-progress").hidden = false;
  const tick = async () => {
    let j;
    try { j = await api(`/api/job?id=${id}`); } catch (e) { return; }
    const pct = j.total ? Math.round(j.done / j.total * 100) : 0;
    const stagePct = j.stage === "목록 수집" ? pct * 0.1 : j.stage === "상세 수집" ? 10 + pct * 0.9 : 100;
    $("#p2-pfill").style.width = `${Math.min(100, stagePct)}%`;
    $("#p2-ptext").textContent = `${j.stage} · ${j.message} · ${Math.floor(j.elapsed)}초`;
    A.S.market.progress = `${j.stage} ${j.total ? `${j.done}/${j.total}` : ""}`;
    if (j.state === "running" || j.state === "queued") { A.renderCtx(); return; }
    clearInterval(poll);
    lockForm(false);
    $("#p2-progress").hidden = true;
    if (j.state === "done" || j.state === "cancelled") {
      const r = (await api(`/api/job?id=${id}&result=1`)).result;
      A.S.market.state = "done";
      A.S.market.count = r.collected;
      A.S.market.result = r;
      document.dispatchEvent(new CustomEvent("market:done", { detail: { id } }));
      loadPrevList();
      setStatus(j.state === "cancelled" ? `멈춤 — 그때까지 ${r.collected}건으로 진행합니다.` : "수집 완료", j.state === "cancelled" ? "warn" : "");
      $("#p2-result").innerHTML = `<div class="card">
        <h2>수집 완료 <small>${esc(A.S.market.summary)} · ${esc(r.stamp)}</small></h2>
        <div class="summary" style="margin-top:10px">
          <div class="tile"><div class="k">검색건수</div><div class="v num">${r.total.toLocaleString()}건</div></div>
          <div class="tile"><div class="k">상세 수집</div><div class="v num">${r.collected}건</div><div class="s">정상 파싱 ${r.ok}건</div></div>
          <div class="tile"><div class="k">걸린 시간</div><div class="v num">${Math.round(r.seconds.목록 + r.seconds.상세)}초</div><div class="s">목록 ${r.seconds.목록}초 · 상세 ${r.seconds.상세}초</div></div>
          <div class="tile"><div class="k">고용24 요청</div><div class="v num">${r.requests}회</div><div class="s">간격 0.2초 · 순차</div></div>
        </div>
        <p class="note">다음: 〈③ 구직자 직무〉 분석 → 〈④ NCS 분포〉</p>
      </div>`;
    } else {
      A.S.market.state = "error";
      setStatus(`수집 실패 — ${j.error}`, "err");
    }
    A.renderCtx();
  };
  tick();
  poll = setInterval(tick, 1000);
}
// ── 이전 수집 결과 불러오기 (output/market/*.json) ─────────────────────────────
let PREV = [];
async function loadPrevList() {
  try { PREV = (await api("/api/markets")).items; } catch { PREV = []; }
  $("#p2-prev").innerHTML = PREV.length
    ? PREV.map(m => `<option value="${esc(m.id)}">${esc(m.stamp || "")} · ${esc(m.label || m.id)} · ${m.collected}건${m.has_dist ? " · 분포 있음" : ""}</option>`).join("")
    : `<option value="">— 없음 —</option>`;
  $("#p2-load").disabled = !PREV.length;
}
async function loadPrev() {
  const m = PREV.find(x => x.id === $("#p2-prev").value);
  if (!m) return;
  if (A.S.market?.state === "running") return setStatus("수집 중에는 불러올 수 없습니다.", "warn");
  let labels = m.keco;
  try {
    const doc = await KecoPicker.load();
    const by = Object.fromEntries(doc.groups.flatMap(g => g.subs.map(s => [s.code, s.label])));
    labels = m.keco.map(c => by[c] || c);
  } catch { /* 이름 없이 코드만 */ }
  A.S.market = { summary: m.label || m.id, jobId: m.id, state: "done", count: m.collected, filters: m.filters,
                 keco: [...m.keco], kecoLabels: labels, progress: "", loaded: true };
  if (m.keco.length) PICK?.set(m.keco);
  if (m.filters?.region) setRegions(String(m.filters.region).split(","));
  document.dispatchEvent(new CustomEvent("market:start", { detail: { keco: [...m.keco] } }));
  document.dispatchEvent(new CustomEvent("market:done", { detail: { id: m.id } }));
  A.renderCtx();
  setStatus(`불러옴 — ${m.label} (${m.collected}건, ${m.stamp})${m.keco.length ? "" : " · 직종 KECO 정보 없는 옛 결과라 〈④ NCS 분포〉는 NCS 전체 범위로 분석"}`);
}

async function doCancel() {
  if (!A.S.market?.jobId) return;
  try { await api(`/api/job/cancel?id=${A.S.market.jobId}`, {}); setStatus("멈추는 중…", "warn"); } catch (e) { setStatus(e.message, "err"); }
}

async function init() {
  try {
    REG = await api("/api/regions");
    PICK = await KecoPicker.mount($("#p2-keco"));
  } catch (e) {
    setStatus(`코드표를 읽지 못했습니다 — ${e.message}`, "err");
    return;
  }
  RNAME = {};
  REG.sido.forEach(s => { RNAME[s.code] = `${s.name} 전체`; s.sigungu.forEach(g => { RNAME[g.code] = g.name; }); });
  fillSido();
  $("#p2-sido").value = "11000";
  fillSgg();
  $("#p2-sido").addEventListener("change", e => { e.stopPropagation(); fillSgg(); });
  $("#p2-sgg").addEventListener("change", e => {
    const t = e.target;
    const s = REG.sido.find(x => x.code === $("#p2-sido").value);
    const codes = t.dataset.all ? (s.sigungu.length ? s.sigungu.map(g => g.code) : [s.code]) : [t.value];
    for (const c of codes) {
      if (t.checked) {
        if (RSEL.size >= RMAX && !RSEL.has(c)) { setStatus(`지역은 ${RMAX}개까지 고를 수 있습니다.`, "warn"); break; }
        RSEL.add(c);
      } else RSEL.delete(c);
    }
    fillSgg();          // 체크 상태·시도 옆 개수 다시 그림 (이벤트는 폼으로 올라가 onChange)
  });
  $("#p2-rchips").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.clear) RSEL.clear(); else RSEL.delete(b.dataset.code);
    fillSgg();
    onChange();
  });
  $("#p2-form").addEventListener("change", onChange);
  $("#p2-form").addEventListener("input", onChange);
  $("#p2-form").addEventListener("submit", e => e.preventDefault());
  $("#p2-preview").addEventListener("click", doPreview);
  $("#p2-start").addEventListener("click", doStart);
  $("#p2-cancel").addEventListener("click", doCancel);
  $("#p2-load").addEventListener("click", loadPrev);
  loadPrevList();
  // 새로 고침·'뒤로'로 다시 열렸으면(app.js 가 sessionStorage 에서 되살림) 폼에도 되살린다
  if (A.S.market) {
    const m = A.S.market;
    if (m.keco?.length) PICK.set(m.keco);
    if (m.filters?.region) setRegions(String(m.filters.region).split(","));
    if (m.state === "running") {
      api(`/api/job?id=${m.jobId}`).then(() => { lockForm(true); watch(m.jobId); }).catch(() => {
        m.state = "error";
        A.renderCtx();
        setStatus("서버가 다시 시작되어 진행 중이던 수집을 이어 받지 못했습니다. 이전 수집 결과를 불러오거나 다시 수집하세요.", "err");
      });
    } else {
      setStatus(`이전 상담 상태를 되살렸습니다 — ${m.summary}`);
    }
  }
  // ①에서 조회한 지역을 기본값으로 (상담 흐름 이어 주기)
  document.addEventListener("p1:region", e => {
    if (A.S.market?.state === "running") return;
    const code = e.detail.code;
    const s = sidoOf(code);
    if (!s) return;
    $("#p2-sido").value = s.code;
    // 아직 고른 지역이 없으면 ①의 시군구를 넣어 둠(시도 전체를 조회했으면 시도만 펼침; 세종은 시도 코드)
    if (!RSEL.size && (code !== s.code || !s.sigungu.length)) RSEL.add(code);
    fillSgg();
    onChange();
  });
}
init();
})();
