"""NCS 형식 글 처리: 공고 글에 적힌 NCS 머리말 `[대분류>중분류>소분류>세분류]`을 읽음.

- find_heads(text)          : NCS 머리 `[ … > … ]` 찾기(`->`·`=>`·`<` 든 대괄호는 제외)
- adopt(cells, after, T)    : 머리에서 세분류 바로 채택 — (1) 마지막 두 칸 쌍 일치 (2) 마지막 칸 세분류 이름
                              (3) 마지막에서 두 번째 칸 세분류 이름이고 능력단위가 다른 세분류 소속으로 확인되지 않음
- post_answer(text, T)      : 공고의 채택 세분류 최대 3개(머리 수 많은 순, 동점은 글 순서)
- chunk_end(text, i, T)     : G4L2 — 머리 뒤 요소 목록의 끝
- strip_chunks(text, T)     : NCS 덩어리(머리 + 요소 목록)를 뺀 나머지 글
정규화: 공백·가운뎃점 제거, `₂`→`2`.
"""
import re
from collections import Counter, defaultdict

BR = re.compile(r"\[([^\[\]]+)\]")
MID = "·ㆍ•∙‧・"
LETTER = re.compile(r"[가-힣A-Za-z0-9]")


def norm(s):
    s = (s or "").replace("₂", "2")
    return re.sub(r"[\s" + MID + r"]", "", s)


def norm_map(s):
    """정규화 글과 (정규화 글 위치 → 원문 위치) 목록"""
    out, idx = [], []
    for i, ch in enumerate(s):
        if ch == "₂":
            ch = "2"
        if ch.isspace() or ch in MID:
            continue
        out.append(ch)
        idx.append(i)
    return "".join(out), idx


class Table:
    """NCS 기준표(2025.12.16 고시) — 세분류·능력단위·능력단위요소"""

    def __init__(self, seg_names, units, elems):
        # seg_names: {세분류코드8: 이름}, units: [(능력단위분류번호, 이름, 세분류코드8)], elems: {능력단위분류번호: [요소명]}
        self.seg_by_norm = {norm(n): c for c, n in seg_names.items()}
        self.unit_segs = defaultdict(set)          # 정규화 능력단위 이름 → 세분류 집합
        self.unit_ids = defaultdict(list)          # (세분류, 정규화 이름) → 능력단위 번호들
        for uid, name, seg in units:
            self.unit_segs[norm(name)].add(seg)
            self.unit_ids[(seg, norm(name))].append(uid)
        self.unit_elems = {u: [norm(e) for e in es if norm(e)] for u, es in elems.items()}
        self.elem_set = set()
        self.elem_comma = []
        for es in self.unit_elems.values():
            for e in es:
                self.elem_set.add(e)
                if "," in e:
                    self.elem_comma.append(e)
        self.elem_comma.sort(key=len, reverse=True)
        self.elem_by_first = defaultdict(list)
        for e in self.elem_set:
            self.elem_by_first[e[:1]].append(e)
        for v in self.elem_by_first.values():
            v.sort(key=len, reverse=True)

    def elem_prefix(self, ns):
        """정규화 글 ns가 요소 이름으로 시작하면 가장 긴 이름, 아니면 None"""
        for e in self.elem_by_first.get(ns[:1], ()):
            if ns.startswith(e):
                return e
        return None


def load_table(ncs):
    """ncs: data/ncs_table.json 을 읽은 dict (NCS 능력단위 목록)."""
    return Table(ncs["세분류"], [tuple(u) for u in ncs["능력단위"]], ncs["요소"])


def find_heads(text):
    """→ [(시작, 끝(']' 다음), 칸 목록)]"""
    out = []
    for m in BR.finditer(text or ""):
        c = m.group(1)
        if ">" in c and "->" not in c and "=>" not in c and "<" not in c:
            cells = [x.strip() for x in c.split(">")]
            if len(cells) >= 2 and all(cells):
                out.append((m.start(), m.end(), cells))
    return out


def adopt(cells, after, T):
    """→ (분류, 세분류코드 또는 None, 능력단위 (세분류, 정규화 이름) 또는 None)
    분류: 쌍일치 / 마지막칸세분류 / 앞칸세분류 / 충돌 / 기준표에없음"""
    last, prev = norm(cells[-1]), norm(cells[-2])
    units = [norm(u) for u in cells[-1].split(",") if norm(u)]
    sp = T.seg_by_norm.get(prev)
    if sp:
        for u in units:
            if sp in T.unit_segs.get(u, ()):
                return "쌍일치", sp, (sp, u)
    sl = T.seg_by_norm.get(last)
    if sl:
        na = norm(after)
        best = None
        for (seg, un) in T.unit_ids:
            if seg == sl and na.startswith(un) and (best is None or len(un) > len(best)):
                best = un
        return "마지막칸세분류", sl, ((sl, best) if best else None)
    if sp:
        other = any(T.unit_segs.get(u) and sp not in T.unit_segs[u] for u in units)
        if other:
            return "충돌", None, None
        return "앞칸세분류", sp, None
    return "기준표에없음", None, None


def post_answer(text, T):
    """→ (채택 세분류 최대 3개, 머리 정보 목록)"""
    heads = find_heads(text)
    info, cnt, first = [], Counter(), {}
    for k, (s, e, cells) in enumerate(heads):
        nxt = heads[k + 1][0] if k + 1 < len(heads) else len(text)
        cat, seg, unit = adopt(cells, text[e:nxt], T)
        info.append(dict(시작=s, 끝=e, 칸=cells, 분류=cat, 세분류=seg, 능력단위=unit))
        if seg:
            cnt[seg] += 1
            first.setdefault(seg, k)
    ans = sorted(cnt, key=lambda x: (-cnt[x], first[x]))[:3]
    return ans, info


def _pieces(s):
    """쉼표(괄호 밖)와 줄 구분(' \\n ')으로 자른 조각 [(시작, 끝)]"""
    out, d, st, i = [], 0, 0, 0
    while i < len(s):
        ch = s[i]
        if ch in "(（":
            d += 1
        elif ch in ")）":
            d = max(0, d - 1)
        if d == 0:
            if ch in ",，":
                out.append((st, i))
                st = i + 1
            elif s.startswith(" \\n ", i):
                out.append((st, i))
                st = i + 4
                i += 4
                continue
        i += 1
    out.append((st, len(s)))
    return out


LEADSYM = re.compile(r"^[\s\-–—*※▶▷►★☆○●◎◆◇□■▪·ㆍ•∙◦>]+")


def _clean(p):
    return LEADSYM.sub("", p).strip()


def _elem_shape(p, T):
    c = _clean(p)
    t = re.sub(r"[^가-힣A-Za-z0-9]+$", "", c)
    return t.endswith("기") or "하기" in c or norm(c) in T.elem_set


def chunk_end(text, i, T):
    """머리 끝(']' 다음) i부터 요소 목록이 끝나는 원문 위치와 내다보기로 이어 간 횟수.
    덩어리는 다음 '[' 앞에서도 끊는다."""
    j = text.find("[", i)
    lim = j if j >= 0 else len(text)
    s = text[i:lim]
    P = _pieces(s)
    end, look, k = 0, 0, 0
    while k < len(P):
        a, b = P[k]
        p = s[a:b]
        c = _clean(p)
        if not c:
            k += 1
            continue
        # 이름 안에 쉼표가 든 요소: 자르기 전 글과 대조
        ns, idx = norm_map(s[a:])
        hit = next((e for e in T.elem_comma if ns.startswith(e)), None)
        if hit:
            stop = a + idx[len(hit) - 1] + 1
            end = stop
            while k < len(P) and P[k][1] <= stop:
                k += 1
            if k < len(P) and P[k][0] < stop:      # 이름 끝이 조각 중간이면 그 조각 나머지는 다음 판정으로
                P[k] = (stop, P[k][1])
            continue
        if "하기" in c:
            q = p.rfind("하기") + 2
            if q < len(p) and p[q] in "(（":
                dd, r = 0, q
                while r < len(p):
                    if p[r] in "(（":
                        dd += 1
                    elif p[r] in ")）":
                        dd -= 1
                        if dd == 0:
                            r += 1
                            break
                    r += 1
                q = r
            if LETTER.search(p[q:]):
                end = a + q
                break
            end = b
            k += 1
            continue
        t = re.sub(r"[^가-힣A-Za-z0-9]+$", "", c)
        nc = norm(c)
        if t.endswith("기") or nc in T.elem_set:
            end = b
            k += 1
            continue
        pre = T.elem_prefix(nc)
        if pre:
            ns2, idx2 = norm_map(p)
            off = ns2.find(pre)
            end = a + idx2[off + len(pre) - 1] + 1
            break
        ahead = [s[x:y] for x, y in P[k + 1:k + 3]]
        if any(_elem_shape(q2, T) for q2 in ahead if _clean(q2)):
            look += 1
            end = b
            k += 1
            continue
        break
    return i + end, look


def strip_chunks(text, T):
    """→ (덩어리를 뺀 글, 덩어리 수, 내다보기 이어 간 수). 덩어리 = 머리 + G4L2 요소 목록."""
    heads = find_heads(text)
    if not heads:
        return text, 0, 0
    out, pos, look = [], 0, 0
    for s, e, _ in heads:
        if s < pos:
            continue
        out.append(text[pos:s])
        ce, lk = chunk_end(text, e, T)
        look += lk
        pos = ce
    out.append(text[pos:])
    return "".join(out), len(heads), look
