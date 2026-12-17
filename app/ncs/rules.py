"""직무 조각 규칙: 직무내용 글의 줄을 작은 직무조각으로 자름 (Kiwi 형태소 분석 + 규칙).

줄 하나를 받아 자를 수 있는 자리(cand) 목록을 내고, 규칙 판정으로 자를 자리를 정한다.
cand = dict(cs, ce, kind, default, ask, sig)
  cs..ce : 자를 때 지우는 글 범위(cs == ce 이면 그 자리에서 자르기만 함)
  kind   : 및 / 순서말 / 연결어미 / 문장끝 / 쉼표 / 화살표 / 강한표시 / 점표 / 번호
  default: 규칙 판정(자를지)
  ask    : 판단이 애매한 자리인지(위험 신호 5가지: 및·연결어미·섞인 나열 쉼표·순서말·번호)
  sig    : 위험 신호 종류 이름(및, 쉼표, 연결어미, 순서말, 번호) — ask 자리만
머리말만 있는 줄(예: "[근무조건]")은 data/header_dict.json(머리말 사전)으로 가려낸다.
"""
import re

from kiwipiepy import Kiwi

KIWI = Kiwi()

EC_SKIP = {"게", "지", "도록", "기"}
POSTP = {"따르", "통하", "위하", "대하", "관하", "의하", "인하", "비하", "넘", "걸치", "거치",
         "말미암", "더불", "아우르", "포함하"}
ORDER = ("후", "뒤", "다음")
STRONG_CH = set("※*＊▶▷►★☆○●◎◉⊙❍◆◇◈▣□▪◼◾◻♣♠♥♡✔✓✅☞⭐✨■")
CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳"
DOTS = set("•∙◦ㆍ")
PARTICLE = re.compile(r"^(?:으로|에서|까지|부터|의|은|는|이|가|을|를|과|와|에|도|만|로)(?![가-힣])")
KOR = "가나다라마바사아자차카타파하"
NUM_RX = re.compile(r"\((?:[1-9]|1\d|20)\)|(?<![\d(])(?:[1-9]|1\d|20)[.)](?!\d)|[" + KOR + r"][.)]")
PUNCT_BEFORE = set(".!?)]】>:~…,;'\"”’」』*#=/·∙•-") | set("■□◆◇●○◎▶▷►▣◈※★☆▪▫◼◾◻➡✔✓❖◉⊙♣♠♥♡→➞☞")
LETTER = re.compile(r"[가-힣A-Za-z0-9]")
SEP = " \\n "                                                           # 줄 구분 글자

# 줄 맨 앞 글머리(기호·번호) — 머리말 파일과 같은 꼴
SYM = (r"[\-–—*＊※▶▷►★☆○●◎◉⊙❍❏◦•∙ㆍ·◆◇◈▣□▪◼◾◻♣♠♥♡✔✓✅☞⭐✨■>•"
       r"\U0001F300-\U0001FAFF☀-➿️⃣]")
NUM_LEAD = r"(?:\(?\d{1,2}[.)](?!\d)|\(\d{1,2}\)|[가-하][.)](?![가-힣])|\([가-하]\)|[①-⑳])"
LEAD = re.compile(rf"^(?:\s*(?:{SYM}+|{NUM_LEAD}))+\s*")


def is_emoji(ch):
    return 0x1F300 <= ord(ch) <= 0x1FAFF


def split_lines(job_cont):
    """직무내용 글 → 글자 있는 줄 목록(SEP 로 줄 구분, 연속 빈칸은 한 칸, 글자 없는 줄 뺌)."""
    out = []
    for raw in (job_cont or "").split(SEP):
        l = re.sub(r"\s+", " ", raw).strip()
        if LETTER.search(l):
            out.append(l)
    return out


def paren_depth(text):
    d, out = 0, []
    for ch in text:
        if ch in "(（":
            d += 1
        out.append(d)
        if ch in ")）":
            d = max(0, d - 1)
    return out


def lead_end(line):
    m = LEAD.match(line)
    return m.end() if m else 0


def nwords(s):
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"^[\W_]+|[\W_]+$", "", s.strip())
    return len(s.split()) if s else 0


def is_verb_stem(tok):
    return tok is not None and (tok.tag == "XSV" or tok.tag.startswith("VV"))


# ---------- 번호(㉠~㉦ + 위험 신호 A·B·C) ----------
def num_kind(tok):
    if tok.startswith("("):
        return "(1)"
    if tok[0] in KOR:
        return "가" + tok[-1]
    return "1" + tok[-1]


def num_judge(t, m, seen_kor):
    """→ (판정, 신호) 판정: 'cut' / 'none'(자르는 자리 아님) / 'sig'(위험 신호 — 기본 판정은 신호에 따름)
    신호: 'A' 번호 뒤 숫자(날짜 사슬 제외, 기본 자름) / 'B' 번호 뒤 조사(기본 안 자름) / 'C' 한글 순서 실패(기본 안 자름)"""
    s, e, tok = m.start(), m.end(), m.group(0)
    k = num_kind(tok)
    prev = t[s - 1] if s else ""
    if k in ("가.", "가)") and tok[0] == "가":
        seen_kor.add(tok)
    # ㉦ + B 넓힘: 번호 바로 뒤 조사 / 바로 앞(빈칸 하나 허용)이 "번호 + 조사"
    if PARTICLE.match(t[e:e + 3]):
        return "sig", "B"
    if re.search(r"(?:\((?:[1-9]|1\d|20)\)|(?:[1-9]|1\d|20)[.)]|[①-⑳])(?:으로|에서|까지|부터|의|은|는|이|가|을|를|과|와|에|도|만|로)\s?$",
                 t[max(0, s - 6):s]):
        return "sig", "B"
    # ㉠ 앞
    if not (s == 0 or prev == " " or prev in PUNCT_BEFORE or (re.match(r"[가-힣]", prev) and k in ("1.", "1)"))):
        return "none", None
    # ㉡ 날짜 사슬
    if re.search(r"\d\.\s?$", t[max(0, s - 4):s]):
        return "none", None
    rest = t[e:e + 2]
    r1 = rest[1:] if rest.startswith(" ") else rest
    if not r1.strip():
        return "none", None
    if k in ("1.", "1)", "(1)"):
        if r1[0].isdigit():
            return "sig", "A"                        # 신호 A: 숫자 번호 뒤 숫자(기본 자름)
        if r1[0] == "(":
            return "none", None                      # ㉢ 뒤가 괄호
    if k == "1)" and prev == ":":                    # ㉣ 시각
        return "none", None
    if k in ("1)", "가)"):                           # ㉤ 괄호 닫힘
        before = t[max(0, s - 60):s]
        if before.rfind("(") > before.rfind(")"):
            return "none", None
    if k in ("가.", "가)"):                          # ㉥ 한글 순서(같은 공고 앞쪽, 앞 줄 포함)
        i = KOR.index(tok[0])
        if i > 0 and (KOR[i - 1] + tok[-1]) not in seen_kor:
            return "sig", "C"
        seen_kor.add(tok)
    return "cut", None


def kor_seen_in_lead(line, seen_kor):
    """줄 첫머리의 한글 번호도 ㉥ 순서 확인에 셈."""
    m = re.match(r"^\s*\(?([" + KOR + r"])([.)])", line)
    if m:
        seen_kor.add(m.group(1) + m.group(2))


# ---------- 자리 찾기 ----------
def candidates(line, seen_kor=None):
    if seen_kor is None:
        seen_kor = set()
    toks = KIWI.tokenize(line)
    depth = paren_depth(line)
    L = len(line)
    lead = lead_end(line)
    cands = []
    occupied = []

    def inside(i):
        return 0 <= i < L and depth[i] > 0

    def add(cs, ce, kind, default, ask=False, sig=None, **kw):
        c = dict(cs=cs, ce=ce, kind=kind, default=default, ask=ask, sig=sig)
        c.update(kw)
        cands.append(c)
        occupied.append((cs, max(ce, cs + 1)))

    def taken(i):
        return any(a <= i < b for a, b in occupied)

    # 번호 — 줄 첫머리 글머리는 빼고
    kor_seen_in_lead(line, seen_kor)
    for m in NUM_RX.finditer(line):
        if m.start() < lead or inside(m.start()):
            continue
        j, sg = num_judge(line, m, seen_kor)
        if j == "cut":
            add(m.start(), m.end(), "번호", True)
        elif j == "sig":
            add(m.start(), m.end(), "번호", sg == "A", ask=True, sig="번호", numsig=sg)

    # 강한 표시
    i = max(lead, 0)
    while i < L:
        ch = line[i]
        if (ch in STRONG_CH or ch in CIRCLED or is_emoji(ch)) and i >= lead and not inside(i) and not taken(i):
            j = i
            while j < L and (line[j] == ch or line[j] in "️"):
                j += 1
            ok = True
            if ch in "*＊" and i > 0 and j < L and line[i - 1].isdigit() and line[j].isdigit():
                ok = False                                                      # ④ 3*4
            if ch in CIRCLED:
                after, before = line[j:j + 3], line[max(0, i - 4):i]
                if PARTICLE.match(after) or re.match(r"[번항호]", after):
                    ok = False                                                  # ⑥ ①의 경우, ③번 출구
                if re.search(r"[①-⑳](?:으로|에서|까지|부터|의|은|는|이|가|을|를|과|와|에|도|만|로)\s?$", before):
                    ok = False                                                  # ⑥ ①과 ② 중
            if ok:
                add(i, j, "강한표시", True)
            i = j
            continue
        i += 1

    # 점표 • ∙ ◦ ㆍ
    for i, ch in enumerate(line):
        if ch not in DOTS or i < lead or inside(i) or taken(i):
            continue
        prev, nxt = (line[i - 1] if i else ""), (line[i + 1] if i + 1 < L else "")
        if not LETTER.match(prev or "") and LETTER.search(line[i + 1:i + 3]):
            add(i, i + 1, "점표", True)                                       # 글머리표(앞이 빈칸·기호)
        elif re.match(r"[가-힣]", prev or "") and re.match(r"[가-힣]", nxt or "") \
                and re.match(r"[가-힣]+\s?[:：]", line[i + 1:]):
            add(i, i + 1, "점표", True)                                       # 학력 : 무관•경력 : 무관

    # 화살표 →, &
    for m in re.finditer(r"[→&]", line):
        i = m.start()
        if inside(i) or taken(i) or i < lead:
            continue
        if m.group(0) == "→":
            add(i, i + 1, "화살표", True)
            continue
        prev, nxt = (line[i - 1] if i else ""), (line[i + 1] if i + 1 < L else "")
        if prev.isascii() and prev.isalnum() and nxt.isascii() and nxt.isalnum():
            continue                                                           # ① R&D, 주소
        left = re.search(r"(\S+)\s?$", line[:i])
        right = re.match(r"^\s?(\S+)", line[i + 1:])
        lw = re.sub(r"[^가-힣A-Za-z0-9]", "", left.group(1)) if left else ""
        rw = re.sub(r"[^가-힣A-Za-z0-9]", "", right.group(1)) if right else ""
        if len(lw) == 1 or len(rw) == 1:
            continue                                                           # ② 월&연차수당
        if re.search(r"https?://|www\.", line[max(0, i - 40):i]):
            continue
        add(i, i + 1, "및", True, ask=True, sig="및")

    # Kiwi 자리: 및·순서말·연결어미·문장끝·쉼표
    for k, t in enumerate(toks):
        s, e = t.start, t.start + t.len
        if s < lead or inside(s) or taken(s):
            continue
        prev = toks[k - 1] if k > 0 else None
        nxt = toks[k + 1] if k + 1 < len(toks) else None
        if t.form == "및":
            add(s, e, "및", True, ask=True, sig="및")
        elif t.form in ORDER and t.tag in ("NNG", "NNB"):
            add(s, e, "순서말", True, ask=True, sig="순서말")
        elif t.tag == "EC" and t.form not in EC_SKIP and is_verb_stem(prev):
            if nxt is not None and nxt.tag.startswith("VX"):
                continue                                                       # 보조 용언 앞
            if prev.form in POSTP:
                continue                                                       # 따라·통해 류
            add(e, e, "연결어미", True, ask=True, sig="연결어미")
        elif t.tag == "EF":
            j = e
            while j < L and line[j] in ".!?~…":
                j += 1
            if LETTER.search(line[:s]) and LETTER.search(line[j:]):
                add(e, j, "문장끝", True)
        elif t.tag == "SF" and t.form in (".", "!", "?"):
            if prev is not None and prev.tag == "EF":
                continue                                                       # EF 쪽에서 처리
            pc = line[s - 1] if s else ""
            nc = line[e] if e < L else ""
            if pc.isdigit():
                continue
            if LETTER.match(pc or "") and LETTER.match(nc or ""):
                continue                                                       # 유.무선, 주.야
            if nc not in (" ",):
                continue                                                       # 마침표 + 빈칸일 때만
            if LETTER.search(line[:s]) and LETTER.search(line[e:]):
                add(s, e, "문장끝", True)
        elif t.form in (",", "/", "，"):
            if 0 < s < L - 1 and line[s - 1].isdigit() and line[s + 1].isdigit():
                continue                                                       # 1,000
            if t.form == "/" and 0 < s < L - 1 and line[s - 1] != " " and line[s + 1] != " ":
                continue                                                       # 붙여 쓴 /
            add(s, e, "쉼표", None, sig="쉼표")
    cands.sort(key=lambda c: c["cs"])

    # 쉼표 판정(바로 앞 자르는 자리부터 2어절 이상) + 섞인 나열 쉼표는 애매한 자리로 표시
    mixed = is_mixed(line)
    for idx, c in enumerate(cands):
        if c["kind"] != "쉼표":
            continue
        a = cands[idx - 1]["ce"] if idx > 0 else lead
        b = cands[idx + 1]["cs"] if idx + 1 < len(cands) else L
        lw, rw = nwords(line[a:c["cs"]]), nwords(line[c["ce"]:b])
        c["default"] = lw >= 2
        c["ask"] = bool(mixed and lw != rw)
        if not c["ask"]:
            c["sig"] = None
    return cands


def is_mixed(line):
    outside = re.sub(r"\([^)]*\)", "", line)
    items = [x.strip() for x in re.split(r"(?<!\d),(?!\d)|\s/\s", outside) if x.strip()]
    return len(items) >= 2 and len({len(x.split()) for x in items}) > 1


# ---------- 조각 만들기 ----------
TRIM_HEAD = re.compile(r"^[\s,/→&]+")
TRIM_TAIL = re.compile(r"[\s,/→&]+$")


def segments(line, cuts):
    """고른 자리(cuts)로 줄을 잘라 조각 범위 목록 [(s, e)]. 조각 범위는 글머리(줄 첫머리 LEAD)·앞뒤 쉼표 등을 뺀 글."""
    bounds, pos = [], 0
    for c in sorted(cuts, key=lambda c: c["cs"]):
        bounds.append((pos, c["cs"]))
        pos = c["ce"]
    bounds.append((pos, len(line)))
    out = []
    for a, b in bounds:
        if a == 0:
            a = lead_end(line)
        seg = line[a:b]
        m1 = TRIM_HEAD.match(seg)
        if m1:
            a += m1.end()
        seg = line[a:b]
        m2 = TRIM_TAIL.search(seg)
        if m2:
            b = a + m2.start()
        if b > a and LETTER.search(line[a:b]):
            out.append((a, b))
    return out


# ---------- 머리말만 있는 줄 ----------
HDR_BR = re.compile(r"^([\[【〔<〈《])([^\]】〕>〉》\[【〔<〈《]{1,40})([\]】〕>〉》])")
HDR_COLON = re.compile(r"^([가-힣A-Za-z][가-힣A-Za-z ·ㆍ/&()]{0,30}?)\s*[:：]")
PAIR = {"[": "]", "【": "】", "〔": "〕", "<": ">", "〈": "〉", "《": "》"}


def hkey(s):
    return re.sub(r"[^가-힣A-Za-z0-9]", "", s)


def header_only(line, hdict):
    """머리말사전 낱말뿐이고 내용이 없는 줄이면 (유형) 아니면 None."""
    lead = lead_end(line)
    rest = line[lead:].strip()
    b = HDR_BR.match(rest)
    if b and PAIR[b.group(1)] == b.group(3):
        k = hkey(b.group(2))
        if k in hdict and not LETTER.search(rest[b.end():]):
            return hdict[k]
        return None
    c = HDR_COLON.match(rest)
    if c:
        k = hkey(c.group(1))
        if k in hdict and not LETTER.search(rest[c.end():]):
            return hdict[k]
        return None
    k = hkey(rest)
    if k in hdict and not re.search(r"[:：\d]", rest):
        return hdict[k]
    return None


# ---------- 공고 하나 처리 ----------
def prepare_post(job_cont, hdict):
    """→ 줄 목록 [dict(line, header, cands)] — 머리말만 있는 줄은 header 에 유형, cands 없음."""
    seen_kor = set()
    out = []
    for line in split_lines(job_cont):
        ht = header_only(line, hdict)
        if ht:
            out.append(dict(line=line, header=ht, cands=[]))
            continue
        out.append(dict(line=line, header=None, cands=candidates(line, seen_kor)))
    return out


def decide_cuts(cands):
    """규칙 판정(default)이 참인 자리 → 자를 자리 목록."""
    return [c for c in cands if c["default"]]


def fragments_of_post(lines):
    """줄마다 조각 범위 [(s, e)] 목록 (머리말만 있는 줄은 빈 목록)."""
    return [[] if L["header"] else segments(L["line"], decide_cuts(L["cands"])) for L in lines]
