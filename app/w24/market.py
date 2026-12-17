"""② 목표 구직시장 수집: 필터 목록(고용24 자체공고) → 상세 페이지 순차 수집.

- 목록: 필터를 붙인 목록 요청 → 공고 목록(실패 때 재시도)
- 상세: 공고 상세 페이지 → w24_parser.parse_detail (접속 실패·파싱 실패 때 재시도)
- 간격: 요청 시작 간격 0.2초, 한 번에 한 요청
필터 매개변수: region, occupation, payGbn, minPay, careerTypes, academicGbn, employGbn.
"""
import re
import time
from datetime import datetime
from urllib.parse import parse_qs, urlparse

import requests
from bs4 import BeautifulSoup

from pacing import RequestPacer
from w24_parser import parse_detail

BASE = "https://www.work24.go.kr"
LIST_POST_URL = BASE + "/wk/a/b/1200/retriveDtlEmpSrchListInPost.do"
PAGE_SIZE = 50
LIST_RETRIES = 2
DETAIL_RETRIES = 2
CAP = 500                                   # 수집 상한
UA = "Mozilla/5.0 (job-counseling-tool; non-commercial)"

# 화면 필터 → 고용24 검색 매개변수 (허용 목록 밖의 키는 버린다)
FILTER_KEYS = {"region", "occupation", "payGbn", "minPay", "careerTypes", "academicGbn", "employGbn"}

_TOTAL_RE = re.compile(r"검색건수\s*([\d,]+)\s*건")

# 결과에 남길 상세 항목 (JOB_CONT 는 NCS 분석, VIEW_CNT 는 TOP10)
KEEP = ["POST_ID", "WANTED_ID", "SRC_URL", "JOB_TITLE", "COMP_NM", "OCC_NM", "REL_OCC", "SALARY", "CAREER", "EDU",
        "EMP_TYPE", "WORK_REG", "POST_DATE", "CLOSE_DATE", "VIEW_CNT", "COMP_SIZE", "IND_NM", "JOB_CONT",
        "PARSE_ST", "POST_ST", "ERR_TYPE"]


class BlockSignal(Exception):
    """403/429 — 차단으로 보이는 응답. 재시도 없이 수집을 멈춘다."""


def clean_filters(f):
    out = {}
    for k, v in (f or {}).items():
        if k in FILTER_KEYS and v not in (None, "", []):
            out[k] = ",".join(v) if isinstance(v, list) else str(v)
    return out


def build_body(filters, page_no, result_cnt=PAGE_SIZE):
    body = {"siteClcd": "WORK", "empTpGbcd": "1", "pageIndex": str(page_no), "currentPageNo": str(page_no),
            "resultCnt": str(result_cnt), "sortField": "DATE", "sortOrderBy": "DESC"}
    body.update(clean_filters(filters))
    return body


def new_session():
    s = requests.Session()
    s.headers.update({"User-Agent": UA})
    return s


# ---------- 목록 (목록 화면 값 몇 개 포함) ----------
def _clean_text(el):
    return " ".join(el.get_text(" ", strip=True).split()) if el is not None else ""


def parse_total_count(html):
    m = _TOTAL_RE.search(BeautifulSoup(html, "lxml").get_text(" ", strip=True))
    return int(m.group(1).replace(",", "")) if m else None


def parse_list_page(html):
    soup = BeautifulSoup(html, "lxml")
    rows, excluded, unparsed = [], [], 0
    for tr in soup.select("tr[id^=list]"):
        link = tr.select_one('a[href*="empDetailAuthView.do"]')
        if link is None:
            unparsed += 1
            continue
        href = link.get("href").replace("&amp;", "&")
        q = parse_qs(urlparse(href).query)
        href_type = (q.get("infoTypeCd") or [""])[0]
        href_id = (q.get("wantedAuthNo") or [""])[0]
        if not href_type or not href_id:
            unparsed += 1
            continue
        if href_type != "VALIDATION":
            excluded.append({"INFO_TYPE": href_type, "WANTED_ID": href_id})
            continue
        chk = tr.select_one("input[type=checkbox]")
        parts = (chk.get("value") or "").split("|") if chk else []
        if len(parts) < 4:
            unparsed += 1
            continue
        rows.append({
            "POST_ID": f"{parts[1]}_{parts[0]}", "WANTED_ID": parts[0], "INFO_TYPE": parts[1],
            "SRC_URL": BASE + href, "LIST_COMP_NM": parts[2], "LIST_JOB_TITLE": parts[3],
            "LIST_SALARY": _clean_text(tr.select_one("li.dollar span.item")),
            "LIST_REG": _clean_text(tr.select_one("li.site p")),
        })
    return {"rows": rows, "excluded": excluded, "unparsed": unparsed}


def fetch_list(session, filters, page_no, pacer):
    """→ html. 접속 오류·5xx 는 LIST_RETRIES 회 재시도, 403/429 는 BlockSignal."""
    last = ""
    for _ in range(LIST_RETRIES + 1):
        pacer.wait()
        try:
            r = session.post(LIST_POST_URL, data=build_body(filters, page_no), timeout=30)
        except requests.RequestException as e:
            last = f"{type(e).__name__}: {e}"
            continue
        if r.status_code in (403, 429):
            raise BlockSignal(f"HTTP {r.status_code} — 차단 신호로 보여 수집을 멈춥니다 (목록 {page_no}쪽)")
        if r.status_code >= 400:
            last = f"HTTP {r.status_code}"
            continue
        return r.text
    raise RuntimeError(f"목록 {page_no}쪽을 받지 못했습니다: {last}")


def preview(session, filters, pacer):
    """필터 결과 건수 = 목록 1쪽의 '검색건수' (요청 1회)."""
    html = fetch_list(session, filters, 1, pacer)
    return parse_total_count(html), parse_list_page(html)


# ---------- 상세 ----------
def fetch_detail(session, row, pacer):
    """상세 한 건: 접속 실패·파싱 FAIL 은 DETAIL_RETRIES 회 다시."""
    url = row["SRC_URL"]
    for attempt in range(DETAIL_RETRIES + 1):
        pacer.wait()
        try:
            r = session.get(url, timeout=30)
        except requests.RequestException as e:
            err = f"접속실패: {type(e).__name__}"
            continue
        if r.status_code in (403, 429):
            raise BlockSignal(f"HTTP {r.status_code} — 차단 신호로 보여 수집을 멈춥니다 (상세)")
        if r.status_code >= 400:
            err = f"HTTP {r.status_code}"
            continue
        d = parse_detail(r.text, row["WANTED_ID"], row["INFO_TYPE"], url)
        if d.get("PARSE_ST") == "FAIL" and attempt < DETAIL_RETRIES:
            continue
        out = {k: d.get(k, "") for k in KEEP}
        out["POST_ID"] = row["POST_ID"]
        out["SRC_URL"] = url
        out["JOB_TITLE"] = out["JOB_TITLE"] or row.get("LIST_JOB_TITLE", "")
        out["COMP_NM"] = out["COMP_NM"] or row.get("LIST_COMP_NM", "")
        return out
    return {"POST_ID": row["POST_ID"], "WANTED_ID": row["WANTED_ID"], "SRC_URL": url,
            "JOB_TITLE": row.get("LIST_JOB_TITLE", ""), "COMP_NM": row.get("LIST_COMP_NM", ""),
            "PARSE_ST": "", "POST_ST": "", "ERR_TYPE": err}


def collect(filters, job=None, cap=CAP, interval=0.2):
    """목록(필터) → 상세. job(jobs.Job)이 있으면 진행률·취소를 따른다. → 결과 dict."""
    t0 = time.time()
    s, pacer = new_session(), RequestPacer(interval)
    prog = (lambda **k: job.progress(**k)) if job else (lambda **k: None)
    cancelled = (lambda: job.cancel.is_set()) if job else (lambda: False)

    prog(stage="목록 수집", done=0, total=0, message="검색 결과 건수 확인 중")
    html = fetch_list(s, filters, 1, pacer)
    total = parse_total_count(html) or 0
    want = min(total, cap)
    rows, seen = [], set()
    page = 1
    while True:
        res = parse_list_page(html)
        for r in res["rows"]:
            if r["POST_ID"] not in seen and len(rows) < want:
                seen.add(r["POST_ID"])
                rows.append(r)
        prog(done=len(rows), total=want, message=f"목록 {page}쪽 · {len(rows)}/{want}건 (검색건수 {total}건)")
        n_page = len(res["rows"]) + len(res["excluded"]) + res["unparsed"]
        if len(rows) >= want or n_page < PAGE_SIZE or cancelled() or page >= (cap // PAGE_SIZE) + 5:
            break
        page += 1
        html = fetch_list(s, filters, page, pacer)
    t_list = time.time() - t0

    posts = []
    prog(stage="상세 수집", done=0, total=len(rows), message="")
    for i, r in enumerate(rows, 1):
        if cancelled():
            break
        posts.append(fetch_detail(s, r, pacer))
        if i % 5 == 0 or i == len(rows):
            prog(done=i, message=f"상세 {i}/{len(rows)}건")
    ok = [p for p in posts if p.get("PARSE_ST") == "SUCCESS"]
    return dict(
        filters=clean_filters(filters), total=total, cap=cap, listed=len(rows), collected=len(posts),
        ok=len(ok), stamp=datetime.now().strftime("%Y-%m-%d %H:%M"),
        seconds=dict(목록=round(t_list, 1), 상세=round(time.time() - t0 - t_list, 1)),
        requests=pacer.requests, posts=posts)
