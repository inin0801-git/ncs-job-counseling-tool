"""직무(NCS) 기반 직업상담 tool 로컬 서버 (표준 라이브러리 http.server).

  run.bat                      → http://127.0.0.1:8100/web/ 를 브라우저로 연다
  python app/server.py --port 8200 --no-browser

주소
- /web/*               화면 파일
- GET  /api/health     서버·엔진 준비 상태 (모델·색인 파일, 패키지 설치 여부)
- GET  /api/job?id=..  백그라운드 작업 진행 상태 (&result=1 이면 결과 포함)
- GET  /api/regions    시도·시군구 코드표 (data/regions_202611.json)
- POST /api/panel?region=&stage=1|2   ① 지역 구인특성 (고용24 건수 조회, 60분 캐시)
- POST /api/market/preview  {filters}  ② 필터 결과 건수 (고용24 목록 1회)
- POST /api/market/start    {filters, label} ② 목록·상세 수집 작업 시작 (상한 500건) → output/market/<작업id>.json
- POST /api/job/cancel?id=  작업 멈춤
- GET  /api/keco       KECO 2025 중분류 → 소분류 선택 목록 (②·③, data/keco_ncs_scope.json)
- POST /api/seeker {career, hope, keco, market} ③ 구직자 글 → NCS 세분류 TOP5 작업
       (경력 = 고른 KECO 소분류의 NCS 범위, 희망 = ② 목표시장 KECO 소분류의 NCS 범위)
- GET  /api/markets    저장된 수집 결과 목록 (② 이전 결과 불러오기)
- POST /api/dist/start {market_id, force} ④ 수집 공고 → NCS 세분류(최종 탐색 범위 거르기 포함) → 시장 분포 작업
- GET  /api/dist?id=   ④ 분포 결과 (output/market/<id>_ncs.json)

지킬 것
- 127.0.0.1 에서만 열고, POST 는 같은 화면(Origin)에서 보낸 것만 받는다
- 고용24 요청은 프로세스 안에서 클라이언트 하나를 공유하고 순차로 보낸다
"""
import argparse
import importlib.util
import json
import os
import posixpath
import sys
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import threading

APP = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(APP)
sys.path.insert(0, APP)
sys.path.insert(0, os.path.join(APP, "w24"))
import jobs  # noqa: E402
from collect import load_items, query  # noqa: E402
from items import CODES_ASOF  # noqa: E402
from w24_client import Work24Client  # noqa: E402

VERSION = "1.0 (파일럿)"
CLIENT = Work24Client(interval=0.1)          # 프로세스 전체에서 하나 (요청 간격 0.1초 하한)
PANEL_ITEMS = {s: load_items(stage=s) for s in ("1", "2")}
QUERY_LOCK = threading.Lock()                # 특성 조회는 한 번에 하나씩
DATA = os.path.join(ROOT, "data")
MODEL_DIR = os.path.join(ROOT, "models", "KURE-v2")
INDEX = os.path.join(DATA, "ncs_index", "units_kure2.npz")
STATIC_PREFIXES = ("/web/",)
PACKAGES = ["requests", "bs4", "lxml", "kiwipiepy", "numpy", "torch", "pylate"]

def load_regions():
    """data/regions_202611.json → (화면용 목록, {코드: 이름}). 'all' = 전국."""
    with open(os.path.join(DATA, "regions_202611.json"), encoding="utf-8") as f:
        doc = json.load(f)
    names = {"all": "전국"}
    for s in doc["sido"]:
        names[s["code"]] = s["name"]
        for g in s["sigungu"]:
            names[g["code"]] = g["name"]
    return doc, names


REGION_DOC, REGION_NAMES = load_regions()


def _keco_doc():
    """KECO 2025 중분류 → NCS 중분류 범위·고용24 직종 코드 (tools/build_data.py 가 만듦)."""
    with open(os.path.join(DATA, "keco_ncs_scope.json"), encoding="utf-8") as f:
        return json.load(f)


KECO_DOC = _keco_doc()
KECO_BY = {s["code"]: s for g in KECO_DOC["중분류"] for s in g["소분류"]}      # KECO 소분류(3자리)
KECO_CODES = {c for c, s in KECO_BY.items() if s["범위"] != "대상아님"}       # 고를 수 있는 소분류
KECO_MAX = 30                                                                # 한 번에 고를 수 있는 소분류 수
keco_label = lambda c: f"{c}. {KECO_BY[c]['name']}"


def keco_pick(codes):
    """화면에서 받은 소분류 코드 목록 → 고를 수 있는 것만 (순서 유지, 중복 제거)."""
    return list(dict.fromkeys(str(c) for c in (codes or []) if str(c) in KECO_CODES))[:KECO_MAX]


def keco_occ(codes):
    """KECO 소분류 목록 → 고용24 직종 코드(2·3차) 목록. 2차 코드는 그 3차가 모두 한 소분류일 때만 쓰므로 겹치지 않는다."""
    return list(dict.fromkeys(o for c in codes for o in KECO_BY[c]["occ"]))


def api_panel(qs, body):
    """① 지역 구인특성: 고용24 특성항목별 구인공고 건수 조회 (시군구 코드도 region 으로)."""
    code = (qs.get("region") or [""])[0]
    stage = (qs.get("stage") or [""])[0]
    if code not in REGION_NAMES:
        return 400, {"error": f"알 수 없는 지역코드: {code}"}
    if stage not in PANEL_ITEMS:
        return 400, {"error": "stage는 1 또는 2"}
    try:
        with QUERY_LOCK:
            rows = query(CLIENT, PANEL_ITEMS[stage], "" if code == "all" else code, stage=stage, max_age_min=60)
    except Exception as e:
        return 502, {"error": f"고용24 조회 실패: {e}"}
    return 200, {
        "codes_asof": CODES_ASOF, "stage": stage,
        "regions": [{
            "code": code, "name": REGION_NAMES[code],
            "stamp": rows[0]["stamp"] if rows else None, "cache": bool(rows and rows[0]["cache"]),
            "items": [{k: r[k] for k in ("id", "group", "name", "unit", "value", "raw", "show", "parent")}
                      for r in rows]}]}


# ---------- ② 목표 구직시장 ----------
MARKET_DIR = os.path.join(ROOT, "output", "market")
MARKET_LOCK = threading.Lock()   # 미리보기·수집은 한 번에 하나 (요청 간격 0.2초, 한 연결)
MARKET = {}                      # 작업 id → 수집 결과 (메모리, 파일에도 저장)


def _market_filters(body):
    """화면 조건 → 고용24 목록 필터. 직종은 KECO 2025 소분류(3자리) 여러 개를 받아
    고용24 직종 코드 목록(2차 + 낱개 3차, 쉼표로 이음)으로 바꾼다."""
    import market
    raw = dict(body.get("filters") or {})
    asked = raw.pop("keco", None) or []
    raw.pop("occupation", None)
    keco = keco_pick(asked if isinstance(asked, list) else [asked])
    if not raw.get("region") or not keco:
        return None, None, "필수 조건(시군구·직종)을 먼저 고르세요."
    raw["occupation"] = ",".join(keco_occ(keco))
    f = market.clean_filters(raw)
    # 지역: 시군구(세종은 시도) 여러 개를 쉼표로 (건수가 더해짐)
    regions = list(dict.fromkeys(c.strip() for c in f["region"].split(",") if c.strip()))
    bad = [c for c in regions if c not in REGION_NAMES or c == "all"]
    if bad or not regions:
        return None, None, f"알 수 없는 지역코드: {', '.join(bad) or '(없음)'}"
    if len(regions) > 10:
        return None, None, "지역은 10개까지 고를 수 있습니다."
    f["region"] = ",".join(regions)
    return f, keco, None


def api_market_preview(qs, body):
    import market
    from pacing import RequestPacer
    f, keco, err = _market_filters(body)
    if err:
        return 400, {"error": err}
    running = [j for j in jobs._JOBS.values() if j.kind == "market" and j.state in ("queued", "running")]
    if running or not MARKET_LOCK.acquire(blocking=False):
        return 409, {"error": "목표시장 수집이 진행 중입니다. 끝난 뒤 다시 시도하세요."}
    try:
        total, res = market.preview(market.new_session(), f, RequestPacer(0.2))
    except Exception as e:
        return 502, {"error": f"고용24 조회 실패: {e}"}
    finally:
        MARKET_LOCK.release()
    return 200, {"total": total, "cap": market.CAP, "filters": f, "keco": [keco_label(c) for c in keco],
                 "n_occ": len(keco_occ(keco)),
                 "sample": [{k: r[k] for k in ("LIST_JOB_TITLE", "LIST_COMP_NM", "LIST_REG")} for r in res["rows"][:5]]}


def api_market_start(qs, body):
    import market
    f, keco, err = _market_filters(body)
    if err:
        return 400, {"error": err}
    label = str(body.get("label") or "")[:200]

    def run(job):
        with MARKET_LOCK:
            res = market.collect(f, job)
        res["label"] = label
        res["keco"] = keco
        res["job_id"] = job.id
        os.makedirs(MARKET_DIR, exist_ok=True)
        with open(os.path.join(MARKET_DIR, f"{job.id}.json"), "w", encoding="utf-8") as fp:
            json.dump(res, fp, ensure_ascii=False)
        MARKET[job.id] = res
        job.progress(stage="완료", message=f"상세 {res['collected']}건 수집 (정상 {res['ok']}건)")
        return {k: v for k, v in res.items() if k != "posts"}

    job, busy = jobs.start("market", run)
    if busy:
        return 409, {"error": "이미 진행 중인 목표시장 수집이 있습니다.", "job": busy.to_dict()}
    warm_engine()   # 수집하는 동안 NCS 모델을 미리 읽어 ③ 분석을 바로 할 수 있게
    return 200, {"job": job.to_dict()}


# ---------- ③ 구직자 직무 분석 ----------
SEEKER_KINDS = (("career", "경력 직무"), ("hope", "희망 직무"))
SEEKER_MAX = 20000          # 글 하나 최대 글자 수


def warm_engine():
    """NCS 엔진(KURE-v2)을 뒤에서 미리 읽는다. 패키지·파일이 없으면 하지 않는다."""
    if not health()["engine_ready"]:
        return

    def run():
        try:
            from ncs import analyze
            analyze.get().engine()
        except Exception as e:  # 미리 읽기 실패는 분석할 때 다시 드러난다
            sys.stderr.write(f"엔진 미리 읽기 실패: {e}\n")
    threading.Thread(target=run, daemon=True, name="warm-engine").start()


def api_seeker(qs, body):
    """구직자 글(경력·희망) → NCS 세분류 TOP5 (직무 탐색 범위 안에서)
    - 경력 직무: 상담사가 고른 KECO 소분류(복수) → KECO-NCS 매핑의 NCS 중분류 안에서만 비교
    - 희망 직무: ② 목표시장 직종(KECO 소분류) → NCS 중분류 안에서만 비교 (범위가 '전체'인 소분류가 있으면 전체)
    경력 결과는 목표시장 직종 범위 안/밖을 표시한다."""
    texts = [(k, lab, str(body.get(k) or "").strip()[:SEEKER_MAX]) for k, lab in SEEKER_KINDS]
    texts = [t for t in texts if t[2]]
    if not texts:
        return 400, {"error": "경력 직무나 희망 직무 중 하나는 입력하세요."}
    keco = keco_pick(body.get("keco"))
    if any(k == "career" for k, _, _ in texts) and not keco:
        return 400, {"error": "경력 직무의 KECO 소분류를 하나 이상 고르세요."}
    if not health()["engine_ready"]:
        return 503, {"error": "NCS 엔진이 준비되지 않았습니다 (setup.bat 실행, 모델·색인 파일 확인)."}
    occ = keco_pick(body.get("market"))   # ② 목표시장 KECO 소분류

    def run(job):
        from ncs import analyze
        A = analyze.get()
        if A._engine is None:
            job.progress(stage="모델 준비", message="NCS 엔진 읽는 중 (처음 한 번, 수십 초)")
        A.engine()
        market = A.keco_mids(occ)
        ranges = {"career": A.keco_mids(keco), "hope": market}
        named = lambda ms: None if ms is None else [{"code": m, "name": A.names.get(m, "?")} for m in sorted(ms)]
        out = {}
        for i, (k, lab, t) in enumerate(texts):
            job.progress(stage=f"{lab} 분석", done=i, total=len(texts), message=f"{len(t)}자")
            r = A.analyze_seeker(t, mids=ranges[k])
            for d in r["ranking"]:
                mid = d["code"][:4]
                d["mid"], d["mid_name"] = mid, A.names.get(mid, "?")
                d["in_scope"] = None if market is None else mid in market
            r["range"] = named(ranges[k])
            out[k] = r
        job.progress(stage="완료", done=len(texts), total=len(texts), message="")
        return {"results": out, "occ": [{"code": c, "name": keco_label(c)} for c in occ],
                "keco": [{"code": c, "name": keco_label(c)} for c in keco],
                "scope": named(market)}

    job, busy = jobs.start("seeker", run)
    if busy:
        return 409, {"error": "직무 분석이 이미 진행 중입니다.", "job": busy.to_dict()}
    return 200, {"job": job.to_dict()}


# ---------- ④ 목표시장 NCS 분포 ----------
DIST = {}                        # 수집 id → 분포 결과 (메모리, 파일 output/market/<id>_ncs.json)


def load_market(mid):
    """수집 결과(공고 포함) — 메모리에 없으면 파일에서."""
    res = MARKET.get(mid)
    p = os.path.join(MARKET_DIR, f"{mid}.json")
    if res is None and mid.isalnum() and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            res = MARKET[mid] = json.load(f)
    return res


def list_markets():
    """output/market/*.json (분포 파일 제외) — 최근 것부터, 공고 없이 요약만."""
    if not os.path.isdir(MARKET_DIR):
        return []
    out = []
    for fn in os.listdir(MARKET_DIR):
        if not fn.endswith(".json") or fn.endswith("_ncs.json"):
            continue
        mid = fn[:-5]
        try:
            m = load_market(mid)
        except (OSError, ValueError):
            continue
        out.append(dict(id=mid, label=m.get("label", ""), stamp=m.get("stamp", ""), collected=m.get("collected", 0),
                        total=m.get("total", 0), keco=m.get("keco") or [], filters=m.get("filters", {}),
                        has_dist=os.path.exists(os.path.join(MARKET_DIR, f"{mid}_ncs.json")),
                        mtime=os.path.getmtime(os.path.join(MARKET_DIR, fn))))
    return sorted(out, key=lambda x: -x["mtime"])


def load_dist(mid):
    doc = DIST.get(mid)
    p = os.path.join(MARKET_DIR, f"{mid}_ncs.json")
    if doc is None and mid.isalnum() and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            doc = DIST[mid] = json.load(f)
    return doc


def _int(s):
    d = "".join(ch for ch in str(s or "") if ch.isdigit())
    return int(d) if d else 0


def build_dist(A, market, out, stats, mids):
    """공고별 세분류 결과 → 시장 분포. 공고 하나의 세분류 몫(합 1)을 더해 '공고 환산 수'로 씀(공고 수 가중치 없음)."""
    posts, seg, small = [], {}, {}
    n_cls = 0
    for p in market.get("posts", []):
        pid = p.get("POST_ID") or p.get("WANTED_ID")
        r = out.get(pid)
        if r is None:
            continue
        segs = r["segs"]
        n_cls += bool(segs)
        rec = dict(id=pid, title=p.get("JOB_TITLE", ""), comp=p.get("COMP_NM", ""), salary=p.get("SALARY", ""),
                   close=p.get("CLOSE_DATE", ""), view=_int(p.get("VIEW_CNT")), url=p.get("SRC_URL", ""),
                   occ=p.get("OCC_NM", ""), source=r["source"], mid_kept=[m for m, _ in r.get("mid_kept", [])],
                   segs=[dict(code=d["code"], share=d["share"],
                              evidence=(d["evidence"][0]["line"] or d["evidence"][0]["text"]) if d["evidence"] else "")
                         for d in segs])
        posts.append(rec)
        smalls_here = set()
        for i, d in enumerate(segs):
            s = seg.setdefault(d["code"], dict(code=d["code"], name=d["name"], small=d["small"],
                                               small_name=d["small_name"], weight=0.0, posts=0, top1=0))
            s["weight"] += d["share"]
            s["posts"] += 1
            s["top1"] += i == 0
            sm = small.setdefault(d["small"], dict(code=d["small"], name=d["small_name"],
                                                   path=" > ".join(A.path_of(d["code"])[:3]), weight=0.0, posts=0))
            sm["weight"] += d["share"]
            if d["small"] not in smalls_here:
                sm["posts"] += 1
                smalls_here.add(d["small"])
    segs_sorted = sorted(seg.values(), key=lambda s: (-s["weight"], s["code"]))
    for i, s in enumerate(segs_sorted, 1):
        s["weight"] = round(s["weight"], 3)
        s["rank"] = i
        s["share"] = round(s["weight"] / n_cls, 4) if n_cls else 0
    smalls = sorted(small.values(), key=lambda s: (-s["weight"], s["code"]))
    for s in smalls:
        s["weight"] = round(s["weight"], 3)
        s["share"] = round(s["weight"] / n_cls, 4) if n_cls else 0
    kept_cnt = {}
    for p in posts:
        for m in p["mid_kept"]:
            kept_cnt[m] = kept_cnt.get(m, 0) + 1
    return dict(n_posts=len(posts), n_classified=n_cls, n_segs=len(segs_sorted), segs=segs_sorted, smalls=smalls,
                range=None if mids is None else [{"code": m, "name": A.names.get(m, "?"), "kept_posts": kept_cnt.get(m, 0)}
                                                 for m in sorted(mids)],
                stats=stats, posts=posts)


def api_dist_start(qs, body):
    """④ 수집한 공고 → NCS 세분류(최종 탐색 범위 거르기 포함) → 시장 분포. 이미 낸 결과가 있으면 그대로 돌려줌."""
    mid = str(body.get("market_id") or "")
    market = load_market(mid)
    if not market:
        return 404, {"error": "수집 결과가 없습니다. ②에서 다시 수집하세요."}
    if not body.get("force"):
        doc = load_dist(mid)
        if doc:
            return 200, {"done": True, "dist": doc}
    if not health()["engine_ready"]:
        return 503, {"error": "NCS 엔진이 준비되지 않았습니다."}
    keco = keco_pick(market.get("keco") or [])

    def run(job):
        from ncs import analyze
        A = analyze.get()
        if A._engine is None:
            job.progress(stage="모델 준비", message="NCS 엔진 읽는 중 (처음 한 번)")
        A.engine()
        mids = A.keco_mids(keco) if keco else None
        posts = [dict(id=p.get("POST_ID") or p.get("WANTED_ID"), text=p.get("JOB_CONT") or "")
                 for p in market.get("posts", []) if p.get("PARSE_ST") == "SUCCESS"]
        t0 = time.time()
        out, stats = A.analyze_postings(
            posts, mids=mids, cancel=job.cancel.is_set,
            progress=lambda st, d, n: job.progress(stage=st, done=d, total=n, message=f"{d}/{n}"))
        if job.cancel.is_set():
            return None
        doc = build_dist(A, market, out, stats, mids)
        doc.update(market_id=mid, label=market.get("label", ""), keco=[keco_label(c) for c in keco],
                   stamp=time.strftime("%Y-%m-%d %H:%M"), seconds=round(time.time() - t0, 1),
                   rule="직무 탐색 범위 → 공고별 최종 탐색 범위(중분류 s_m 상위 3) → k3 m1 t0.40 β0.7")
        p = os.path.join(MARKET_DIR, f"{mid}_ncs.json")
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, default=_plain)
        os.replace(p + ".tmp", p)
        DIST[mid] = json.loads(json.dumps(doc, default=_plain))
        job.progress(stage="완료", message=f"공고 {doc['n_posts']}건 · 세분류 {doc['n_segs']}개")
        return {"market_id": mid}

    job, busy = jobs.start("dist", run)
    if busy:
        return 409, {"error": "분포 분석이 이미 진행 중입니다.", "job": busy.to_dict()}
    return 200, {"job": job.to_dict()}


def api_job_cancel(qs, body):
    job = jobs.get((qs.get("id") or [""])[0])
    if not job:
        return 404, {"error": "없는 작업입니다."}
    job.cancel.set()
    return 200, {"job": job.to_dict()}


# POST 처리기: 경로 → fn(qs, body) → (status, doc). 각 단계에서 등록한다.
POST_ROUTES = {
    "/api/panel": api_panel,
    "/api/market/preview": api_market_preview,
    "/api/market/start": api_market_start,
    "/api/job/cancel": api_job_cancel,
    "/api/seeker": api_seeker,
    "/api/dist/start": api_dist_start,
}


def health():
    pk = {m: importlib.util.find_spec(m) is not None for m in PACKAGES}
    files = {
        "model": os.path.exists(os.path.join(MODEL_DIR, "model.safetensors")),
        "index": os.path.exists(INDEX),
        "jobs_codes": os.path.exists(os.path.join(DATA, "jobs_202610.json")),
        "regions": os.path.exists(os.path.join(DATA, "regions_202611.json")),
    }
    return {"ok": True, "version": VERSION, "packages": pk, "files": files,
            "engine_ready": all(pk.values()) and files["model"] and files["index"]}


def _plain(o):
    """numpy 수(float32 등)처럼 json 이 모르는 값 → 파이썬 기본 값."""
    if hasattr(o, "item"):
        return o.item()
    if isinstance(o, (set, tuple)):
        return list(o)
    raise TypeError(f"JSON으로 바꿀 수 없는 값: {type(o).__name__}")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        if self.path.startswith("/web/"):
            self.send_header("Cache-Control", "no-store")  # 개발 중 화면 파일 즉시 반영
        super().end_headers()

    def _json(self, status, doc, allow=None):
        body = json.dumps(doc, ensure_ascii=False, default=_plain).encode("utf-8")
        self.send_response(status)
        if allow:
            self.send_header("Allow", allow)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _hosts(self):
        port = self.server.server_address[1]
        return {f"127.0.0.1:{port}", f"localhost:{port}"}

    def _host_ok(self):
        return (self.headers.get("Host") or "").lower() in self._hosts()

    def _origin_ok(self):
        return (self.headers.get("Origin") or "").lower() in {f"http://{h}" for h in self._hosts()}

    def do_GET(self):
        if not self._host_ok():
            return self._json(403, {"error": "허용되지 않은 주소입니다. http://127.0.0.1:<포트>/web/ 로 여세요."})
        url = urlparse(self.path)
        qs = parse_qs(url.query)
        if url.path == "/":
            self.send_response(302)
            self.send_header("Location", "/web/")
            self.end_headers()
            return
        if url.path == "/api/health":
            return self._json(200, health())
        if url.path == "/api/regions":
            return self._json(200, REGION_DOC)
        if url.path == "/api/keco":     # ②·③ KECO 2025 중분류 → 소분류 선택 목록
            return self._json(200, {"rule": KECO_DOC["_규칙"], "max": KECO_MAX, "ncs": KECO_DOC["NCS중분류명"], "groups": [
                {"code": g["code"], "label": f"{g['code']}. {g['name']}", "subs": [
                    {"code": s["code"], "label": keco_label(s["code"]), "scope": s["범위"],
                     "mids": s["중분류"], "n_occ": len(s["occ"])} for s in g["소분류"]]}
                for g in KECO_DOC["중분류"]]})
        if url.path == "/api/markets":  # 저장된 수집 결과 목록 (② 이전 결과 불러오기)
            return self._json(200, {"items": list_markets()})
        if url.path == "/api/dist":     # ④ 분포 결과
            doc = load_dist((qs.get("id") or [""])[0])
            return self._json(200, doc) if doc else self._json(404, {"error": "분포 결과가 없습니다."})
        if url.path == "/api/job":
            job = jobs.get((qs.get("id") or [""])[0])
            if not job:
                return self._json(404, {"error": "없는 작업입니다."})
            return self._json(200, job.to_dict(with_result=(qs.get("result") or ["0"])[0] == "1"))
        if url.path.startswith("/api/"):
            if url.path in POST_ROUTES:
                return self._json(405, {"error": "POST로만 요청할 수 있습니다."}, allow="POST")
            return self._json(404, {"error": "없는 주소입니다."})
        clean = posixpath.normpath(unquote(url.path)) + ("/" if url.path.endswith("/") else "")
        if not clean.startswith(STATIC_PREFIXES):
            return self.send_error(404)
        return super().do_GET()

    def do_HEAD(self):
        if not self._host_ok():
            return self._json(403, {"error": "허용되지 않은 주소입니다."})
        return super().do_HEAD()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(min(length, 2_000_000)) if length else b""
        url = urlparse(self.path)
        fn = POST_ROUTES.get(url.path)
        if not fn:
            return self._json(404, {"error": "없는 주소입니다."})
        if not self._host_ok() or not self._origin_ok():
            return self._json(403, {"error": "상담 tool 화면에서 보낸 요청만 처리합니다."})
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError:
            return self._json(400, {"error": "요청 본문(JSON)을 읽을 수 없습니다."})
        try:
            status, doc = fn(parse_qs(url.query), body)
        except Exception as e:
            return self._json(500, {"error": f"{type(e).__name__}: {e}"})
        return self._json(status, doc)

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/") and not self.path.startswith(("/api/job", "/api/health")):
            sys.stderr.write(f"[{self.log_date_time_string()}] {self.command} {self.path} "
                             f"{args[1] if len(args) > 1 else ''}\n")


class Server(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"
    daemon_threads = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8100)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    srv = None
    for port in range(args.port, args.port + 10):
        try:
            srv = Server(("127.0.0.1", port), Handler)
            break
        except OSError:
            print(f"포트 {port}은(는) 사용 중 — 다음 포트를 시도합니다.", flush=True)
    if srv is None:
        sys.exit(f"포트 {args.port}~{args.port + 9}를 모두 사용 중입니다. --port 로 다른 번호를 지정하세요.")
    url = f"http://127.0.0.1:{port}/web/"
    print(f"직무기반 직업상담 tool: {url}  (끝내려면 Ctrl+C 또는 창 닫기)", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
