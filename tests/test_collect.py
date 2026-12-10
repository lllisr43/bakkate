import datetime as dt
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import collect_events as ce

S, E = dt.date(2026, 12, 11), dt.date(2027, 2, 9)

SEOUL = {"culturalEventInfo": {"list_total_count": 2, "RESULT": {"CODE": "INFO-000"}, "row": [
    {"CODENAME": "전시/미술", "GUNAME": "성동구", "TITLE": "겨울 사진전", "STRTDATE": "2026-12-01 00:00:00.0",
     "END_DATE": "2027-01-10 00:00:00.0", "PLACE": "성수 갤러리", "LOT": "127.04", "LAT": "37.54",
     "IS_FREE": "무료", "USE_FEE": "", "MAIN_IMG": "https://x/img.jpg", "HMPG_ADDR": "https://culture.seoul.go.kr/1"},
    {"CODENAME": "콘서트", "GUNAME": "종로구", "TITLE": "지난 공연", "STRTDATE": "2026-10-01 00:00:00.0",
     "END_DATE": "2026-10-02 00:00:00.0", "PLACE": "세종", "LOT": "37.57", "LAT": "126.97", "IS_FREE": "유료"}]}}

KOPIS_LIST = """<?xml version="1.0" encoding="UTF-8"?><dbs>
<db><mt20id>PF1</mt20id><prfnm>인디 밴드 공연</prfnm><prfpdfrom>2026.12.12</prfpdfrom><prfpdto>2026.12.12</prfpdto>
<fcltynm>뚝섬 소극장</fcltynm><poster>http://p/1.jpg</poster><area>서울특별시</area><genrenm>대중음악</genrenm></db>
<db><mt20id>PF2</mt20id><prfnm>[서울] 겨울 사진전</prfnm><prfpdfrom>2026.12.01</prfpdfrom><prfpdto>2027.01.10</prfpdto>
<fcltynm>성수 갤러리</fcltynm><area>서울특별시</area><genrenm>복합</genrenm></db>
</dbs>"""
KOPIS_DETAIL = "<dbs><db><mt10id>FC1</mt10id><pcseguidance>전석 20,000원</pcseguidance><dtguidance>토요일(19:30)</dtguidance><prfage>만 7세 이상</prfage><sty>밴드 &lt;b&gt;공연&lt;/b&gt;</sty><relates><relate><relatenm>NOL티켓</relatenm><relateurl>https://tickets.example/1</relateurl></relate></relates></db></dbs>"
KOPIS_FAC = "<dbs><db><la>37.547</la><lo>127.066</lo><adres>서울 성동구 어딘가</adres></db></dbs>"

TOUR = {"response": {"body": {"totalCount": 1, "items": {"item": [
    {"contentid": "999", "title": "부산 겨울 빛 축제", "addr1": "부산광역시 해운대구", "eventstartdate": "20261220",
     "eventenddate": "20270105", "mapx": "129.16", "mapy": "35.16", "firstimage": ""}]}}}}


SHEET_CSV = """접수 번호,행사 이름,종류,시작일,종료일,시간,장소,입장료,가격,소개,포스터 링크
20261211-0002,연남 크리스마스 마켓,마켓,2026-12-19,2026-12-20,12:00,서울 마포구 연남동,무료,,동네 셀러 마켓,
20261211-0003,끝난 행사,마켓,2026-11-01,2026-11-01,,서울,무료,,,
"""


def fake_get(url, **kw):  # accepts retries/timeout
    if "openapi.seoul.go.kr" in url:
        return json.dumps(SEOUL)
    if "/prfplc/" in url:
        return KOPIS_FAC
    if "/pblprfr/PF" in url:
        return KOPIS_DETAIL
    if "/pblprfr?" in url:
        return KOPIS_LIST if "cpage=1&" in url else "<dbs></dbs>"
    if "searchFestival2" in url:
        return json.dumps(TOUR)
    if "detailCommon2" in url:
        return json.dumps({"response": {"body": {"items": {"item": [{"overview": "부산의 겨울 밤을 밝히는<br>빛 축제예요.", "homepage": '<a href="https://busan.example/light" target="_blank">홈페이지</a>', "tel": "051-000-0000"}]}}}})
    if "detailIntro2" in url:
        return json.dumps({"response": {"body": {"items": {"item": [{"playtime": "18:00~23:00", "usetimefestival": "무료", "sponsor1": "해운대구", "sponsor1tel": "051-111-1111", "eventplace": "해운대 해수욕장", "program": "점등식<br>버스킹", "agelimit": "전연령"}]}}}})
    if "output=csv" in url:
        return SHEET_CSV
    raise AssertionError(url)


def test_all():
    ce.http_get = fake_get
    ce.time.sleep = lambda s: None
    seoul = ce.fetch_seoul("K", S, E)
    assert len(seoul) == 1, seoul                      # 지난 공연은 기간 밖이라 제외
    assert (seoul[0]["lat"], seoul[0]["lng"]) == (37.54, 127.04)  # 뒤바뀐 위경도 바로잡기
    assert seoul[0]["category"] == "전시" and seoul[0]["is_free"] is True

    kopis = ce.fetch_kopis("K", S, E, geo=True)
    assert len(kopis) == 2 and kopis[0]["category"] == "공연"
    assert kopis[0]["lat"] == 37.547 and kopis[0]["price"] == "전석 20,000원" and kopis[0]["is_free"] is False
    assert kopis[0]["time"] == "토요일(19:30)" and kopis[0]["url"] == "https://tickets.example/1" and kopis[0]["booking"][0]["name"] == "NOL티켓"
    assert kopis[0]["description"] == "밴드 공연" and "_fid" not in kopis[0]

    tour = ce.fetch_tour("K", S, E)
    assert tour[0]["category"] == "축제" and tour[0]["region"] == "부산광역시" and tour[0]["lat"] == 35.16
    t0 = tour[0]
    assert t0["description"] == "부산의 겨울 밤을 밝히는\n빛 축제예요." and t0["time"] == "18:00~23:00", t0
    assert t0["is_free"] is True and t0["url"] == "https://busan.example/light" and t0["tel"] == "051-111-1111"
    assert t0["place"] == "해운대 해수욕장" and t0["program"] == "점등식\n버스킹" and t0["host"] == "해운대구"

    merged = ce.merge(seoul + kopis + tour)
    assert len(merged) == 3, [m["title"] for m in merged]   # 사진전 중복 합쳐짐
    photo = [m for m in merged if "사진전" in m["title"]][0]
    assert photo["source"] == "서울시" and photo["also_in"] == ["KOPIS"]
    assert all("_kopis_id" not in m for m in merged)

    # main 전체 흐름
    os.environ.update(SEOUL_API_KEY="a", KOPIS_API_KEY="b", TOUR_API_KEY="c",
                      SHEET_CSV_URL="https://docs.google.com/x/pub?gid=1&output=csv")
    out = os.path.join(tempfile.mkdtemp(), "events.json")
    ce.TODAY = S
    assert ce.main(["--out", out]) == 0
    data = json.load(open(out, encoding="utf-8"))
    assert data["count"] == 4 and set(data["sources"]) == {"서울시", "KOPIS", "한국관광공사", "직접 등록"}
    u = [e for e in data["events"] if e["source"] == "직접 등록"]
    assert len(u) == 1 and u[0]["category"] == "마켓" and u[0]["is_free"] is True and u[0]["time"] == "12:00"
    print("모든 테스트 통과:", data["sources"])


if __name__ == "__main__":
    test_all()
