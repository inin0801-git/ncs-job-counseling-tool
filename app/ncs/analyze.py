"""직무 글 → NCS 세분류 순위 (구직자 글 하나 / 공고 여러 건).

집계 규칙 "k3 m1 t0.40 β0.7"
- 조각마다 상위 능력단위 k=3개를 세분류별로 평균 → 가장 높은 m=1개, 점수 t=0.40 이상만
- 글(공고·구직자) 하나의 세분류 값 = 그 세분류를 고른 조각 점수 평균 × 조각 수^β(0.7), 몫 = 값 ÷ 합
공고 글에 NCS 머리말 `[대>중>소>세]` 이 있고 세분류가 채택되면 임베딩 대신 머리말 세분류를 씀.
"""
import json
import os
import threading
import time
from collections import defaultdict

import numpy as np

from . import fragment as FR
from . import head as H
from .engine import KureEngine, frag_pick, top_of

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data")
MODEL_DIR = os.path.join(ROOT, "models", "KURE-v2")
INDEX = os.path.join(DATA, "ncs_index", "units_kure2.npz")

PARAMS = dict(k=3, m=1, t=0.40, beta=0.7)          # 집계 매개변수
MID_KEEP, MID_TOPU = 3, 3                          # 중분류 1차 거르기: 상위 3개 남김, 중분류 점수 = 상위 3 능력단위 평균


def _load(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return json.load(f)


class Analyzer:
    def __init__(self):
        self.hd = _load("header_dict.json")["사전"]
        ncs = _load("ncs_table.json")
        self.names = dict(ncs["분류명"])
        self.names.update(ncs["세분류"])
        self.unit_name = {u: n for u, n, _ in ncs["능력단위"]}
        self.table = H.load_table(ncs)
        meta = _load(os.path.join("ncs_index", "units_meta.json"))
        self.unit_code = [u for u, _ in meta["순서"]]
        self.unit_seg = np.array([s for _, s in meta["순서"]])
        self.unit_mid = np.array([s[:4] for s in self.unit_seg])
        self.keco = {s["code"]: s for g in _load("keco_ncs_scope.json")["중분류"] for s in g["소분류"]}   # KECO 소분류
        self._engine = None
        self._elock = threading.Lock()
        self.timing = defaultdict(float)

    # ---------- 이름 ----------
    def path_of(self, seg):
        """세분류 8자리 → [대, 중, 소, 세] 이름."""
        return [self.names.get(seg[:n], "?") for n in (2, 4, 6, 8)]

    def seg_info(self, seg):
        p = self.path_of(seg)
        return dict(code=seg, name=p[3], small=seg[:6], small_name=p[2], path=" > ".join(p))

    # ---------- 엔진 ----------
    def engine(self):
        with self._elock:
            if self._engine is None:
                t0 = time.time()
                self._engine = KureEngine(MODEL_DIR, INDEX)
                self.timing["모델읽기초"] += time.time() - t0
            return self._engine


    def keco_mids(self, keco_codes):
        """KECO 2025 소분류(3자리) 코드들 → NCS 중분류 집합 (None = 전체: 범위가 '전체'인 소분류가 섞이면 전체).
        '대상아님' 소분류는 보탤 것이 없어 건너뜀."""
        mids = set()
        for c in keco_codes or []:
            d = self.keco.get(c)
            if not d or d["범위"] == "전체":
                return None
            mids.update(d["중분류"] or [])
        return mids or None

    def cols_of(self, mids):
        """NCS 중분류 집합 → 검색할 능력단위 열 (None = 전체)."""
        if mids is None:
            return None
        return np.flatnonzero(np.isin(self.unit_mid, sorted(mids)))


    # ---------- 집계 ----------
    def _seg_of(self, i):
        return self.unit_seg[i]

    def rank(self, rows, res, params=PARAMS, evidence=3):
        """rows: 한 글의 조각 행, res: {입력: (번호, 점수)} → 세분류 순위 목록."""
        by, ev = defaultdict(list), defaultdict(list)
        for r in rows:
            idx, val = res[r["입력"]]
            ok = idx >= 0
            picks = frag_pick(list(idx[ok]), list(val[ok]), self._seg_of, params["k"], params["m"], params["t"])
            for sg, s in picks:
                by[sg].append(s)
                best = next((int(i) for i in idx[ok] if self.unit_seg[i] == sg), None)
                ev[sg].append(dict(text=r["원문"], input=r["입력"], ctx=r.get("문맥", ""), line=r.get("줄글", ""),
                                   score=round(float(s), 3),
                                   unit=self.unit_name.get(self.unit_code[best], "") if best is not None else ""))
        vals = {sg: float(sum(v) / len(v)) * len(v) ** params["beta"] for sg, v in by.items()}
        tot = sum(vals.values()) or 1.0
        out = []
        for rank, sg in enumerate(sorted(vals, key=lambda s: (-vals[s], s)), 1):
            d = self.seg_info(str(sg))
            d.update(rank=rank, n_frag=len(by[sg]), mean=round(float(sum(by[sg]) / len(by[sg])), 3),
                     value=round(vals[sg], 4), share=round(vals[sg] / tot, 4),
                     evidence=sorted(ev[sg], key=lambda e: -e["score"])[:evidence], source="임베딩")
            out.append(d)
        return out

    # ---------- 최종 탐색 범위: 중분류 1차 거르기 ----------
    def mid_filter(self, S, cols, topu=MID_TOPU):
        """S: (조각, len(cols)) 범위 안 전체 점수 → [(중분류, s_m)] s_m 큰 차례(동점은 코드 작은 쪽).
        s_m = 조각마다 '그 중분류 안 상위 topu 능력단위 점수 평균'(넷째 자리 반올림)의 조각 평균."""
        mid_of = self.unit_mid[cols]
        out = []
        for m in sorted(set(mid_of.tolist())):
            sub = S[:, mid_of == m]
            k = min(topu, sub.shape[1])
            per = np.round(-np.sort(-sub, axis=1)[:, :k].mean(1), 4)
            out.append((m, float(per.mean())))
        return sorted(out, key=lambda x: (-x[1], x[0]))

    # ---------- 구직자 글 ----------
    def analyze_seeker(self, text, top=5, mids=None):
        """mids: 직무 탐색 범위 NCS 중분류 집합 (None = 제한 없음, 전체).
        경력 직무 = 상담사가 고른 KECO 소분류의 NCS 중분류, 희망 직무 = ② 목표시장 KECO 소분류의 NCS 중분류.
        범위 안 점수 → 최종 탐색 범위(중분류 s_m 상위 3개) → 그 안에서 k3 m1 t0.40 β0.7."""
        t0 = time.time()
        rows, st = FR.fragments(text, self.hd, use_filter=False)   # 구직자 글은 머리말 필터 없음
        cols = self.cols_of(mids)
        cols0 = np.arange(len(self.unit_code)) if cols is None else cols
        base = dict(fragments=[r["입력"] for r in rows], stats=st, units_range=int(len(cols0)))
        if not rows:
            return dict(base, ranking=[], mid_filter=[], units=0, seconds=round(time.time() - t0, 2))
        uniq = list(dict.fromkeys(r["입력"] for r in rows))
        eng = self.engine()
        with eng.lock:
            t1 = time.time()
            Q = eng.encode(uniq)
            t2 = time.time()
            Su = np.asarray(eng.score(Q, cols), dtype=np.float32)       # 범위 안 전체 점수 (고유 조각)
            self.timing["임베딩초"] += t2 - t1
            self.timing["점수초"] += time.time() - t2
        pos = {t: i for i, t in enumerate(uniq)}
        S = Su[[pos[r["입력"]] for r in rows]]                          # 조각(행) 순서로
        order = self.mid_filter(S, cols0)
        kept = {m for m, _ in order[:MID_KEEP]}
        sel = np.isin(self.unit_mid[cols0], sorted(kept))
        cols1 = cols0[sel]
        idx, val = top_of(Su[:, sel], cols1)
        res = {t: (idx[i], val[i]) for i, t in enumerate(uniq)}
        # 조각마다 1위·점수 0.40 이상을 넘은 세분류만, 최대 top개 (후보 보충 없음)
        ranking = self.rank(rows, res, PARAMS)[:top]
        mid_info = [dict(code=m, name=self.names.get(m, "?"), score=round(s, 4), rank=i, kept=m in kept)
                    for i, (m, s) in enumerate(order, 1)]
        return dict(base, ranking=ranking, mid_filter=mid_info, units=int(len(cols1)),
                    seconds=round(time.time() - t0, 2))

    # ---------- 공고 여러 건 ----------
    def analyze_postings(self, posts, mids=None, progress=None, batch=128, cancel=None):
        """posts: [dict(id, text)] → ({id: dict(segs, source, stats, mid_kept)}, 통계).
        mids: ② 목표시장 KECO 소분류의 NCS 중분류 집합(직무 탐색 범위, None = 제한 없음·전체).
        공고마다 범위 안 중분류 점수 s_m → 최종 탐색 범위(상위 3개 중분류) → 그 안에서 k3 m1 t0.40 β0.7.
        NCS 머리말 [대>중>소>세] 공고는 임베딩 대신 머리말 세분류.
        조각마다 '중분류별 상위 3 평균'과 '중분류별 상위 5 능력단위'를 한 번만 계산해 두고 공고별로 남긴 중분류만 모은다.
        progress(stage, done, total) 로 진행 알림, cancel() 이 참이면 멈춤."""
        t0 = time.time()
        prep, texts = {}, []
        for k, p in enumerate(posts, 1):
            text = p.get("text") or ""
            heads, _ = H.post_answer(text, self.table)
            if heads:
                prep[p["id"]] = ("머리말", heads, None, None)
            else:
                rest, _, _ = H.strip_chunks(text, self.table)
                rows, st = FR.fragments(rest, self.hd, use_filter=True)
                prep[p["id"]] = ("임베딩", None, rows, st)
                texts += [r["입력"] for r in rows]
            if progress and k % 20 == 0:
                progress("직무조각", k, len(posts))
        cols = self.cols_of(mids)
        cols0 = np.arange(len(self.unit_code)) if cols is None else cols
        mid_of = self.unit_mid[cols0]
        mid_list = sorted(set(mid_of.tolist()))
        groups = [np.flatnonzero(mid_of == m) for m in mid_list]
        uniq = list(dict.fromkeys(texts))
        upos = {t: i for i, t in enumerate(uniq)}
        nU, nM, K = len(uniq), len(mid_list), 5
        MM = np.zeros((nU, nM), dtype=np.float32)              # 조각 × 중분류: 상위 3 능력단위 평균(넷째 자리 반올림)
        TI = np.full((nU, nM, K), -1, dtype=np.int32)          # 조각 × 중분류: 상위 5 능력단위 번호
        TV = np.full((nU, nM, K), -np.inf, dtype=np.float32)   # 그 점수
        t1 = time.time()
        if nU:
            eng = self.engine()
            for a in range(0, nU, batch):
                if cancel and cancel():
                    break
                part = uniq[a:a + batch]
                with eng.lock:
                    t_e = time.time()
                    Q = eng.encode(part)
                    t_s = time.time()
                    S = np.asarray(eng.score(Q, cols), dtype=np.float32)
                    self.timing["임베딩초"] += t_s - t_e
                    self.timing["점수초"] += time.time() - t_s
                for j, g in enumerate(groups):
                    sub = S[:, g]
                    srt = -np.sort(-sub, axis=1)
                    MM[a:a + len(part), j] = np.round(srt[:, :min(MID_TOPU, sub.shape[1])].mean(1), 4)
                    kk = min(K, sub.shape[1])
                    top = np.argsort(-sub, axis=1, kind="stable")[:, :kk]
                    TI[a:a + len(part), j, :kk] = cols0[g[top]]
                    TV[a:a + len(part), j, :kk] = np.take_along_axis(sub, top, 1)
                if progress:
                    progress("임베딩", min(a + batch, nU), nU)
        t2 = time.time()
        out, n_filtered = {}, 0
        for pid, (src, heads, rows, st) in prep.items():
            if src == "머리말":
                segs = [dict(self.seg_info(s), rank=i, share=round(1 / len(heads), 4), n_frag=0, evidence=[],
                             source="머리말") for i, s in enumerate(heads, 1)]
                out[pid] = dict(segs=segs, source=src, stats={}, mid_kept=[])
                continue
            if not rows:
                out[pid] = dict(segs=[], source=src, stats=st, mid_kept=[])
                continue
            ui = [upos[r["입력"]] for r in rows]
            s_m = MM[ui].mean(0)
            order = sorted(range(nM), key=lambda j: (-float(s_m[j]), mid_list[j]))
            keep = order[:MID_KEEP]
            n_filtered += nM > MID_KEEP
            res = {}
            for u in set(ui):
                ii, vv = TI[u, keep].ravel(), TV[u, keep].ravel()
                ok = ii >= 0
                ii, vv = ii[ok], vv[ok]
                o = np.lexsort((ii, -vv))[:K]
                res[uniq[u]] = (ii[o], vv[o])
            out[pid] = dict(segs=self.rank(rows, res, PARAMS), source=src, stats=st,
                            mid_kept=[(mid_list[j], round(float(s_m[j]), 4)) for j in keep])
        stats = dict(공고=len(posts), 머리말공고=sum(v["source"] == "머리말" for v in out.values()),
                     조각=len(texts), 고유조각=nU, 범위=("전체" if cols is None else f"{len(cols0)}개 능력단위"),
                     범위중분류=nM, 거르기공고=n_filtered,
                     조각화초=round(t1 - t0, 1), 임베딩점수초=round(t2 - t1, 1))
        return out, stats


_A = None
_A_LOCK = threading.Lock()


def get():
    """프로세스 안에서 Analyzer 하나를 공유."""
    global _A
    with _A_LOCK:
        if _A is None:
            _A = Analyzer()
        return _A
