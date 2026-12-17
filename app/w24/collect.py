"""지역별 특성항목 구인공고 건수 조회 (① 지역 구인특성).
지역코드는 시도 5자리 외에 시군구 코드(고용24 selectRegionSubSearchList.do 의 detailCd)도 그대로 받는다.

요청 시작 간격은 전역 interval(하한 0.1초) 이상을 지키면서 workers개 스레드로 병렬 조회한다.
소요시간 ≈ 쿼리 수 × interval (응답 1건에 건수 1개뿐이므로 이보다 빨라질 수 없음).
  stage 1(직종 외 특성 + 1차 직종 58건) ≈ 6초, stage 2(2차 직종 비율·분모 127건) ≈ 13초 (간격 0.1초)
같은 지역·단계를 max_age 분 안에 다시 조회하면 output/cache 의 결과를 재사용한다.
"""
import datetime as dt
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(__file__))
from items import JobCodes, build_items, compute  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # app/w24 → 프로그램 폴더
CACHE_DIR = os.path.join(ROOT, "output", "cache")

_locks_guard = threading.Lock()
_locks = {}


def _lock_for(key):
    """같은 지역·단계를 동시에 조회하면 한쪽만 고용24에 요청하고 다른 쪽은 그 결과(캐시)를 쓴다."""
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def load_items(stage="all"):
    """특성항목 목록 (직종 코드는 data/jobs_202610.json 고정 파일)."""
    items = build_items(JobCodes())
    return items if stage == "all" else [it for it in items if it["stage"] == int(stage)]


def collect_region(client, items, region_cd, workers=8):
    """한 지역의 쿼리 원값 {항목ID: 건수}. 간격 제한은 client가 전역으로 보장."""
    base = {"region": region_cd} if region_cd else {}
    with ThreadPoolExecutor(workers) as ex:
        counts = ex.map(lambda it: client.count({**base, **it["params"]}), items)
        return {it["id"]: c for it, c in zip(items, counts)}


def cached_region(client, items, region_cd, workers=8, max_age_min=0, stage="all"):
    """max_age_min 분 이내 캐시가 있으면 재사용. 반환: (q, 수집일시, 캐시여부)."""
    key = f"{region_cd or '00000'}_s{stage}"
    path = os.path.join(CACHE_DIR, f"region_{key}.json")
    with _lock_for(key):
        if max_age_min and os.path.exists(path) and time.time() - os.path.getmtime(path) < max_age_min * 60:
            with open(path, encoding="utf-8") as f:
                c = json.load(f)
            if set(c["q"]) >= {it["id"] for it in items}:
                return c["q"], c["stamp"], True
        q = collect_region(client, items, region_cd, workers)
        stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
        if all(v is not None for v in q.values()):
            os.makedirs(CACHE_DIR, exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump({"stamp": stamp, "q": q}, f, ensure_ascii=False)
        return q, stamp, False


def query(client, items, region_cd, stage="all", max_age_min=60, workers=8):
    """한 지역 한 단계 결과를 dict 목록으로."""
    q, stamp, hit = cached_region(client, items, region_cd, workers, max_age_min, stage)
    vals = compute(items, q)
    # parent: 비율 항목(2차 직종)의 분모 항목ID (예: OCCW_08), 그 밖의 항목은 None
    return [dict(stamp=stamp, cache=hit, id=it["id"], group=it["group"], name=it["name"], unit=it["unit"],
                 value=vals[it["id"]], raw=q[it["id"]], show=it["show"],
                 parent=it["ref"] if it["calc"] == "ratio" else None) for it in items]
