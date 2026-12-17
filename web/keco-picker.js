/* KECO 2025 중분류 → 소분류 선택 부품 (② 목표시장 직종, ③ 경력 분야에서 같이 씀).
 * - 중분류를 고르면 그 아래 소분류가 체크 상자로 나온다. 소분류는 여러 중분류에 걸쳐 여러 개 고를 수 있다.
 * - 고른 소분류의 NCS 중분류 합집합 = 직무 탐색 범위. 화면에 바로 보여 준다.
 * - 'NCS 대상 아님' 소분류는 고를 수 없고, '범위 제한 없음' 소분류를 고르면 NCS 전체와 비교한다고 알린다.
 * 쓰는 법: const p = await KecoPicker.mount(el, {onChange}); p.get() → [소분류 코드], p.set([...])
 */
(() => {
"use strict";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let DOC = null;
function load() {
  if (!DOC) {
    DOC = fetch("/api/keco", { cache: "no-store" }).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    DOC.catch(() => { DOC = null; });
  }
  return DOC;
}

/** 고른 소분류 → {all: bool(전체 비교), mids: [NCS 중분류 코드], open: [범위 제한 없음 소분류 label]} */
function rangeOf(doc, codes) {
  const by = subIndex(doc);
  const mids = new Set(), open = [];
  for (const c of codes) {
    const s = by[c];
    if (!s) continue;
    if (s.scope === "전체") open.push(s.label);
    (s.mids || []).forEach(m => mids.add(m));
  }
  return { all: open.length > 0, mids: [...mids].sort(), open };
}
function subIndex(doc) {
  if (!doc._by) { doc._by = {}; doc.groups.forEach(g => g.subs.forEach(s => { doc._by[s.code] = { ...s, group: g.code }; })); }
  return doc._by;
}

async function mount(root, opts = {}) {
  const doc = await load();
  const by = subIndex(doc);
  const picked = new Set();
  let cur = doc.groups[0].code;

  root.classList.add("kp");
  root.innerHTML = `
    <div class="kp-top">
      <label class="kp-mid-l">중분류 <select class="kp-mid" aria-label="KECO 2025 중분류"></select></label>
    </div>
    <div class="kp-subs" role="group" aria-label="KECO 2025 소분류"></div>
    <div class="kp-chips" aria-live="polite"></div>
    <div class="kp-range"></div>`;
  const $ = s => root.querySelector(s);

  function renderMid() {
    $(".kp-mid").innerHTML = doc.groups.map(g => {
      const n = g.subs.filter(s => picked.has(s.code)).length;
      return `<option value="${g.code}"${g.code === cur ? " selected" : ""}>${esc(g.label)}${n ? ` (${n}개 선택)` : ""}</option>`;
    }).join("");
  }
  function renderSubs() {
    const g = doc.groups.find(x => x.code === cur);
    const ok = g.subs.filter(s => s.scope !== "대상아님");
    const allOn = ok.length && ok.every(s => picked.has(s.code));
    $(".kp-subs").innerHTML = `
      ${ok.length > 1 ? `<label class="kp-all"><input type="checkbox" data-all="1"${allOn ? " checked" : ""}> 이 중분류 소분류 모두 (${ok.length}개)</label>` : ""}
      ${g.subs.map(s => {
        const off = s.scope === "대상아님";
        const tip = off ? "NCS 대상 아님 — 고를 수 없음"
          : s.scope === "전체" ? "NCS 범위 제한 없음 — 고르면 NCS 전체와 비교"
          : `NCS 중분류 ${s.mids.length}개: ${s.mids.map(m => doc.ncs[m] || m).join(", ")}`;
        const tag = off ? `<small class="kp-tag off">NCS 대상 아님</small>`
          : s.scope === "전체" ? `<small class="kp-tag open">범위 제한 없음</small>`
          : `<small class="kp-tag">NCS ${s.mids.length}</small>`;
        return `<label class="kp-sub${off ? " off" : ""}" title="${esc(tip)}">
          <input type="checkbox" value="${s.code}"${picked.has(s.code) ? " checked" : ""}${off ? " disabled" : ""}>
          <span>${esc(s.label)} ${tag}</span></label>`;
      }).join("")}`;
  }
  function renderChips() {
    const sel = [...picked].map(c => by[c]);
    $(".kp-chips").innerHTML = sel.length
      ? `<span class="kp-lab">선택 ${sel.length}개</span>` + sel.map(s =>
          `<button type="button" data-code="${s.code}" title="빼기">${esc(s.label)}</button>`).join("")
        + `<button type="button" class="kp-clear" data-clear="1">모두 빼기</button>`
      : `<span class="kp-lab">아직 고르지 않았습니다 — 중분류를 고른 뒤 소분류를 체크하세요.</span>`;
    const r = rangeOf(doc, picked);
    $(".kp-range").innerHTML = !sel.length ? ""
      : r.all ? `<b>직무 탐색 범위: NCS 전체</b> <span class="warn">범위 제한 없는 소분류(${r.open.map(esc).join(", ")})가 있어 NCS 능력단위 전체와 비교합니다. 미스매칭을 줄이려면 빼고 더 좁은 소분류를 고르세요.</span>`
      : `<b>직무 탐색 범위: NCS 중분류 ${r.mids.length}개</b> ${r.mids.map(m => esc(`${m} ${doc.ncs[m] || ""}`)).join(" · ")}`;
  }
  function render() { renderMid(); renderSubs(); renderChips(); }
  function changed() {
    renderMid(); renderSubs(); renderChips();
    root.dispatchEvent(new Event("change", { bubbles: true }));
    opts.onChange?.([...picked]);
  }
  function add(code, on) {
    if (on) {
      if (picked.size >= doc.max) { alert(`소분류는 ${doc.max}개까지 고를 수 있습니다.`); return false; }
      picked.add(code);
    } else picked.delete(code);
    return true;
  }

  $(".kp-mid").addEventListener("change", e => { e.stopPropagation(); cur = e.target.value; renderSubs(); });
  $(".kp-subs").addEventListener("change", e => {
    e.stopPropagation();
    const t = e.target;
    if (t.dataset.all) {
      const g = doc.groups.find(x => x.code === cur);
      for (const s of g.subs) if (s.scope !== "대상아님" && !add(s.code, t.checked)) break;
    } else if (!add(t.value, t.checked)) t.checked = false;
    changed();
  });
  $(".kp-chips").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.clear) picked.clear(); else picked.delete(b.dataset.code);
    changed();
  });
  root.addEventListener("input", e => e.stopPropagation());
  render();

  return {
    get: () => [...picked],
    labels: () => [...picked].map(c => by[c].label),
    set(codes) {
      picked.clear();
      codes.filter(c => by[c] && by[c].scope !== "대상아님").forEach(c => picked.add(c));
      if (codes.length && by[codes[0]]) cur = by[codes[0]].group;
      changed();
    },
    disable(on) { root.querySelectorAll("select, input, button").forEach(el => { el.disabled = on || el.closest(".kp-sub.off") !== null; }); },
    range: () => rangeOf(doc, picked),
  };
}

window.KecoPicker = { load, mount, rangeOf };
})();
