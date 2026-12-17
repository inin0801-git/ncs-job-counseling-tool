"""① 지역 구인특성: 조회할 특성항목·지역 정의와 산출 규칙."""
import json
import os

from w24_client import SIDO

# 누적 구간: (하한, 표시명). 쿼리는 '하한 이상', 구간값 = 본 쿼리 − 다음 구간 쿼리
SAL_BINS = {
    "M": ("월급", "만원", [(1, "250만원 미만"), (250, "250~300만원 미만"),
                        (300, "300~400만원 미만"), (400, "400만원 이상")]),
    "Y": ("연봉", "만원", [(1, "3,000만원 미만"), (3000, "3,000~4,000만원 미만"),
                        (4000, "4,000~5,000만원 미만"), (5000, "5,000만원 이상")]),
}
# 경력 구간: 공고 최소경력(개월) '이상' 누적쿼리 후 차감
CAREER_BINS = [(0, "경력 3년 미만"), (36, "경력 3~5년 미만"), (60, "경력 5년 이상")]

FOREIGN_MAIN = [("01", "영어"), ("02", "일어"), ("07", "중국어")]
FOREIGN_OTHER = ("09 05 40 39 10 16 03 04 08 11 18 06 12 13 14 15 17 19 20 21 22 23 24 25 26 27 28 "
                 "29 30 31 32 33 34 35 36 37 38 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 "
                 "58 59 60 61 62 63 64 65 66 67 68 69 70 71").split()
BENEFITS = [("02", "통근버스"), ("01", "기숙사"), ("11", "차량유지비"), ("12", "교육비 지원"),
            ("13", "자녀 학자금 지원"), ("06", "주택자금 지원"), ("10", "직원대출 제도"),
            ("14", "모성보호시설"), ("09", "기타")]
# 정보제공처 상위 5 (2026-10-18 전국·상용직 건수 기준). 월 1회 재산정 권장
SOURCES_TOP5 = [("WORK", "고용24"), ("CSI", "사람인"), ("CJK", "잡코리아"),
                ("CWT", "원티드"), ("CIN", "인크루트")]


# 직종 분류는 2026년 10월 고용24 기준으로 고정 (자동 갱신 없음). 지역 코드(w24_client.SIDO)도 같은 기준.
# 고용24가 분류를 바꾸면 조회 오류·누락이 생길 수 있음
CODES_ASOF = "2026년 10월"
JOBS_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                         "data", "jobs_202610.json")


class JobCodes:
    """고정 직종 코드 파일. build_items()에 고용24 클라이언트 대신 넘긴다."""

    def __init__(self, path=JOBS_FILE):
        with open(path, encoding="utf-8") as f:
            self.data = json.load(f)["codes"]

    def jobs(self, super_cd):
        return [tuple(x) for x in self.data.get(super_cd, [])]


def build_items(client):
    """특성항목 목록.

    각 항목: group, id, name, params, calc, ref, unit, show, stage, note
      calc='direct' 쿼리값 그대로 / 'diff' 쿼리값 − ref 항목 쿼리값 /
      'ratio' 쿼리값 ÷ ref 항목 쿼리값(%) — ref 없으면 diff는 쿼리값 그대로
      show=False 는 분모 등 계산용(통계표 미표시)
      stage=1 먼저 조회해 바로 표시(직종 외 특성 + 1차 직종) / 2 이어서 조회(2차 직종 비율과 분모)
    """
    items = []

    def add(group, iid, name, params, calc="direct", ref=None, unit="건", show=True,
            stage=1, note=""):
        items.append(dict(group=group, id=iid, name=name, params=params, calc=calc, ref=ref,
                          unit=unit, show=show, stage=stage, note=note))

    def add_cum(group, prefix, rows, base, note):
        """rows=[(하한, 이름, 하한파라미터 dict)] → 누적-차감 구간."""
        ids = [f"{prefix}_{i + 1}" for i in range(len(rows))]
        for i, (lo, nm, p) in enumerate(rows):
            nxt = ids[i + 1] if i + 1 < len(ids) else None
            add(group, ids[i], nm, {**base, **p}, calc="diff", ref=nxt,
                note=f"{note} {lo:,} 이상 누적쿼리" + (f" − 다음 구간" if nxt else ""))

    add("전체", "ALL", "전체(상용직)", {}, note="기본 필터 empTpGbcd=1")

    level1 = client.jobs("0")
    for cd, nm in level1:
        add("직종(1차)", f"OCC_{cd}", nm, {"occupation": cd})
    # 2차는 고용24 자체공고 기준 비율(1차 내 구성비). 외부 출처는 2차가 1차 단위로 뭉쳐 매핑돼 중복 집계됨
    for cd1, nm1 in level1:
        add("직종(1차·고용24)", f"OCCW_{cd1}", f"{nm1} (고용24)",
            {"occupation": cd1, "siteClcd": "WORK"}, show=False, stage=2, note="2차 비율 분모")
        for cd, nm in client.jobs(cd1):
            add("직종(2차)", f"OCC_{cd}", nm, {"occupation": cd, "siteClcd": "WORK"},
                calc="ratio", ref=f"OCCW_{cd1}", unit="%", stage=2,
                note=f"상위: {nm1} / 고용24 자체공고 기준, 1차 대비 비율(복수 직종 공고로 합계 100% 초과 가능)")

    add("경력", "CAR_N", "신입", {"careerTypes": "N"}, note="신입·경력 동시 허용 공고는 중복")
    add("경력", "CAR_E", "경력", {"careerTypes": "E"})
    add("경력", "CAR_Z", "관계없음", {"careerTypes": "Z"})
    add_cum("경력구간", "CARY",
            [(lo, nm, {"careerFrom": str(lo)}) for lo, nm in CAREER_BINS],
            {"careerTypes": "E"}, "최소경력(개월)")

    add("학력", "EDU_1", "초대졸(2~3년제) 이하", {"academicGbn": "01,02,03,04"},
        note="중졸이하·고졸·초대졸 OR, 학력무관 공고 제외")
    add("학력", "EDU_2", "대졸(4년)", {"academicGbn": "05"})
    add("학력", "EDU_3", "대학원졸(석·박사)", {"academicGbn": "06,07"})

    for cd, nm in FOREIGN_MAIN:
        add("외국어", f"LANG_{cd}", nm, {"foriegn": cd}, note="파라미터명 철자 'foriegn'(사이트 원문)")
    add("외국어", "LANG_ETC", "기타 외국어", {"foriegn": ",".join(FOREIGN_OTHER)},
        note=f"영·일·중 외 {len(FOREIGN_OTHER)}개 언어 OR")

    add("고용형태", "EMP_REG", "정규직(기간의 정함이 없는 근로계약)", {"employGbn": "10,11"},
        note="시간(선택)제 포함")
    add("고용형태", "EMP_CON", "계약직(기간의 정함이 있는 근로계약)", {"employGbn": "20,21"},
        note="시간(선택)제 포함, 파견 제외")

    for gbn, (tp, unit, bins) in SAL_BINS.items():
        add_cum(f"희망임금({tp})", f"SAL_{gbn}",
                [(lo, f"{tp} {nm}", {"minPay": str(lo)}) for lo, nm in bins],
                {"payGbn": gbn}, f"하한액({unit})")

    add("기업형태", "ENT_01", "대기업", {"enterPriseGbn": "01"})
    add("기업형태", "ENT_20", "중견기업", {"enterPriseGbn": "20"})
    add("기업형태", "ENT_04", "공무원/공기업/공공기관", {"enterPriseGbn": "04"})
    add("기업형태", "ENT_05", "외국계기업", {"enterPriseGbn": "05"})

    add("근무특성", "WRK_SHIFT", "교대근무 가능", {"shsyWorkSecd": "Y"})
    add("근무특성", "WRK_HOME", "재택근무", {"tlmgYn": "Y"})

    add("복리후생", "BEN_MEAL", "식사(비) 제공", {"mealOfferClcd": "1,2,3,5"},
        note="1식·2식·3식·중식비지급 중 하나라도 해당(OR)")
    for cd, nm in BENEFITS:
        add("복리후생", f"BEN_{cd}", nm, {"benefitGbn": cd})

    for cd, nm in SOURCES_TOP5:
        add("정보제공처", f"SRC_{cd}", nm, {"siteClcd": cd}, note="정보제공처 간 배타적")
    return items


def compute(items, q):
    """쿼리 원값 q{id: 건수} → 표시값 {id: 값}."""
    out = {}
    for it in items:
        v = q.get(it["id"])
        if v is None:
            out[it["id"]] = None
        elif it["calc"] == "diff" and it["ref"]:
            r = q.get(it["ref"])
            out[it["id"]] = None if r is None else v - r
        elif it["calc"] == "ratio":
            d = q.get(it["ref"])
            out[it["id"]] = round(100 * v / d, 1) if d else None
        else:
            out[it["id"]] = v
    return out
