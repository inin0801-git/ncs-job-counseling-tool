/* 직무(NCS) 기반 직업상담 tool — 화면 골격
 * 단계 탭 5개, 잠금 규칙, 상단 상태줄, 엔진 준비 상태. 각 단계 화면은 단계별 js 파일이 채운다.
 * 주소 끝 ?unlock=1 이면 잠금 없이 모든 탭을 연다(점검용).
 */
"use strict";

const STEPS = [
  { no: 1, label: "지역 구인특성" },
  { no: 2, label: "목표시장 설정" },
  { no: 3, label: "구직자 직무" },
  { no: 4, label: "NCS 분포" },
  { no: 5, label: "공고 TOP10" },
];

// 상담 진행 상태 — 각 단계가 채운다
const S = {
  market: null,    // ② 목표시장: {summary, jobId, state: "running"|"done"|"error", count, filters, keco: [KECO 중분류], progress}
  seeker: null,    // ③ 구직자 직무분석: {results, scope, occ, confirmed: [{code, name, kind, in_scope, ...}], stale}
  pick: null,      // ④에서 고른 NCS 세분류 {code, name}
  current: 1,
};
const DEV_UNLOCK = new URLSearchParams(location.search).get("unlock") === "1";

/** 단계가 잠겼으면 이유(문자열), 열렸으면 null */
function lockReason(no) {
  if (DEV_UNLOCK) return null;
  if (no === 3 && !S.market) return "〈② 목표시장 설정〉에서 목표 구직시장(시군구·직종)을 정하고 수집을 시작해야 직무분석을 할 수 있습니다.";
  if (no === 3 && S.market && S.market.state === "error") return "〈② 목표시장 설정〉의 목표시장 수집이 실패했습니다. 조건을 확인하고 다시 수집하세요.";
  if (no === 4 && !(S.market && S.market.state === "done")) return "〈② 목표시장 설정〉의 목표시장 공고 수집이 끝나면 분포를 볼 수 있습니다.";
  // ⑤는 ④에서 세분류를 고르지 않아도 열림 — ⑤ 고르기 상자에서 바로 고름(처음엔 구직자 직무 또는 시장 1위)
  if (no === 5 && !(S.market && S.market.state === "done")) return "〈② 목표시장 설정〉의 목표시장 공고 수집이 끝나면 공고 TOP10을 볼 수 있습니다.";
  return null;
}

const $ = (sel) => document.querySelector(sel);

function renderSteps() {
  const nav = $("#steps");
  nav.innerHTML = "";
  for (const st of STEPS) {
    const why = lockReason(st.no);
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(S.current === st.no));
    b.setAttribute("aria-controls", `pane-${st.no}`);
    b.className = why ? "locked" : "";
    b.title = why || st.label;
    b.innerHTML = `<span class="no">${st.no}</span><span class="lab">${st.label}</span>${why ? '<span class="lock" aria-label="잠김">🔒</span>' : ""}`;
    b.addEventListener("click", () => go(st.no));
    nav.appendChild(b);
  }
}

/** 탭 이동. 사용자가 옮길 때는 방문 기록에 남겨(pushState) 브라우저 '뒤로'가 앞 탭으로 가게 한다.
 *  opts.pop = '뒤로/앞으로'로 온 경우(기록 건드리지 않음), opts.replace = 첫 화면(기록 덮어쓰기). */
function go(no, opts = {}) {
  const prev = S.current;
  S.current = no;
  const url = `${location.search}#t${no}`;
  if (opts.replace) history.replaceState({ t: no }, "", url);
  else if (!opts.pop && prev !== no) history.pushState({ t: no }, "", url);
  save();
  for (const st of STEPS) {
    const pane = $(`#pane-${st.no}`);
    pane.hidden = st.no !== no;
  }
  const why = lockReason(no);
  const pane = $(`#pane-${no}`);
  let box = pane.querySelector(".lockbox.reason");
  if (why) {
    if (!box) {
      box = document.createElement("div");
      box.className = "lockbox reason";
      pane.insertBefore(box, pane.children[1]);
    }
    box.innerHTML = `🔒 <b>아직 열 수 없습니다.</b><br>${why}`;
    // 잠금으로 숨긴 요소만 표시(data-locked)해 두고, 풀 때 그것만 다시 보인다 (진행 막대처럼 원래 숨은 요소는 그대로)
    [...pane.children].forEach((el) => {
      if (!el.classList.contains("pane-head") && el !== box && !el.hidden) { el.hidden = true; el.dataset.locked = "1"; }
    });
  } else {
    if (box) box.remove();
    pane.querySelectorAll(":scope > [data-locked]").forEach((el) => { el.hidden = false; delete el.dataset.locked; });
  }
  renderSteps();
  document.dispatchEvent(new CustomEvent("tab:show", { detail: { no, locked: !!why } }));
}

function renderCtx() {
  $("#ctx-market").textContent = S.market ? S.market.summary : "미설정";
  $("#ctx-collect").textContent = !S.market ? "-"
    : S.market.state === "done" ? `완료 ${S.market.count ?? ""}건`
    : S.market.state === "error" ? "실패" : (S.market.progress || "수집 중…");
  $("#ctx-seeker").textContent = !S.seeker ? "-"
    : S.seeker.stale ? "다시 분석 필요" : `확정 ${S.seeker.confirmed.length}개`;
  renderSteps();
  save();
}

// ── 상담 상태 보관 (브라우저 탭 sessionStorage — 탭을 닫으면 지워짐) ──────────────
// 새로 고침·'뒤로'로 페이지를 떠났다 와도 목표시장·직무분석·고른 세분류·입력 중인 글을 되살린다.
// 분포 결과(S.dist)는 크므로 넣지 않고 서버 파일(output/market/<id>_ncs.json)에서 다시 읽는다.
const SS_KEY = "work24tool:state:v1";
function save() {
  try {
    sessionStorage.setItem(SS_KEY, JSON.stringify({
      market: S.market, seeker: S.seeker, pick: S.pick, current: S.current, graph: S.graph || null,
      alias: $("#seeker-name")?.value || "", draft: S.draft || null,
    }));
  } catch { /* 저장 못 해도 화면은 그대로 동작 */ }
}
function restore() {
  try {
    const d = JSON.parse(sessionStorage.getItem(SS_KEY) || "null");
    if (!d) return false;
    S.market = d.market || null;
    S.seeker = d.seeker || null;
    S.pick = d.pick || null;
    S.draft = d.draft || null;
    S.graph = d.graph || null;
    S.current = d.current || 1;
    if (d.alias && $("#seeker-name")) $("#seeker-name").value = d.alias;
    return true;
  } catch { return false; }
}

async function checkEngine() {
  const el = $("#engine");
  try {
    const r = await fetch("/api/health", { cache: "no-store" });
    const h = await r.json();
    const missP = Object.entries(h.packages).filter(([, v]) => !v).map(([k]) => k);
    const missF = Object.entries({ 모델: h.files.model, 색인: h.files.index }).filter(([, v]) => !v).map(([k]) => k);
    if (h.engine_ready) {
      el.innerHTML = '<span class="dot ok"></span>NCS 엔진 준비됨';
    } else {
      el.innerHTML = '<span class="dot bad"></span>NCS 엔진 준비 안 됨';
      el.title = [missP.length ? `패키지 없음: ${missP.join(", ")} (setup.bat 실행)` : "",
                  missF.length ? `파일 없음: ${missF.join(", ")}` : ""].filter(Boolean).join(" / ");
    }
  } catch (e) {
    el.innerHTML = '<span class="dot bad"></span>서버 연결 안 됨';
    el.title = "run.bat 으로 연 화면인지 확인하세요.";
  }
}

/** 직무수요(몫) 표시값(소수 1자리 %) — 소분류 아래 세분류 표시값의 합이 소분류 표시값과 꼭 맞도록
 *  세분류는 '최대 나머지' 방식으로 0.1%p 단위 배분(각자 반올림하면 13.8% ≠ 7.3% + 6.6% 같은 어긋남이 생김).
 *  결과는 d.smalls[].shareTxt, d.segs[].shareTxt 에 붙임(한 번만). 모든 화면이 이 값을 씀. */
function shareFix(d) {
  if (!d || d._shareFixed) return d;
  const bySmall = {};
  d.segs.forEach(s => { (bySmall[s.small] = bySmall[s.small] || []).push(s); });
  const txt = u => `${(u / 10).toFixed(1)}%`;
  d.smalls.forEach(sm => {
    const target = Math.round(sm.share * 1000);   // 0.1%p 단위
    sm.shareTxt = txt(target);
    const kids = bySmall[sm.code] || [];
    const raw = kids.map(s => s.share * 1000);
    const u = raw.map(Math.floor);
    let need = target - u.reduce((a, b) => a + b, 0);
    const order = raw.map((v, i) => [v - Math.floor(v), i]);
    if (need > 0) order.sort((a, b) => b[0] - a[0]);
    else order.sort((a, b) => a[0] - b[0]);
    for (let k = 0; need !== 0 && k < order.length * 2; k++) {
      const i = order[k % order.length][1];
      if (need > 0) { u[i]++; need--; } else if (u[i] > 0) { u[i]--; need++; }
    }
    kids.forEach((s, i) => { s.shareTxt = txt(u[i]); });
  });
  d.segs.forEach(s => { if (!s.shareTxt) s.shareTxt = txt(Math.round(s.share * 1000)); });
  d._shareFixed = true;
  return d;
}
/** 직무수요(몫) 글: shareFix 값이 있으면 그것, 없으면 반올림 */
const shareTxt = o => o?.shareTxt ?? `${((o?.share || 0) * 100).toFixed(1)}%`;

// 다른 화면 스크립트(market.js 등)가 쓰는 공용 상태·함수
window.APP = { S, renderCtx, go, lockReason, save, shareFix, shareTxt };

if (location.protocol === "file:") {
  document.querySelector("main").insertAdjacentHTML("afterbegin",
    '<div class="notice err">파일을 직접 열면 동작하지 않습니다. run.bat 으로 실행하세요.</div>');
}
restore();
$("#seeker-name")?.addEventListener("input", save);
// 브라우저 '뒤로'·'앞으로' → 그 탭으로 (페이지를 떠나지 않음)
window.addEventListener("popstate", (e) => {
  const no = e.state?.t || Number((location.hash.match(/^#t([1-5])$/) || [])[1] || 1);
  go(no, { pop: true });
});
const startTab = Number((location.hash.match(/^#t([1-5])$/) || [])[1] || S.current || 1);
go(startTab, { replace: true });
renderCtx();
checkEngine();
