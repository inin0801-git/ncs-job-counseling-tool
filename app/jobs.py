"""백그라운드 작업 관리 (목표시장 수집·NCS 분석처럼 오래 걸리는 일).

화면은 작업을 시작한 뒤 GET /api/job?id=... 로 진행 상태를 묻는다.
한 프로세스 안에서 같은 종류(kind)의 작업은 하나만 돌린다 (고용24 요청 순차 원칙).
"""
import threading
import time
import traceback
import uuid

_LOCK = threading.Lock()
_JOBS = {}


class Job:
    def __init__(self, kind):
        self.id = uuid.uuid4().hex[:12]
        self.kind = kind
        self.state = "queued"      # queued → running → done | error | cancelled
        self.stage = ""            # 지금 하는 일 (예: "목록 수집", "상세 수집", "분석")
        self.done = 0
        self.total = 0
        self.message = ""
        self.result = None
        self.error = None
        self.started = time.time()
        self.ended = None
        self.cancel = threading.Event()

    def progress(self, stage=None, done=None, total=None, message=None):
        if stage is not None:
            self.stage = stage
        if done is not None:
            self.done = done
        if total is not None:
            self.total = total
        if message is not None:
            self.message = message

    def to_dict(self, with_result=False):
        d = dict(id=self.id, kind=self.kind, state=self.state, stage=self.stage, done=self.done,
                 total=self.total, message=self.message, error=self.error,
                 elapsed=round((self.ended or time.time()) - self.started, 1))
        if with_result:
            d["result"] = self.result
        return d


def start(kind, fn):
    """fn(job) 를 새 스레드에서 실행. 같은 kind 가 돌고 있으면 (None, 그 작업)을 돌려준다."""
    with _LOCK:
        for j in _JOBS.values():
            if j.kind == kind and j.state in ("queued", "running"):
                return None, j
        job = Job(kind)
        _JOBS[job.id] = job

    def run():
        job.state = "running"
        try:
            job.result = fn(job)
            job.state = "cancelled" if job.cancel.is_set() else "done"
        except Exception as e:  # 작업 실패는 화면에 그대로 알린다
            job.state = "error"
            job.error = f"{type(e).__name__}: {e}"
            traceback.print_exc()
        finally:
            job.ended = time.time()

    threading.Thread(target=run, daemon=True, name=f"job-{kind}").start()
    return job, None


def get(job_id):
    return _JOBS.get(job_id)
