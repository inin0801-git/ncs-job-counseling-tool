"""직무내용 글 → 임베딩할 직무조각 (규칙 + Kiwi).

1) 줄을 규칙으로 작은 조각으로 자름 (rules.fragments_of_post)
2) 직무가 아닌 조각 거르기 — 머리말 유형 필터 (아래 N_TYPES)
    · 머리말만 있는 줄(예: "[근무조건]")이 나오면 다음 머리말 전까지 그 유형을 구역으로 삼음
    · 줄 맨 앞 머리말(예: "근무시간: 09~18시")은 그 줄에만 적용
    · 구역·줄 유형이 N_TYPES 이면 그 조각은 N(임베딩 안 함)
"""
import re

from . import rules as R
from . import textin as TI

N_TYPES = {"근무조건·급여", "전형·문의", "자격·우대", "회사소개", "모집분야", "대상"}


def to_sep(text):
    """화면 입력처럼 실제 줄바꿈이 든 글 → 줄 구분 글자(' \\n ')로 바꿈 (수집 공고의 줄 구분과 같게)."""
    t = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"[ \t]*\n[ \t]*", lambda m: R.SEP, t)   # 람다: 바꿀 글의 '\n'을 줄바꿈으로 해석하지 않게


def inline_type(line, hd):
    """줄 맨 앞 괄호·쌍점 머리말의 유형 (없으면 None)."""
    rest = line[R.lead_end(line):].strip()
    b = R.HDR_BR.match(rest)
    if b and R.PAIR.get(b.group(1)) == b.group(3):
        return hd.get(R.hkey(b.group(2)))
    c = R.HDR_COLON.match(rest)
    if c:
        return hd.get(R.hkey(c.group(1)))
    return None


def fragments(text, hd, use_filter=True):
    """→ (임베딩 입력 행 목록, 통계). 행 = dict(line, no, 원문, 입력, 표시, 문맥, 구역, 줄글)."""
    lines = R.prepare_post(to_sep(text), hd)
    spans = R.fragments_of_post(lines)
    frags, sect = [], None
    n_all = n_n = 0
    sect_of = {}
    for i, L in enumerate(lines):
        if L["header"]:
            sect = L["header"]
            continue
        it = inline_type(L["line"], hd)
        kind = it or sect
        yn = "N" if (use_filter and kind in N_TYPES) else "Y"
        for j, (a, b) in enumerate(spans[i], 1):
            frags.append(dict(line=i + 1, no=j, text=L["line"][a:b], yn=yn))
            sect_of[(i + 1, j)] = kind or ""
            n_all += 1
            n_n += yn == "N"
    rows = [r for r in TI.build_inputs(frags, hd, R) if r["표시"] == TI.MARK_TARGET]
    for r in rows:
        r["구역"] = sect_of.get((r["line"], r["no"]), "")
        r["줄글"] = lines[r["line"] - 1]["line"]       # 조각이 나온 줄 전체 (근거 표시용)
    return rows, dict(줄=len(lines), 조각=n_all, 규칙N=n_n, 임베딩=len(rows))
