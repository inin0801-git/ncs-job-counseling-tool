/* ③ 구직자 직무 특성 분석 — 경력 직무·희망 직무 글 → NCS 세분류 TOP5, 근거 문장, 상담사 확정 체크.
 * 직무 탐색 범위(KECO-NCS 중분류 매핑표) 안에서 최종 탐색 범위(중분류 s_m 상위 3개)로 좁힌 뒤 세분류 — 카드에 두 범위 표시.
 * 직무 탐색 범위
 * - 경력 직무: 상담사가 고른 KECO 2025 소분류(복수, 중분류→소분류)의 NCS 중분류 안에서만
 * - 희망 직무: ② 목표시장 KECO 소분류의 NCS 중분류 안에서만 (범위 제한 없는 소분류가 있으면 전체)
 * '목표시장에 없는 직무' 신호: 확정한 경력 세분류의 절반 이상이 목표시장 직종 범위 밖이면 ② 재검토를 권하고,
 * 희망 직무가 목표시장 범위 안에서 하나도 잡히지 않아도 알린다.
 * 세분류는 조각 점수 0.40 이상(조각마다 1위)을 넘은 것만, 최대 5개 — 5개를 억지로 채우지 않는다.
 */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const A = window.APP;
const KINDS = [["career", "경력 직무", "경력"], ["hope", "희망 직무", "희망"]];
const SAMPLE = {
  career: "중소 제조업체 경리팀에서 4년 근무\n전표 작성, 매입·매출 세금계산서 발행 및 관리\n월말 결산과 부가가치세 신고 자료 준비\n거래처 대금 지급, 채권 관리, 자금일보 작성\n직원 급여 계산과 4대보험 신고",
  hope: "기업 인사·총무 부서에서 일하고 싶음\n채용 공고 작성과 면접 일정 관리\n근태 관리와 급여·4대보험 업무\n사내 교육 운영 지원",
  keco: ["027"],   // 027. 회계·경리 사무원
};

async function api(url, body) {
  const r = await fetch(url, body === undefined ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch { /* 본문 없음 */ }
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}
function setStatus(t, kind = "") {
  const el = $("#p3-status");
  el.textContent = t;
  el.className = `status${kind ? " " + kind : ""}`;
}
/** 줄 전체를 보여 주고 조각 부분만 굵게 */
function mark(line, frag) {
  const i = frag ? line.indexOf(frag) : -1;
  if (i < 0) return `<q>${esc(line)}</q>`;
  return `<q>${esc(line.slice(0, i))}<b>${esc(frag)}</b>${esc(line.slice(i + frag.length))}</q>`;
}
const pct = v => `${(v * 100).toFixed(1)}%`;
const kindLabel = k => KINDS.find(x => x[0] === k)[2];

// ── KECO 소분류 선택·희망 직무 범위 ─────────────────────────────
let PICK = null;   // 경력 분야 KECO 중분류→소분류 선택 부품 (keco-picker.js)
async function hopeRangeNote() {
  const m = A.S.market;
  if (!m?.keco?.length) {
    $("#p3-hope-range").innerHTML = "직무 탐색 범위: 〈② 목표시장 설정〉에서 직종(KECO 소분류)을 정하면 그 NCS 중분류로 정해집니다.";
    return;
  }
  let r;
  try { const doc = await KecoPicker.load(); r = KecoPicker.rangeOf(doc, m.keco); r.ncs = doc.ncs; } catch { return; }
  const who = (m.kecoLabels || m.keco).map(esc).join(", ");
  $("#p3-hope-range").innerHTML = `<span class="rn-line">〈② 목표시장 설정〉 <b>${who}</b></span>` + (r.all
    ? `<span class="rn-line">직무 탐색 범위: <b>NCS 전체</b> <small>(범위 제한 없는 소분류 포함)</small></span>`
    : `<span class="rn-line">직무 탐색 범위: <b>NCS 중분류 ${r.mids.length}개</b> <small>${r.mids.map(c => esc(`${c} ${r.ncs[c] || ""}`)).join(" · ")}</small></span>`);
}

// ── 분석 작업 ─────────────────────────────
let poll = null;
async function doAnalyze() {
  const body = { career: $("#p3-career").value.trim(), hope: $("#p3-hope").value.trim(),
                 keco: PICK ? PICK.get() : [], market: A.S.market?.keco || [] };
  if (!body.career && !body.hope) return setStatus("경력 직무나 희망 직무 중 하나는 입력하세요.", "warn");
  if (body.career && !body.keco.length) return setStatus("경력 분야(KECO 소분류)를 하나 이상 고르세요.", "warn");
  $("#p3-go").disabled = true;
  setStatus("분석 시작…");
  try {
    const d = await api("/api/seeker", body);
    watch(d.job.id, body);
  } catch (e) {
    setStatus(`분석 실패 — ${e.message}`, "err");
    $("#p3-go").disabled = false;
  }
}
function watch(id, body) {
  clearInterval(poll);
  $("#p3-progress").hidden = false;
  $("#p3-pfill").style.width = "5%";
  const tick = async () => {
    let j;
    try { j = await api(`/api/job?id=${id}`); } catch { return; }
    const w = j.stage === "모델 준비" ? 10 : j.total ? 15 + j.done / j.total * 85 : 15;
    $("#p3-pfill").style.width = `${Math.min(100, w)}%`;
    $("#p3-ptext").textContent = `${j.stage || "준비"}${j.message ? ` · ${j.message}` : ""} · ${Math.floor(j.elapsed)}초`;
    if (j.state === "running" || j.state === "queued") return;
    clearInterval(poll);
    $("#p3-progress").hidden = true;
    $("#p3-go").disabled = false;
    if (j.state !== "done") return setStatus(`분석 실패 — ${j.error || j.state}`, "err");
    let r;
    try { r = (await api(`/api/job?id=${id}&result=1`)).result; } catch (e) { return setStatus(`결과를 읽지 못했습니다 — ${e.message}`, "err"); }
    A.S.seeker = { ...r, input: body, marketCodes: body.market.join(","), confirmed: [], stale: false };
    // 각 글의 1위는 미리 체크 — 상담사가 보고 해제·추가한다
    for (const [k] of KINDS) {
      const top = r.results[k]?.ranking[0];
      if (top) toggle(k, top.code, true);
    }
    setStatus(`분석 완료 · ${Math.round(j.elapsed)}초`);
    render();
  };
  tick();
  poll = setInterval(tick, 700);
}

// ── 확정 체크 ─────────────────────────────
function find(kind, code) { return A.S.seeker.results[kind]?.ranking.find(d => d.code === code); }
function toggle(kind, code, on) {
  const S = A.S.seeker;
  const lab = kindLabel(kind);
  let c = S.confirmed.find(x => x.code === code);
  if (on) {
    if (!c) { const d = find(kind, code); c = { code, name: d.name, small: d.small, small_name: d.small_name, path: d.path, in_scope: d.in_scope, kinds: [] }; S.confirmed.push(c); }
    if (!c.kinds.includes(lab)) c.kinds.push(lab);
  } else if (c) {
    c.kinds = c.kinds.filter(x => x !== lab);
    if (!c.kinds.length) S.confirmed.splice(S.confirmed.indexOf(c), 1);
  }
  A.renderCtx();
}

// ── 화면 ─────────────────────────────
const midList = ms => ms.map(m => esc(m.name)).join(" · ");
function scopeCard(S) {
  const occ = S.occ.map(o => o.name).join(", ") || "(직종 없음)";
  return S.scope
    ? `<p class="scope-line">목표시장 직종 <b>${esc(occ)}</b>의 NCS 중분류 ${S.scope.length}개: ${midList(S.scope)}</p>`
    : `<p class="scope-line">목표시장 직종 <b>${esc(occ)}</b>은(는) 매핑상 NCS 범위 제한이 없어, 희망 직무를 NCS 전체와 비교했고 '범위 밖' 표시도 하지 않습니다.</p>`;
}
function signal(S) {
  const back = `<div class="controls" style="margin-top:8px"><button type="button" class="p3-back">〈② 목표시장 설정〉 다시 보기</button></div>`;
  const parts = [];
  const hope = S.results.hope;
  if (hope && !hope.ranking.length) {
    parts.push(`<div class="notice warn signal"><b>희망 직무가 목표시장 안에서 뚜렷하게 잡히지 않습니다.</b>
      희망 직무 글을 목표시장 직종의 NCS 범위 안에서만 비교했는데 조각 점수 0.40을 넘는 세분류가 없습니다.
      희망 직무와 〈② 목표시장 설정〉의 직종이 맞는지 확인해 보세요.${back}</div>`);
  }
  if (S.scope) {
    const career = S.confirmed.filter(c => c.kinds.includes("경력"));
    const out = career.filter(c => c.in_scope === false);
    if (career.length && out.length * 2 >= career.length) {
      parts.push(`<div class="notice warn signal"><b>경력 직무가 목표시장에 없는 직무입니다.</b>
        확정한 경력 세분류 ${career.length}개 중 ${out.length}개(${out.map(c => esc(c.name)).join(", ")})가 목표시장 직종 범위 밖입니다.
        직무 전환을 전제로 한 시장인지, 〈② 목표시장 설정〉에서 직종을 다시 검토할지 판단해 보세요.${parts.length ? "" : back}</div>`);
    } else if (career.length) {
      parts.push(`<p class="note sig-note ok">확정한 경력 세분류가 ${out.length ? "대부분" : "모두"} 목표시장 직종 범위 안입니다.</p>`);
    }
  }
  return parts.join("");
}
function evHtml(d) {
  if (!d.evidence.length) return "";
  return `<details class="ev"><summary>근거 ${d.n_frag}조각</summary><ul>${d.evidence.map(e => {
    const joined = e.ctx ? ` <span class="ctx">(짧은 조각이라 ${e.ctx === "앞" ? "앞" : "뒤"} 조각과 붙여 비교: «${esc(e.input)}»)</span>` : "";
    return `<li>${mark(e.line || e.text, e.text)}${joined} <small>→ ${esc(e.unit)} · ${e.score.toFixed(2)}</small></li>`;
  }).join("")}</ul></details>`;
}
function rowHtml(kind, d) {
  const S = A.S.seeker;
  const checked = S.confirmed.some(c => c.code === d.code && c.kinds.includes(kindLabel(kind)));
  const out = kind === "career" && d.in_scope === false;
  const tags = out ? `<span class="tag out" title="목표시장 직종의 NCS 중분류 밖 (${esc(d.mid_name)})">목표시장 범위 밖</span>` : "";
  return `<div class="srow${out ? " is-out" : ""}">
    <label class="pick" title="상담사 확정"><input type="checkbox" data-kind="${kind}" data-code="${esc(d.code)}"${checked ? " checked" : ""}><span class="sr">확정</span></label>
    <span class="rk num">${d.rank}</span>
    <div class="main">
      <div class="nm">${esc(d.name)} ${tags}</div>
      <div class="path">${esc(d.path.split(" > ").slice(0, 3).join(" › "))}</div>
      <div class="track"><span class="fill" style="width:${Math.max(2, d.share * 100)}%"></span></div>
      ${evHtml(d)}
    </div>
    <span class="pct num" title="이 글 안에서의 몫">${pct(d.share)}</span>
  </div>`;
}
function kindCard(kind, label) {
  const S = A.S.seeker;
  const r = S.results[kind];
  if (!r) return `<div class="card"><h2>${label}</h2><p class="empty">입력하지 않았습니다.</p></div>`;
  const by = kind === "career" ? `KECO ${S.keco.map(k => esc(k.name)).join(", ")}`
    : `〈② 목표시장 설정〉 ${S.occ.map(k => esc(k.name)).join(", ") || "직종"}`;
  const mf = r.mid_filter || [];
  const kept = mf.filter(m => m.kept);   // 최종 탐색 범위 = 1차 거르기에서 남긴 중분류(s_m 상위 3)
  const fmt2 = m => `${esc(m.code)} ${esc(m.name)} <span class="num">${m.score.toFixed(3)}</span>`;
  const range = `<div class="mf">직무 탐색 범위: ${by} → ${r.range ? `NCS 중분류 ${r.range.length}개` : "NCS 전체(제한 없음)"}</div>
      <div class="mf">최종 탐색 범위: <b>NCS 중분류 ${kept.length}개</b>(${kept.map(fmt2).join(" · ")})</div>`;
  const rows = r.ranking.length ? r.ranking.map(d => rowHtml(kind, d)).join("")
    : `<p class="empty">탐색 범위 안에서 찾은 세분류가 없습니다. 업무 내용을 더 구체적으로 적거나 범위를 확인해 주세요.</p>`;
  return `<div class="card"><h2>${label} <small>세분류 ${r.ranking.length}개</small></h2>
    <div class="note">${range}</div>${rows}</div>`;
}
function render() {
  const S = A.S.seeker;
  if (!S) { $("#p3-result").innerHTML = ""; return; }
  $("#p3-result").innerHTML = `
    ${S.stale ? `<div class="notice warn">〈② 목표시장 설정〉의 직종이 바뀌었습니다. 희망 직무의 비교 범위와 '범위 밖' 표시가 달라지므로 [직무 분석]을 다시 누르세요.</div>` : ""}
    <div class="card scope-card"><h2>목표시장과 비교</h2>${scopeCard(S)}${signal(S)}</div>
    <div class="callout">
      <div class="callout-h">체크한 세분류만 〈④ NCS 분포〉의 '구직자 직무의 시장 내 위치'에 표시됩니다</div>
      처음에는 경력·희망 글마다 <b>1위만</b> 체크해 두었습니다. 관련 있는 세분류를 아래 카드에서 <b>더 체크하면 〈④ NCS 분포〉에 바로 추가</b>됩니다(예: 경력의 세무, 희망의 이러닝).
      <div class="callout-s">지금 확정 <b>${S.confirmed.length}개</b>${S.confirmed.length ? `: ${S.confirmed.map(c => `${esc(c.name)}(${c.kinds.join("·")})`).join(", ")}` : " — 하나 이상 체크하세요."}</div>
    </div>
    <div class="grid">${KINDS.map(([k, l]) => kindCard(k, l)).join("")}</div>`;
}

function count(id) {
  const n = $(`#${id}`).value.length;
  $(`#${id}-n`).textContent = n ? `${n.toLocaleString()}자` : "";
}

async function init() {
  $("#p3-go").addEventListener("click", doAnalyze);
  $("#p3-form").addEventListener("submit", e => e.preventDefault());
  $("#p3-sample").addEventListener("click", () => {
    $("#p3-career").value = SAMPLE.career;
    $("#p3-hope").value = SAMPLE.hope;
    PICK?.set(SAMPLE.keco);
    count("p3-career"); count("p3-hope");
    saveDraft();
  });
  for (const id of ["p3-career", "p3-hope"]) $(`#${id}`).addEventListener("input", () => { count(id); saveDraft(); });
  $("#p3-keco").addEventListener("change", saveDraft);
  $("#p3-result").addEventListener("change", e => {
    const t = e.target;
    if (!t.matches("input[type=checkbox][data-kind]")) return;
    toggle(t.dataset.kind, t.dataset.code, t.checked);
    render();
  });
  $("#p3-result").addEventListener("click", e => { if (e.target.closest(".p3-back")) A.go(2); });
  // ②에서 다른 직종으로 다시 수집하면 희망 직무 범위·'범위 밖' 표시가 낡는다
  document.addEventListener("market:start", e => {
    hopeRangeNote();
    const S = A.S.seeker;
    if (S && S.marketCodes !== e.detail.keco.join(",")) { S.stale = true; render(); A.renderCtx(); }
  });
  hopeRangeNote();
  try {
    PICK = await KecoPicker.mount($("#p3-keco"));
  } catch (e) {
    setStatus(`KECO 목록을 읽지 못했습니다 — ${e.message}`, "err");
  }
  // 새로 고침·'뒤로'로 다시 열렸으면 입력 글·경력 분야·분석 결과를 되살림 (마지막으로 쓰던 글이 우선, 없으면 분석에 쓴 입력)
  const src = A.S.draft || A.S.seeker?.input;
  if (src) {
    $("#p3-career").value = src.career || "";
    $("#p3-hope").value = src.hope || "";
    count("p3-career"); count("p3-hope");
    if (src.keco?.length) PICK?.set(src.keco);
  }
  if (A.S.seeker) { render(); setStatus("이전 분석 결과를 되살렸습니다."); }
}
/** 쓰던 글·경력 분야를 상담 상태에 넣어 둠 (app.js 가 sessionStorage 에 저장) */
function saveDraft() {
  A.S.draft = { career: $("#p3-career").value, hope: $("#p3-hope").value, keco: PICK ? PICK.get() : [] };
  A.save();
}
init();
})();
