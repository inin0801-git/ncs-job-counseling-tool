"""요청 속도 조절: 직전 요청을 시작한 뒤 최소 간격이 지나지 않았을 때만 그 차이만큼 쉰다.

- "요청 시작 시각 사이의 간격"이 MIN_REQUEST_INTERVAL_SEC 이상이 되도록만 보장한다.
  처리(응답+파싱)가 이미 간격을 넘겼으면 쉬지 않는다.
- 첫 요청은 기다리지 않는다. 재시도 요청도 같은 조절기를 거친다.
- ② 목표시장 목록 수집과 상세 수집이 같은 값을 쓴다.
"""
import time

# 0.2초. 응답+파싱이 평균 약 0.23초라 이 간격이 속도를 거의 좌우하지 않는다.
MIN_REQUEST_INTERVAL_SEC = 0.2


class RequestPacer:
    def __init__(self, min_interval=MIN_REQUEST_INTERVAL_SEC):
        self.min_interval = min_interval
        self.last_start = None
        self.requests = 0        # 보낸 요청 수 (수집 결과에 남김)

    def wait(self):
        """요청을 보내기 직전에 부른다. 필요하면 쉬고, 이번 요청의 시작 시각을 기록한다."""
        now = time.monotonic()
        if self.last_start is not None:
            remaining = self.min_interval - (now - self.last_start)
            if remaining > 0:
                time.sleep(remaining)
                now = time.monotonic()
        self.last_start = now
        self.requests += 1
