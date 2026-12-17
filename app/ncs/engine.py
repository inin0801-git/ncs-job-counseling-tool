"""KURE-v2(PyLate ColBERT) 질문 임베딩 + NCS 능력단위 색인 MaxSim.

UnitIndex(능력단위 색인), maxsim, KureEngine(encode·score), top_of, frag_pick.
"""
import os
import threading
from collections import defaultdict

import numpy as np

TOPN = 5


class UnitIndex:
    """능력단위 토큰 벡터 색인 (data/ncs_index/units_kure2.npz: n, i{k}/d{k}/m{k} 묶음)."""

    @classmethod
    def load(cls, path):
        z = np.load(path)
        self = cls.__new__(cls)
        self.n = int(z["n"])
        k, self.buckets = 0, []
        while f"i{k}" in z:
            self.buckets.append((z[f"i{k}"], z[f"d{k}"].astype(np.float32), z[f"m{k}"]))
            k += 1
        return self

    def subset(self, unit_ids):
        pos = np.full(self.n, -1, dtype=np.int64)
        pos[unit_ids] = np.arange(len(unit_ids))
        sub = UnitIndex.__new__(UnitIndex)
        sub.n, sub.buckets = len(unit_ids), []
        for idx, D, M in self.buckets:
            sel = pos[idx] >= 0
            if sel.any():
                sub.buckets.append((pos[idx[sel]], D[sel], M[sel]))
        return sub


def maxsim(Q, index, qbatch=16):
    """Q: [질문 벡터 (토큰, 128)] → (질문 수, 능력단위 수) 점수 = Σ_q max_d q·d ÷ 질문 토큰 수."""
    import torch
    out = np.zeros((len(Q), index.n), dtype=np.float32)
    for a in range(0, len(Q), qbatch):
        qs = [np.asarray(q, dtype=np.float32) for q in Q[a:a + qbatch]]
        nq = qs[0].shape[0]
        Qt = torch.from_numpy(np.stack(qs)).reshape(-1, qs[0].shape[1])
        B = len(qs)
        for idx, D, M in index.buckets:
            nb, Lb, dim = D.shape
            S = Qt @ torch.from_numpy(D).reshape(-1, dim).T
            S = S.reshape(B, nq, nb, Lb).masked_fill(~torch.from_numpy(M)[None, None], -1e4)
            out[a:a + B][:, idx] = (S.max(-1).values.sum(1) / nq).numpy()
    return out


def top_of(S, cols, n=TOPN):
    """S (글, 열) → 글마다 점수 큰 차례 상위 n (능력단위 번호 −1 = 없음)."""
    k = min(n, S.shape[1])
    idx = np.full((S.shape[0], n), -1, dtype=np.int32)
    val = np.full((S.shape[0], n), np.nan, dtype=np.float32)
    if k == 0:
        return idx, val
    part = np.argpartition(-S, k - 1, axis=1)[:, :k] if k < S.shape[1] else np.tile(np.arange(S.shape[1]), (S.shape[0], 1))
    pv = np.take_along_axis(S, part, 1)
    o = np.lexsort((np.take_along_axis(np.broadcast_to(cols, S.shape), part, 1), -pv), axis=1)
    part, pv = np.take_along_axis(part, o, 1), np.take_along_axis(pv, o, 1)
    idx[:, :k], val[:, :k] = cols[part], pv
    return idx, val


def frag_pick(codes, scores, seg_of, k, m, t):
    """조각 하나: 상위 능력단위 k개 → 세분류별 평균 → 상위 m개(t 이상). 동점은 세분류 코드 작은 쪽."""
    acc = defaultdict(list)
    for c, s in list(zip(codes, scores))[:k]:
        acc[seg_of(c)].append(s)
    sc = sorted(((sum(v) / len(v), sg) for sg, v in acc.items()), key=lambda x: (-x[0], x[1]))
    return [(sg, s) for s, sg in sc[:m] if s >= t]


class KureEngine:
    """모델·색인을 한 번 읽어 프로세스 안에서 공유. encode/score 는 잠금으로 한 번에 하나씩."""

    def __init__(self, model_dir, index_path, threads=None, qbatch=64):
        import torch
        torch.set_num_threads(threads or max(1, os.cpu_count() or 1))
        from pylate import models
        self.model = models.ColBERT(model_name_or_path=model_dir, device="cpu",
                                    model_kwargs={"torch_dtype": torch.float32})
        self.index = UnitIndex.load(index_path)
        self.qbatch = qbatch
        self.lock = threading.Lock()
        self._sub = {}

    def encode(self, texts):
        return self.model.encode(texts, is_query=True, batch_size=self.qbatch, show_progress_bar=False)

    def score(self, Q, cols=None):
        """cols None → 전체 능력단위, 아니면 그 번호들(정렬된 np 배열)만."""
        if cols is None:
            return maxsim(Q, self.index)
        key = tuple(cols.tolist())
        sub = self._sub.get(key)
        if sub is None:
            if len(self._sub) > 8:
                self._sub.clear()
            sub = self._sub[key] = self.index.subset(cols)
        return maxsim(Q, sub)
