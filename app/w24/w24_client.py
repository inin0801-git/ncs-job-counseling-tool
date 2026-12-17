"""고용24 채용정보 상세검색 건수 조회 클라이언트 (표준 라이브러리만 사용)."""
import gzip
import http.cookiejar
import re
import threading
import time
import urllib.parse
import urllib.request

HOST = "https://www.work24.go.kr"
SEARCH_URL = HOST + "/wk/a/b/1200/retriveDtlEmpSrchList.do"

# 기본 필터: 상용직(empTpGbcd=1, 사이트 기본값), 정보제공처 전체
BASE_PARAMS = {
    "resultCnt": "10", "currentPageNo": "1", "pageIndex": "1",
    "sortField": "DATE", "sortOrderBy": "DESC",
    "siteClcd": "all", "empTpGbcd": "1",
}

# 17개 시도 (사이트 지역 탭 순서, 2026-10 기준 광주·전남은 '전남광주' 12000으로 통합 표기)
SIDO = [
    ("11000", "서울"), ("26000", "부산"), ("27000", "대구"), ("28000", "인천"),
    ("30000", "대전"), ("31000", "울산"), ("36110", "세종"), ("41000", "경기"),
    ("43000", "충북"), ("44000", "충남"), ("12000", "전남광주"), ("52000", "전북"),
    ("47000", "경북"), ("48000", "경남"), ("50000", "제주"), ("51000", "강원"),
]

_COUNT_RE = re.compile(r"검색건수\s*(?:<[^>]+>\s*)*([\d,]+)")


MIN_INTERVAL = 0.1  # 요청 시작 간 최소 간격(초) 하한 — 병렬 조회 시에도 전역으로 적용


class Work24Client:
    """스레드 안전. 여러 스레드가 공유해도 요청 시작 간격은 interval 이상으로 유지된다."""

    def __init__(self, interval=0.5, timeout=40):
        self.interval = max(MIN_INTERVAL, interval)
        self.timeout = timeout
        self._lock = threading.Lock()
        self._next = 0.0
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.opener.addheaders = [
            ("User-Agent", "Mozilla/5.0 (job-counseling-tool; non-commercial)"),
            ("Accept-Encoding", "gzip"),
        ]

    def _throttle(self):
        with self._lock:
            now = time.monotonic()
            wait = self._next - now
            self._next = max(now, self._next) + self.interval
        if wait > 0:
            time.sleep(wait)

    def _post(self, url, data):
        body = urllib.parse.urlencode(data).encode()
        self._throttle()
        with self.opener.open(url, body, timeout=self.timeout) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
        return raw.decode("utf-8", "replace")

    def count(self, params, retries=3):
        """검색조건(params)에 해당하는 구인공고 건수. BASE_PARAMS 위에 덮어씀."""
        data = dict(BASE_PARAMS)
        data.update(params)
        for attempt in range(retries):
            try:
                m = _COUNT_RE.search(self._post(SEARCH_URL, data))
                if m:
                    return int(m.group(1).replace(",", ""))
            except Exception:
                if attempt == retries - 1:
                    raise
            time.sleep(2 * (attempt + 1))
        return None


