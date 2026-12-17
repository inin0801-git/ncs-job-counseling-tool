/* ① 지역별 실시간 구인특성 — 시도 → 시군구를 고르면 고용24 특성항목별 구인공고 건수를 /api/panel 로 조회해 보여 준다.
 * 1단계(직종 외 특성 + 1차 직종)를 먼저 보이고, 2단계(2차 직종 비율)를 이어서 채운다.
 */
(() => {
"use strict";

const SECTIONS = [
  { key: "occ1", title: "1차 직종", groups: [["직종(1차)", null]], note: "정보제공처 전체 기준", wide: true },
  { key: "occ2", title: "2차 직종", sub: "2단계 · 고용24 자체공고 기준 비율", type: "occ2", wide: true,
    note: "소제목의 건수(1차 직종의 고용24 공고) 대비 비율 · 복수 직종 공고로 합계 100% 초과 가능" },
  { key: "career", title: "경력", groups: [["경력", null], ["경력구간", "경력구간 (경력 공고 중 최소경력 기준)"]],
    note: "신입·경력 동시 허용 공고는 중복 집계 · 경력구간은 구간 간 배타적" },
  { key: "edu", title: "학력", groups: [["학력", null]], note: "학력무관 공고는 포함되지 않음" },
  { key: "lang", title: "외국어", groups: [["외국어", null]], note: "" },
  { key: "emp", title: "고용형태", groups: [["고용형태", null]], note: "시간(선택)제 포함" },
  { key: "wage", title: "희망임금 (월급 · 연봉)", groups: [["희망임금(월급)", "월급 (만원)"], ["희망임금(연봉)", "연봉 (만원)"]],
    note: "제시 하한액 기준 · 구간 간 배타적 · 금액 미기재 공고 제외 · 시급·일급 제외" },
  { key: "company", title: "기업형태", groups: [["기업형태", null]], note: "" },
  { key: "work", title: "근무특성", groups: [["근무특성", null]], note: "" },
  { key: "welfare", title: "복리후생", groups: [["복리후생", null]], note: "항목별 중복 집계" },
  { key: "source", title: "정보제공처 (상위 5)", groups: [["정보제공처", null]], note: "정보제공처 간 배타적" },
];
const TOTAL_NOTE = "기본 필터: 상용직, 정보제공처 전체";
const STAGE_EST = { 1: 6, 2: 13 };
const SMALL_DEN = 30;
const CACHE_MIN = 60;

const GUIDE_QUERY = [
  "같은 지역을 60분 안에 다시 조회하면 고용24에 새로 요청하지 않고 저장된 조회 결과(캐시)를 그대로 표시합니다 (조회시각 옆 '저장된 결과 재사용' 표시).",
  "[조회]를 누르면 1단계(특성·1차 직종) → 2단계(2차 직종) 순서로 차례로 수집하며, 2단계 완료까지 최대 30초 정도 걸릴 수 있습니다.",
  "실시간 구인공고를 집계하므로 공고의 신규 등록·마감·삭제에 따라 조회 시점마다, 수집 도중에도(예: 1단계와 2단계 사이) 집계치가 달라질 수 있습니다.",
  "고용24 수집 정책(이용약관의 과도한 트래픽·자동화 수집 제한)에 유의하여 필요한 경우에만 조회해 주시기 바랍니다.",
];
const GUIDE_STATS = [
  "값은 고용24 채용정보 상세검색의 '검색건수' (기본 필터로 '채용구분: 상용직' 적용)",
  "전체 값과 특성별 하위 분류들의 합은 일치하지 않을 수 있음. 특성별 하위 분류는 모든 공고를 포괄하지 않고 중복도 허용됨 (경력구간·임금구간·정보제공처만 구간 간 배타적)",
  "2차 직종은 고용24 자체공고 기준 비율을 적용함. 외부 정보제공처 공고는 2차 직종이 1차 단위로만 집계되어 2차 직종 집계에서 제외함",
  "희망임금은 월급·연봉만 집계, 시급·일급 제외 (시급은 대부분 최저임금 동일액이며, 일급을 명시한 공고는 소수에 불과함)",
  "지역·직종 분류는 고용24 기준임(직종 2026년 10월, 시군구 2026년 11월). 고용24 분류가 변경되면 조회 오류가 발생하거나 일부 항목이 '-'로 표시될 수 있음",
  "시군구 단위는 공고 수가 적어 비율이 크게 흔들릴 수 있음",
];

const ICON_PATHS = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  briefcase: '<rect width="20" height="14" x="2" y="7" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  trend: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  cap: '<path d="M22 10v6"/><path d="M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  contract: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  building: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  laptop: '<rect width="18" height="12" x="3" y="4" rx="2"/><line x1="2" x2="22" y1="20" y2="20"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  dot: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
};
const ICON_RULES = [
  ["전체", "users", "c-teal"], ["2차 직종", "layers", "c-blue"], ["직종", "briefcase", "c-blue"],
  ["경력", "trend", "c-violet"], ["학력", "cap", "c-blue"], ["고용형태", "contract", "c-teal"],
  ["임금", "wallet", "c-amber"], ["기업", "building", "c-slate"], ["근무", "laptop", "c-teal"],
  ["복리", "gift", "c-rose"], ["외국어", "globe", "c-violet"], ["제공처", "database", "c-slate"],
];
const icon = (key, color, small = false) =>
  `<span class="ico ${color}${small ? " sm" : ""}" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_PATHS[key]}</svg></span>`;
function iconFor(title, small = false) {
  const rule = ICON_RULES.find(([word]) => title.includes(word));
  return rule ? icon(rule[1], rule[2], small) : icon("dot", "c-slate", small);
}

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtVal = (v, unit) => unit === "%" ? `${Number(v).toFixed(1)}%` : `${Number(v).toLocaleString("ko-KR")}건`;
const isFail = it => it.raw === null;
const isBlank = it => it.raw !== null && it.value === null;

async function getJSON(url, opts = {}) {
  const r = await fetch(url, { cache: "no-store", ...opts });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { msg = (await r.json()).error || msg; } catch { /* 본문 없음 */ }
    throw new Error(msg);
  }
  return r.json();
}
const liveStage = (code, stage) =>
  getJSON(`/api/panel?region=${encodeURIComponent(code)}&stage=${stage}`, { method: "POST" });

// ── 화면 그리기 (panel 그대로) ─────────────────────────────
function rowHTML(it, max, total, soft = false) {
  let val, cls = "";
  if (isFail(it)) { val = "-"; cls = " fail"; }
  else if (isBlank(it)) { val = "-"; cls = " dash"; }
  else val = fmtVal(it.value, it.unit);
  const ok = !isFail(it) && !isBlank(it);
  const width = ok && max > 0 && it.value > 0 ? Math.max(1.5, (it.value / max) * 100) : 0;
  const pct = ok && it.unit === "건" && total ? `${(it.value / total * 100).toFixed(1)}%` : "";
  return `<div class="row">
    <span class="name">${esc(it.name)}</span>
    <span class="track">${width ? `<span class="fill${soft ? " soft" : ""}" style="width:${width}%"></span>` : ""}</span>
    <span class="val num${cls}"${cls === " fail" ? ' title="조회 실패"' : ""}>${val}</span>
    <span class="pct num">${pct}</span>
  </div>`;
}
const theadHTML = (third = "전체 대비") =>
  `<div class="thead"><span>항목</span><span></span><span>값</span><span>${third}</span></div>`;
function rowsHTML(items, total, soft = false) {
  const max = items.length && items.every(i => i.unit === "%") ? 100
    : Math.max(0, ...items.filter(i => !isFail(i) && !isBlank(i)).map(i => i.value));
  return items.map(i => rowHTML(i, max, total, soft)).join("");
}
function cardHTML(sec, byGroup, total) {
  const blocks = sec.groups.map(([g, subtitle]) => {
    const items = byGroup(g);
    if (!items.length) return "";
    return `${subtitle ? `<h4>${esc(subtitle)}</h4>` : ""}${rowsHTML(items, total)}`;
  }).join("");
  return `<section class="card${sec.wide ? " wide" : ""}" id="p1-sec-${sec.key}">
    <h2>${iconFor(sec.title)}${esc(sec.title)}</h2>
    ${sec.note ? `<p class="note">${esc(sec.note)}</p>` : ""}
    ${theadHTML()}${blocks || `<p class="loading">자료 없음</p>`}
  </section>`;
}
function occ2HTML(sec, all, state) {
  let body;
  if (state === "loading") body = `<p class="loading">2단계(2차 직종) 수집 중… 최대 30초 정도 걸릴 수 있습니다.</p>`;
  else if (state === "error") body = `<p class="loading">2차 직종을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.</p>`;
  else {
    const dens = all.filter(i => i.id.startsWith("OCCW_"));
    body = `<div class="occ2-tools">
        <button type="button" data-occ2="open">모두 펼치기</button>
        <button type="button" data-occ2="close">모두 접기</button>
      </div>` + dens.map(d => {
      const subs = all.filter(i => i.parent === d.id);
      const label = d.name.replace(/\s*\(고용24\)\s*$/, "");
      const n = isFail(d) ? null : Number(d.value ?? d.raw);
      const den = n === null ? "-" : `${n.toLocaleString("ko-KR")}건(고용24)`;
      const small = n !== null && n > 0 && n < SMALL_DEN;
      return `<details class="occ2">
        <summary><span class="lab">${esc(label)}${small ? `<span class="small-n" title="공고 수가 적어 1~2건 차이로 비율이 크게 달라질 수 있습니다">ⓘ 해석 주의</span>` : ""}</span><span class="den num">${den}</span></summary>
        <div class="body">${small ? `<p class="small-n-note">ⓘ 고용24 공고가 ${n}건뿐이라 1~2건 차이로 비율이 크게 달라질 수 있습니다. 비율 해석에 주의하세요.</p>` : ""}${theadHTML("")}${rowsHTML(subs, null, true)}</div>
      </details>`;
    }).join("");
  }
  return `<section class="card wide" id="p1-sec-${sec.key}">
    <h2>${iconFor(sec.title)}${esc(sec.title)} <small>${esc(sec.sub)}</small></h2>
    <p class="note">${esc(sec.note)} · 고용24 공고 ${SMALL_DEN}건 미만인 직종은 'ⓘ 해석 주의' 표시</p>${body}
  </section>`;
}
function render(view) {
  const { items, stage2 } = view;
  const shown = items.filter(i => i.show);
  const byGroup = g => shown.filter(i => i.group === g);
  const totalItem = shown.find(i => i.id === "ALL");
  const total = totalItem && !isFail(totalItem) ? totalItem.value : null;
  const known = new Set(["전체", "직종(1차·고용24)", "직종(2차)", ...SECTIONS.flatMap(s => (s.groups || []).map(g => g[0]))]);
  const extra = [...new Set(shown.map(i => i.group))].filter(g => !known.has(g));
  const sections = [...SECTIONS, ...extra.map(g => ({ key: `x-${g}`, title: g, groups: [[g, null]], note: "" }))];
  const share = id => {
    const it = shown.find(i => i.id === id);
    return it && !isFail(it) && it.value !== null && total ? `${(it.value / total * 100).toFixed(1)}%` : "-";
  };
  const shareOf = (group, name) => {
    const it = byGroup(group).find(i => i.name.startsWith(name));
    return it ? share(it.id) : "-";
  };
  const occ1 = byGroup("직종(1차)").filter(i => !isFail(i) && i.value !== null).sort((a, b) => b.value - a.value)[0];
  const fails = items.filter(isFail).length;
  const notice = view.stage2Error
    ? `<div class="notice warn">2단계(2차 직종) 조회에 실패했습니다. 1단계 결과만 표시합니다.</div>`
    : fails ? `<div class="notice warn">일부 항목 조회 실패(${fails}건) — 해당 값은 '-'로 표시했습니다.</div>` : "";
  $("#p1-main").innerHTML = `${notice}
    <div class="summary">
      <div class="tile"><div class="k">${icon("users", "c-teal", true)}전체(상용직)</div>
        <div class="v num">${total === null ? "-" : fmtVal(total, "건")}</div><div class="s">${esc(TOTAL_NOTE)}</div></div>
      <div class="tile"><div class="k">${icon("sprout", "c-violet", true)}신입 공고 비중</div><div class="v num">${shareOf("경력", "신입")}</div></div>
      <div class="tile"><div class="k">${icon("contract", "c-teal", true)}정규직 비중</div><div class="v num">${shareOf("고용형태", "정규직")}</div></div>
      <div class="tile"><div class="k">${icon("award", "c-blue", true)}공고 최다 1차 직종</div><div class="v small">${occ1 ? esc(occ1.name) : "-"}</div></div>
    </div>
    <nav class="jump" aria-label="섹션 바로가기">${sections.map(s => `<a href="#p1-sec-${s.key}" data-jump="p1-sec-${s.key}">${iconFor(s.title, true)}${esc(s.title.replace(/ \(.*\)$/, ""))}</a>`).join("")}</nav>
    <div class="grid">${sections.map(s => s.type === "occ2" ? occ2HTML(s, items, stage2) : cardHTML(s, byGroup, total)).join("")}</div>`;
  setMeta(view);
}
function refreshAt(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(stamp || "");
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5] + CACHE_MIN);
  const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  return t.getDate() === +m[3] ? hm : `${t.getMonth() + 1}/${t.getDate()} ${hm}`;
}
function cacheTag(stamp, hit) {
  if (!hit) return "";
  const at = refreshAt(stamp);
  return `<span class="tag">저장된 결과 재사용${at ? ` · 새로 조회: ${at} 이후` : ""}</span>`;
}
function setMeta(view) {
  const { region, stamps, cache, codesAsof } = view;
  const parts = [`<b>${esc(region.name)}</b>`];
  if (stamps[0]) parts.push(`조회시각 ${esc(stamps[0])}${cacheTag(stamps[0], cache[0])}`);
  if (stamps[1] && (stamps[1] !== stamps[0] || cache[1] !== cache[0]))
    parts.push(`2차 직종 ${esc(stamps[1])}${cacheTag(stamps[1], cache[1])}`);
  parts.push(`직종 분류 기준 ${esc(codesAsof)}`);
  $("#p1-meta").innerHTML = parts.join(" · ");
}
function setStatus(text, kind = "") {
  const el = $("#p1-status");
  el.textContent = text;
  el.className = `status${kind ? " " + kind : ""}`;
}
let progTimer = null;
function startProgress(stage) {
  stopProgress();
  const est = STAGE_EST[stage], t0 = Date.now();
  const label = stage === 1 ? "1단계(특성·1차 직종)" : "2단계(2차 직종)";
  $("#p1-progress").hidden = false;
  const tick = () => {
    const sec = (Date.now() - t0) / 1000;
    $("#p1-pfill").style.width = `${Math.min(95, (sec / est) * 100)}%`;
    $("#p1-ptext").textContent = `${label} ${Math.floor(sec)}초 / 약 ${est}초${sec > est * 1.5 ? " · 고용24 응답이 늦어지고 있습니다" : ""}`;
  };
  tick();
  progTimer = setInterval(tick, 250);
}
function stopProgress() {
  clearInterval(progTimer);
  progTimer = null;
  $("#p1-progress").hidden = true;
  $("#p1-pfill").style.width = "0";
}
function skeleton() {
  $("#p1-meta").textContent = "";
  $("#p1-main").innerHTML = `<div class="summary">${'<div class="skel" style="height:78px"></div>'.repeat(4)}</div>
    <div class="grid">${'<div class="skel"></div>'.repeat(4)}</div>`;
}

// ── 지역 선택 (시도 → 시군구) ─────────────────────────────
let REG = null;   // /api/regions 문서
function fillSgg() {
  const sd = $("#p1-sido").value;
  const s = REG.sido.find(x => x.code === sd);
  const opts = sd === "all" ? [["all", "전국"]]
    : [[sd, `${s.name} 전체`], ...s.sigungu.map(g => [g.code, g.name.replace(new RegExp(`^${s.name}\\s*`), "")])];
  $("#p1-sgg").innerHTML = opts.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("");
  $("#p1-sgg").disabled = sd === "all";
}
function regionName(code) {
  if (code === "all") return "전국";
  for (const s of REG.sido) {
    if (s.code === code) return s.name;
    const g = s.sigungu.find(x => x.code === code);
    if (g) return g.name;
  }
  return code;
}

let busy = false;
async function runQuery() {
  if (busy) return;
  const code = $("#p1-sgg").value;
  const name = regionName(code);
  busy = true;
  $("#p1-go").disabled = true;
  skeleton();
  try {
    setStatus("1단계(특성·1차 직종) 수집 중…");
    startProgress(1);
    const d1 = await liveStage(code, "1");
    const r1 = d1.regions[0];
    const view = { region: { code, name }, items: r1.items, stage2: "loading",
      stamps: [r1.stamp], cache: [r1.cache], codesAsof: d1.codes_asof };
    render(view);
    setStatus("2단계(2차 직종) 수집 중…");
    startProgress(2);
    try {
      const d2 = await liveStage(code, "2");
      const r2 = d2.regions[0];
      view.items = [...r1.items, ...r2.items];
      view.stamps.push(r2.stamp);
      view.cache.push(r2.cache);
      view.stage2 = "done";
    } catch (e) {
      view.stage2 = "error";
      view.stage2Error = true;
      console.error(e);
    }
    render(view);
    const fails = view.items.filter(isFail).length;
    if (view.stage2Error) setStatus("일부 항목 조회 실패(2차 직종)", "warn");
    else if (fails) setStatus(`일부 항목 조회 실패(${fails}건)`, "warn");
    else setStatus("조회 완료");
    document.dispatchEvent(new CustomEvent("p1:region", { detail: { code, name } }));
  } catch (e) {
    console.error(e);
    $("#p1-meta").innerHTML = `<b>${esc(name)}</b>`;
    $("#p1-main").innerHTML = `<div class="notice err">조회 실패 — ${esc(e.message)}</div>`;
    setStatus("조회 실패", "err");
  } finally {
    stopProgress();
    busy = false;
    $("#p1-go").disabled = false;
  }
}

async function init() {
  $("#p1-guide-query").innerHTML = GUIDE_QUERY.map(t => `<li>${esc(t)}</li>`).join("");
  $("#p1-guide-stats").innerHTML = GUIDE_STATS.map(t => `<li>${esc(t)}</li>`).join("");
  try {
    REG = await getJSON("/api/regions");
  } catch (e) {
    $("#p1-main").innerHTML = `<div class="notice err">지역 코드표를 읽지 못했습니다 — ${esc(e.message)}</div>`;
    $("#p1-go").disabled = true;
    return;
  }
  window.W24_REGIONS = REG;   // ② 목표시장 설정에서 같이 씀
  $("#p1-sido").innerHTML = [["all", "전국"], ...REG.sido.map(s => [s.code, s.name])]
    .map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("");
  $("#p1-sido").value = "11000";
  fillSgg();
  $("#p1-sido").addEventListener("change", fillSgg);
  $("#p1-go").addEventListener("click", runQuery);
  $("#p1-main").addEventListener("click", e => {
    const j = e.target.closest("[data-jump]");
    if (j) {   // 주소 해시(#t1)를 바꾸지 않고 섹션으로 이동
      e.preventDefault();
      document.getElementById(j.dataset.jump)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const b = e.target.closest("[data-occ2]");
    if (!b) return;
    const open = b.dataset.occ2 === "open";
    document.querySelectorAll("#p1-main details.occ2").forEach(d => { d.open = open; });
  });
  document.dispatchEvent(new CustomEvent("p1:ready", { detail: REG }));
}
init();
})();
