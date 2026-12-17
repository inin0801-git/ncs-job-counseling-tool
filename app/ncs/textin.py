"""직무 조각 → 임베딩 입력 글.

- 다듬기: 이모지 빼기 → 앞 글머리 기호·번호 떼기 → 맨 앞 괄호·쌍점 머리말이 사전 '직무' 유형이면 그 부분만 떼기(모든 조각)
  → 다시 앞 기호·번호 떼기 → 끝 문장부호·물결 빼기, 빈칸 하나로. 조각 전체가 머리말 낱말뿐이면 빈 글로 만들던 규칙은 없앰.
- 다듬은 뒤 한글·영문·숫자가 1개 이하면 빼짐_빈글.
- 2~4글자 조각은 같은 줄의 바로 앞 Y 조각(첫 조각이면 바로 뒤 Y 조각, 다듬은 글 2글자 이상)을 붙임.
- 공고 안 되풀이 조각도 모두 임베딩대상.
"""
import re

EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿️⃣]")
TAIL = re.compile(r"[\s.,!?~∼〜…;:·ㆍ\-–—]+$")
ALNUM = re.compile(r"[가-힣A-Za-z0-9]")
JOB_TYPE = "직무"
MARK_TARGET, MARK_EMPTY = "임베딩대상", "빼짐_빈글"


def nchar(s):
    return len(ALNUM.findall(s or ""))


def clean(text, hd, R):
    """R: rules 모듈(LEAD·HDR_BR·HDR_COLON·PAIR·hkey). hd: 머리말 사전 {열쇠: 유형}."""
    s = EMOJI.sub("", text or "")
    s = R.LEAD.sub("", s.strip()).strip()
    if s:
        b = R.HDR_BR.match(s)
        c = R.HDR_COLON.match(s)
        if b and R.PAIR.get(b.group(1)) == b.group(3) and hd.get(R.hkey(b.group(2))) == JOB_TYPE:
            s = s[b.end():]
        elif c and hd.get(R.hkey(c.group(1))) == JOB_TYPE:
            s = s[c.end():]
        s = R.LEAD.sub("", s.strip()).strip()
    s = TAIL.sub("", s)
    return re.sub(r"\s+", " ", s).strip()


def build_inputs(frags, hd, R):
    """frags: 한 공고의 조각 [dict(line, no, text, yn)] — line = 줄 번호, no = 줄 안 조각 번호(1부터, N 포함).
    → Y 조각마다 dict(line, no, 원문, 입력, 표시, 문맥) (줄·번호 차례)"""
    by_line = {}
    for f in frags:
        by_line.setdefault(f["line"], []).append(f)
    out = []
    for li in sorted(by_line):
        L = sorted(by_line[li], key=lambda f: f["no"])
        cl = [clean(f["text"], hd, R) for f in L]
        for j, f in enumerate(L):
            if f["yn"] != "Y":
                continue
            c = cl[j]
            row = dict(line=li, no=f["no"], 원문=f["text"], 입력="", 표시=MARK_EMPTY, 문맥="")
            if nchar(c) <= 1:
                out.append(row)
                continue
            inp, ctx = c, ""
            if 2 <= nchar(c) <= 4:
                if j > 0 and L[j - 1]["yn"] == "Y" and nchar(cl[j - 1]) > 1:
                    inp, ctx = cl[j - 1] + " " + c, "앞"
                elif j == 0 and len(L) > 1 and L[1]["yn"] == "Y" and nchar(cl[1]) > 1:
                    inp, ctx = c + " " + cl[1], "뒤"
            row.update(입력=inp, 표시=MARK_TARGET, 문맥=ctx)
            out.append(row)
    return out
