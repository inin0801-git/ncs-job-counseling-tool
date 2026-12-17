"""고용24 자체공고(VALIDATION 템플릿) 상세 페이지 파서.

민간연계(CJK/CIN/CSI/CWK 등) 템플릿은 범위 밖이다.

글 열은 고용24 화면에 보이는 그대로 저장한다: 화면의 줄바꿈(<br>·문단 경계·특수 줄바꿈 글자)은
글자 그대로의 ' \\n '(빈칸·역슬래시·n·빈칸)으로, 작성자 띄어쓰기(&nbsp; 등)는 개수 그대로 보통 빈칸으로 남긴다. 자세한 규칙은 _screen_text.
"""
import re
from bs4 import BeautifulSoup, CData, NavigableString

MSG_STR_RE = re.compile(r"var\s+msgStr\s*=\s*'([^']*)'")

LINE_SEP = " \\n "                # 줄 구분 표시: 빈칸 + 역슬래시 + n + 빈칸 (실제 줄바꿈 문자는 결과에 남기지 않는다)
_BR = "\x00"                      # 처리 중에만 쓰는 줄 구분 자리표
_BLOCK_TAGS = frozenset({"p", "div", "li", "ul", "ol", "tr", "table", "h1", "h2", "h3", "h4", "h5", "h6", "dl", "dt", "dd"})
_SPECIAL_BREAK_RE = re.compile("[\u2028\u2029\x85\x0b\x0c]")               # 특수 줄바꿈 글자 -> 줄 구분
_VISIBLE_SPACE_RE = re.compile("[\xa0\u3000\u2000-\u200a\u202f\u205f]")   # 화면에 빈칸으로 보이는 글자 -> 보통 빈칸, 개수 그대로
_INVISIBLE_RE = re.compile("[\u200b\u2060\ufeff]")                         # 안 보이는 글자 -> 지움
_CODE_WS_RE = re.compile(r"[ \t\r\n]+")                                     # HTML 코드 정렬용 공백 -> 화면처럼 한 칸(줄 앞뒤면 지움)


def _collect_text(el, skip=()) -> str:
    """el 안의 글을 화면 순서대로 모은다. <br>·문단 경계는 _BR, skip에 든 요소(같은 객체)는 뺀다."""
    buf = []

    def walk(node):
        for ch in node.children:
            if isinstance(ch, NavigableString):
                if type(ch) is NavigableString or isinstance(ch, CData):
                    buf.append(str(ch))
                continue
            if any(ch is s for s in skip) or ch.name in ("script", "style"):
                continue
            if ch.name == "br":
                buf.append(_BR)
            elif ch.name in _BLOCK_TAGS:
                buf.append(_BR)
                walk(ch)
                buf.append(_BR)
            else:
                walk(ch)

    walk(el)
    return "".join(buf)


def _clean_line(s: str) -> str:
    s = _INVISIBLE_RE.sub("", s)
    s = _CODE_WS_RE.sub(" ", s).strip(" ")   # 코드 정렬 공백: 글자 사이는 한 칸, 줄 앞뒤는 지움 (&nbsp; 등은 아직 남아 있음)
    s = _VISIBLE_SPACE_RE.sub(" ", s)          # 작성자 띄어쓰기 -> 보통 빈칸, 개수 그대로
    return s.rstrip(" ")                       # 줄 끝 빈칸은 화면에 보이지 않으므로 지움


def _lines_to_value(raw: str) -> str:
    """줄 단위 정리 후 빈 줄을 빼고 LINE_SEP로 잇는다. 값 전체 맨 앞·끝 빈칸은 지운다(둘째 줄부터의 들여쓰기는 유지)."""
    lines = [_clean_line(s) for s in _SPECIAL_BREAK_RE.sub(_BR, raw).split(_BR)]
    return LINE_SEP.join(s for s in lines if s.strip()).strip(" ")


def _screen_text(el, skip=()) -> str:
    """요소의 글을 고용24 화면에 보이는 그대로 한 줄 값으로 만든다.
    - <br>, 문단 경계(p·div·li 등), 특수 줄바꿈 글자(U+2028·U+2029·U+0085·세로탭·폼피드) -> ' \\n '
    - 빈 줄(빈칸만 있는 줄 포함)은 뺀다
    - HTML 코드 정렬용 일반 빈칸·탭·줄바꿈: 줄 앞뒤면 지우고, 글자 사이면 빈칸 한 칸
    - &nbsp;·전각 빈칸 등 보이는 빈칸 -> 보통 빈칸(개수 그대로), 폭 없는 공백·BOM 등 안 보이는 글자 -> 지움
    - 줄 끝 빈칸, 값 전체 맨 앞·끝 빈칸은 지운다
    예기치 않은 오류가 나면 수집이 멈추지 않도록 그 칸만 공백 한 칸으로 줄인 한 줄로 돌려준다."""
    if el is None:
        return ""
    try:
        return _lines_to_value(_collect_text(el, skip))
    except Exception:  # noqa: BLE001 — 안전장치: 이 칸만 이전 방식
        text = el.get_text(" ")
        for s in skip:
            text = text.replace(s.get_text(" "), "", 1)
        return re.sub(r"\s+", " ", text).strip()


def _clean_string(s: str) -> str:
    """속성 값처럼 HTML이 아닌 글자열에 같은 정리 규칙을 적용한다 (근무예정지 data-addr)."""
    try:
        return _lines_to_value(s or "")
    except Exception:  # noqa: BLE001
        return (s or "").strip()

# th[scope="row"] + 다음 td (도움말 툴팁 제거) 패턴
FIELDS_TH = {
    "POST_DATE": "채용공고 등록일시",
    "OCC_NM": "모집 직종",
    "REL_OCC": "관련 직종",
    "OCC_KEYWORD": "직종 키워드",
    "DISABLED_CNT": "장애인 채용 인원",
    "CAREER": "경력",
    "EDU": "학력",
    "CERT": "자격 면허",
    "MAJOR": "전공",
    "COMP_SKILL": "컴퓨터 활용 능력",
    "FOREIGN_LANG": "외국어 능력",
    "PREF_COND": "우대조건",
    "ETC_PREF": "기타 우대사항",
    "EMP_TYPE": "고용 형태",
    "RECR_CNT": "모집 인원",
    "SALARY": "임금 조건",
    "NEAR_STA": "인근 전철역",
    "WORK_HOUR": "근무 시간",
    "WORK_TYPE": "근무 형태",
    "INSURANCE": "사회보험",
    "RET_PAY": "퇴직급여",
    "EMP_PERMIT": "고용허가제",
}

# ul.corp_info_grp > li > em.tit 라벨 + 나머지 텍스트 패턴
FIELDS_CORP = {
    "COMP_NM": "기업명",
    "IND_NM": "업종",
    "COMP_SIZE": "기업규모",
    "SALES": "연매출액",
    "EMP_CNT": "근로자수",
    "FOUND_YEAR": "설립연도",
}

# strong.block.b1_sb 라벨 + (nextElementSibling 또는 부모의 나머지 텍스트) 패턴
FIELDS_LABEL_BLOCK = {
    "JOB_CONT": "직무내용",
    "CLOSE_DATE": "접수 마감일",
    "REQ_DOC": "제출 서류",
    "WELFARE_OTHR": "기타 복리후생",
}

# 고용24 자체공고 화면에는 라벨이 없는 값 — 항상 공란인 열.
ALWAYS_EMPTY = ["REP_NM", "CAPITAL", "BUSI_CONT", "COMP_ADDR"]

# 사이트 구조 변경·응답 손상을 알아채는 구조 anchor. 하나라도 걸리면 PARSE_ST = FAIL 처리한다.
# - CRITICAL_ANCHORS: 정상 화면이면 값이 절대 비지 않는 변수. 값이 비면 FAIL.
# - CRITICAL_LABELS : 정상 화면이면 기업정보 칸(ul.corp_info_grp)에 라벨이 반드시 있는 변수. 라벨이 없으면 FAIL.
#   라벨은 있는데 값만 빈 경우는 사이트가 실제로 비워 둔 것이므로 정상으로 받는다(값은 공란).
CRITICAL_ANCHORS = ["JOB_TITLE"]
CRITICAL_LABELS = {"COMP_NM": "기업명"}

ALL_COLUMNS = (
    ["WANTED_ID", "INFO_TYPE", "POST_ID", "SRC_URL"]
    + list(FIELDS_TH.keys())
    + list(FIELDS_CORP.keys())
    + list(FIELDS_LABEL_BLOCK.keys())
    + ALWAYS_EMPTY
    + [
        "JOB_TITLE", "HOMEPAGE", "WORK_REG", "SEL_METHOD", "WELFARE",
        "VIEW_CNT", "APPL_TOTAL_CNT", "APPL_AGENCY_CNT", "APPL_WORK24_CNT",
    ]
)


def _is_error_template(html: str) -> bool:
    return "history.back(" in html


def _classify_error(html: str):
    m = MSG_STR_RE.search(html)
    msg = m.group(1) if m else ""
    if "마감" in msg:
        post_st = "마감·삭제"           # "마감된 채용정보입니다.", "접수마감시간이 지난 채용공고입니다."
    elif "비공개" in msg:
        post_st = "비공개"              # "비공개로 설정된 정보입니다." (수집 오류가 아닌 공고 상태)
    else:
        post_st = "요청오류"
    return post_st, msg


def _clean_tooltip(el):
    if el is None:
        return ""
    for tip in el.select(".box_tooltip, .box_help-data"):
        tip.extract()
    return _screen_text(el)


# 같은 CSS 선택을 페이지당 한 번만 하려고, parse_detail이 아래 _index_* 함수로
# (텍스트, 요소) 목록을 한 번 만들어 라벨 조회 함수들에 넘긴다.
def _index_th(soup):
    return [(th.get_text(strip=True), th) for th in soup.select('th[scope="row"]')]


def _index_corp(soup):
    items = []
    for li in soup.select("ul.corp_info_grp li"):
        em = li.find("em", class_="tit")
        if em:
            items.append((em.get_text(strip=True), em, li))
    return items


def _index_text(soup, selector):
    return [(s.get_text(strip=True), s) for s in soup.select(selector)]


def _get_by_th(th_rows, label):
    for text, th in th_rows:
        if text.startswith(label):
            td = th.find_next_sibling(["td", "th"])
            return _clean_tooltip(td)
    return ""


def _get_corp_info(corp_rows, label):
    for text, em, li in corp_rows:
        if text == label:
            return _screen_text(li, skip=(em,))
    return ""


def _get_label_block(b1_rows, label):
    for text, s in b1_rows:
        if text == label:
            nxt = s.find_next_sibling()
            if nxt is not None and nxt.name != "button" and nxt.get_text(strip=True):
                return _screen_text(nxt)
            return _screen_text(s.parent, skip=(s,))
    return ""


def _get_job_title(soup):
    el = soup.select_one("strong.title")
    return _screen_text(el) if el else ""


def _get_homepage(soup):
    container = soup.select_one(".r_btn_area")
    if not container:
        return ""
    for a in container.select("a"):
        if "홈페이지" in a.get_text():
            href = (a.get("href") or "").strip()
            if href and href != "http://":
                return href
            return ""
    return ""


def _get_work_region(soup):
    # 화면의 '근무 예정지' 칸과 같은 주소가 '지도 보기' 버튼의 data-addr 에 있어 버튼 글이 섞이지 않게 여기서 읽는다
    el = soup.select_one("[data-addr]")
    return _clean_string(el.get("data-addr") or "") if el else ""


def _find_heading(t2_rows, text):
    for t, s in t2_rows:
        if t == text:
            return s
    return None


def _find_box_container(heading):
    """strong.block.t2_sb 바로 다음 형제, 또는 그 부모의 다음 형제 중
    emp_box_items를 포함하는 쪽을 찾는다. (전형방법/복리후생 vs 입사지원현황 구조 차이 대응)"""
    candidate = heading.find_next_sibling()
    if candidate is not None and candidate.select("ul.emp_box_items"):
        return candidate
    if heading.parent is not None:
        candidate2 = heading.parent.find_next_sibling()
        if candidate2 is not None and candidate2.select("ul.emp_box_items"):
            return candidate2
    return None


def _get_enabled_items(t2_rows, heading_text):
    heading = _find_heading(t2_rows, heading_text)
    if heading is None:
        return ""
    container = _find_box_container(heading)
    if container is None:
        return ""
    labels = []
    for li in container.select("ul.emp_box_items > li"):
        classes = li.get("class") or []
        if "disable" in classes:
            continue
        p = li.find("p")
        if p:
            labels.append(p.get_text(strip=True))
    return ",".join(labels)


def _get_view_count(soup):
    el = soup.select_one("span.count strong")
    return el.get_text(strip=True) if el else ""


def _get_applicant_stats(t2_rows):
    result = {"총 지원자 수": "", "취업알선기관 알선": "", "고용24 입사지원": ""}
    heading = _find_heading(t2_rows, "입사지원 현황")
    if heading is None:
        return result
    container = _find_box_container(heading)
    if container is None:
        return result
    for li in container.select("ul.emp_box_items > li"):
        label_el = li.select_one("p.b1_sb, div.b1_sb")
        value_el = li.select_one("strong.fs-20")
        if label_el is None:
            continue
        tooltip = label_el.select_one(".box_tooltip")
        label_text = label_el.get_text()
        if tooltip is not None:
            label_text = label_text.replace(tooltip.get_text(), "")
        label_text = re.sub(r"\s+", " ", label_text).strip()
        if label_text in result:
            result[label_text] = value_el.get_text(strip=True) if value_el else ""
    return result


def parse_detail(html: str, wanted_auth_no: str, info_type_cd: str, src_url: str) -> dict:
    """VALIDATION 상세 페이지 HTML 하나를 파싱해 변수 dict를 돌려준다.

    wanted_auth_no/info_type_cd/src_url은 요청할 때 이미 알고 있는 값이므로
    HTML에서 다시 뽑지 않고 그대로 사용한다 (식별정보 4개).
    """
    result = {
        "WANTED_ID": wanted_auth_no,
        "INFO_TYPE": info_type_cd,
        "POST_ID": f"{info_type_cd}_{wanted_auth_no}",
        "SRC_URL": src_url,
    }

    if _is_error_template(html):
        post_st, msg = _classify_error(html)
        result["POST_ST"] = post_st
        result["PARSE_ST"] = "SUCCESS"
        # 요청오류는 재시도 후에도 남으면 "요청오류: 응답 메시지" 형태로 ERR_TYPE에 남긴다.
        result["ERR_TYPE"] = f"요청오류: {msg}" if post_st == "요청오류" else ""
        for col in ALL_COLUMNS:
            if col not in result:
                result[col] = ""
        return result

    soup = BeautifulSoup(html, "lxml")

    th_rows = _index_th(soup)
    corp_rows = _index_corp(soup)
    b1_rows = _index_text(soup, "strong.block.b1_sb")
    t2_rows = _index_text(soup, "strong.block.t2_sb")

    for col, label in FIELDS_TH.items():
        result[col] = _get_by_th(th_rows, label)
    for col, label in FIELDS_CORP.items():
        result[col] = _get_corp_info(corp_rows, label)
    for col, label in FIELDS_LABEL_BLOCK.items():
        result[col] = _get_label_block(b1_rows, label)
    for col in ALWAYS_EMPTY:
        result[col] = ""

    result["JOB_TITLE"] = _get_job_title(soup)
    result["HOMEPAGE"] = _get_homepage(soup)
    result["WORK_REG"] = _get_work_region(soup)
    result["SEL_METHOD"] = _get_enabled_items(t2_rows, "전형방법")
    result["WELFARE"] = _get_enabled_items(t2_rows, "복리후생")
    result["VIEW_CNT"] = _get_view_count(soup)

    appl = _get_applicant_stats(t2_rows)
    result["APPL_TOTAL_CNT"] = appl["총 지원자 수"]
    result["APPL_AGENCY_CNT"] = appl["취업알선기관 알선"]
    result["APPL_WORK24_CNT"] = appl["고용24 입사지원"]

    corp_labels = {text for text, _em, _li in corp_rows}
    missing_anchors = [a for a in CRITICAL_ANCHORS if not result.get(a)]
    missing_anchors += [f"{col} 라벨" for col, label in CRITICAL_LABELS.items() if label not in corp_labels]
    if missing_anchors:
        result["PARSE_ST"] = "FAIL"
        result["POST_ST"] = ""
        result["ERR_TYPE"] = "구조 인식 실패: " + ",".join(missing_anchors) + " 못 찾음"
        for col in ALL_COLUMNS:
            if col not in result:
                result[col] = ""
    else:
        result["PARSE_ST"] = "SUCCESS"
        result["POST_ST"] = "정상"
        result["ERR_TYPE"] = ""

    return result
