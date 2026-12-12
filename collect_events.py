#!/usr/bin/env python3
"""바까테 행사 수집기

공공 API 3곳에서 전국 행사를 모아 events.json 하나로 합칩니다.
  1) 서울시 문화행사 정보 (서울 열린데이터광장)  - SEOUL_API_KEY
  2) KOPIS 공연예술통합전산망 (전국 공연)        - KOPIS_API_KEY
  3) 한국관광공사 TourAPI 축제 (전국 축제·행사)   - TOUR_API_KEY (공공데이터포털 인증키)

키가 없는 소스는 건너뜁니다. 표준 라이브러리만 씁니다 (설치할 것 없음).

사용:
  SEOUL_API_KEY=... KOPIS_API_KEY=... TOUR_API_KEY=... python collect_events.py
  python collect_events.py --days 60 --out events.json --kopis-geo
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

UA = {"User-Agent": "bakkate-collector/1.0"}
TODAY = dt.date.today()


# ---------- 공통 ----------

def http_get(url, retries=3, timeout=20):  # noqa: D401
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", errors="replace")
        except Exception as e:  # 네트워크 오류는 잠깐 쉬고 재시도
            last = e
            time.sleep(1.5 * (i + 1))
    raise RuntimeError(f"요청 실패: {redact(url)} ({last})")


def redact(url):
    return re.sub(r"(service=|serviceKey=|:8088/)[^&/]+", r"\1***", url)


def ymd(s):
    """'2026.12.12', '20261212', '2026-12-12 00:00:00.0' -> '2026-12-12'"""
    if not s:
        return None
    d = re.sub(r"[^0-9]", "", str(s))[:8]
    if len(d) != 8:
        return None
    try:
        return dt.date(int(d[:4]), int(d[4:6]), int(d[6:8])).isoformat()
    except ValueError:
        return None


def to_float(v):
    try:
        f = float(str(v).strip())
        return f if f != 0 else None
    except (TypeError, ValueError):
        return None


def fix_latlng(a, b):
    """두 값 중 위도(33~39)와 경도(124~132)를 골라 (lat, lng)로 돌려줌.
    서울시 API는 LOT/LAT 이름이 실제 값과 뒤바뀐 경우가 있어 범위로 판별합니다."""
    a, b = to_float(a), to_float(b)
    if a is None or b is None:
        return None, None
    for lat, lng in ((a, b), (b, a)):
        if 33 <= lat <= 39 and 124 <= lng <= 132:
            return round(lat, 6), round(lng, 6)
    return None, None


CATEGORY_RULES = [
    ("팝업", ["팝업"]),
    ("파티", ["파티", "party", "디제잉", " dj ", "레이브", "클럽 "]),
    ("마켓", ["마켓", "장터", "플리", "바자회", "시장"]),
    ("러닝", ["러닝", "마라톤", "달리기", " 런 ", "런트립", "걷기"]),
    ("전시", ["전시", "미술", "갤러리", "사진전", "박람회"]),
    ("공연", ["공연", "콘서트", "뮤지컬", "연극", "국악", "클래식", "오페라", "무용", "대중음악", "서커스", "재즈", "독주", "음악"]),
    ("축제", ["축제", "페스티벌", "festival"]),
    ("체험", ["체험", "교육", "강좌", "클래스", "워크숍"]),
]


def guess_category(*texts):
    t = " " + " ".join(x for x in texts if x).lower() + " "
    for cat, words in CATEGORY_RULES:
        if any(w.lower() in t for w in words):
            return cat
    return "기타"


def event(**kw):
    base = dict(id=None, source=None, title=None, category="기타", start=None, end=None,
                place=None, address=None, region=None, lat=None, lng=None,
                is_free=None, price=None, image=None, url=None, attribution=None,
                time=None, description=None)
    base.update(kw)
    return base


# ---------- 1) 서울시 문화행사 정보 ----------

def fetch_seoul(key, start, end, page=1000):
    out, s = [], 1
    while True:
        url = f"http://openapi.seoul.go.kr:8088/{key}/json/culturalEventInfo/{s}/{s + page - 1}/"
        data = json.loads(http_get(url))
        body = data.get("culturalEventInfo")
        if not body:
            msg = data.get("RESULT", {}).get("MESSAGE", "응답 형식 오류")
            if s == 1:
                raise RuntimeError(f"서울시 API: {msg}")
            break
        rows = body.get("row", [])
        out.extend(parse_seoul_rows(rows, start, end))
        total = int(body.get("list_total_count", 0))
        s += page
        if s > total or not rows:
            break
    return out


def parse_seoul_rows(rows, start, end):
    out = []
    for r in rows:
        st, en = ymd(r.get("STRTDATE")), ymd(r.get("END_DATE"))
        if not overlaps(st, en, start, end):
            continue
        lat, lng = fix_latlng(r.get("LOT"), r.get("LAT"))
        free = (r.get("IS_FREE") or "").strip()
        out.append(event(
            id="seoul-" + re.sub(r"\W+", "", (r.get("TITLE") or "") + (st or ""))[:60],
            source="서울시",
            title=(r.get("TITLE") or "").strip(),
            category=guess_category(r.get("CODENAME"), r.get("TITLE")),
            start=st, end=en,
            place=(r.get("PLACE") or "").strip() or None,
            region=("서울 " + r["GUNAME"]) if r.get("GUNAME") else "서울",
            lat=lat, lng=lng,
            is_free=True if free == "무료" else False if free == "유료" else None,
            price=(r.get("USE_FEE") or "").strip() or None,
            image=r.get("MAIN_IMG") or None,
            url=r.get("HMPG_ADDR") or r.get("ORG_LINK") or None,
            attribution="출처: 서울특별시 서울문화포털 (서울 열린데이터광장)",
        ))
    return out


# ---------- 2) KOPIS 공연예술통합전산망 ----------

KOPIS = "http://www.kopis.or.kr/openApi/restful"


def fetch_kopis(key, start, end, geo=False, rows=100, max_pages=200):
    out, page = [], 1
    while page <= max_pages:
        q = urllib.parse.urlencode({"service": key, "stdate": start.strftime("%Y%m%d"),
                                    "eddate": end.strftime("%Y%m%d"), "cpage": page, "rows": rows})
        items = parse_kopis_list(http_get(f"{KOPIS}/pblprfr?{q}"))
        if not items:
            break
        out.extend(items)
        if len(items) < rows:
            break
        page += 1
        time.sleep(0.2)
    if geo:
        add_kopis_geo(key, out)
    return out


def parse_kopis_list(xml_text):
    root = ET.fromstring(xml_text)
    out = []
    for db in root.findall("db"):
        g = lambda tag: (db.findtext(tag) or "").strip() or None
        mid = g("mt20id")
        out.append(event(
            id="kopis-" + (mid or ""),
            source="KOPIS",
            title=g("prfnm"),
            category=guess_category(g("genrenm"), g("prfnm")) if guess_category(g("genrenm"), g("prfnm")) != "기타" else "공연",
            start=ymd(g("prfpdfrom")), end=ymd(g("prfpdto")),
            place=g("fcltynm"), region=g("area"),
            image=g("poster"),
            url=f"https://www.kopis.or.kr/por/db/pblprfr/pblprfrView.do?menuId=MNU_00020&mt20Id={mid}" if mid else None,
            attribution="출처: 예술경영지원센터 공연예술통합전산망(KOPIS)",
            genre=g("genrenm"),
            _kopis_id=mid,
        ))
    return out


def add_kopis_geo(key, events, workers=8):
    """공연 상세(시간·가격·줄거리·예매처) -> 공연시설 위도·경도. 여러 개를 동시에 불러 빠르게 처리."""
    from concurrent.futures import ThreadPoolExecutor
    targets = [e for e in events if e.get("_kopis_id")]

    def detail(e):
        try:
            d = ET.fromstring(http_get(f"{KOPIS}/pblprfr/{e['_kopis_id']}?service={key}", retries=2, timeout=15)).find("db")
        except Exception as ex:
            return e, None, str(ex)
        return e, d, None

    facilities = {}
    done = 0
    with ThreadPoolExecutor(workers) as pool:
        for e, d, err in pool.map(detail, targets):
            done += 1
            if done % 200 == 0:
                print(f"  KOPIS 상세 {done}/{len(targets)}", flush=True)
            if d is None:
                continue
            g = lambda tag: (d.findtext(tag) or "").strip() or None
            e["price"] = g("pcseguidance")
            if e["price"]:
                e["is_free"] = "무료" in e["price"] and not re.search(r"\d{1,3},?\d{3}원", e["price"])
            e["time"] = g("dtguidance")
            e["age"] = g("prfage")
            e["host"] = g("entrpsnmH") or g("entrpsnmP") or g("entrpsnm")
            e["description"] = clean_html(g("sty"))
            rel = [(r.findtext("relatenm") or "", r.findtext("relateurl") or "") for r in d.findall("relates/relate")]
            rel = [(n.strip(), u.strip()) for n, u in rel if u.strip().startswith("http")]
            if rel:
                e["url"] = rel[0][1]
                e["booking"] = [{"name": n or "예매처", "url": u} for n, u in rel[:4]]
            fid = g("mt10id")
            if fid:
                e["_fid"] = fid
                facilities.setdefault(fid, None)

    def facility(fid):
        try:
            f = ET.fromstring(http_get(f"{KOPIS}/prfplc/{fid}?service={key}", retries=2, timeout=15)).find("db")
        except Exception:
            return fid, None
        if f is None:
            return fid, None
        return fid, (*fix_latlng(f.findtext("la"), f.findtext("lo")), (f.findtext("adres") or "").strip() or None, (f.findtext("telno") or "").strip() or None)

    with ThreadPoolExecutor(workers) as pool:
        for fid, info in pool.map(facility, list(facilities)):
            facilities[fid] = info
    print(f"  KOPIS 공연장 {len(facilities)}곳 위치 확인", flush=True)
    for e in targets:
        info = facilities.get(e.pop("_fid", None))
        if info:
            e["lat"], e["lng"], e["address"], tel = info
            e["tel"] = e.get("tel") or tel


# ---------- 3) 한국관광공사 TourAPI 축제 ----------

TOUR_BASE = "https://apis.data.go.kr/B551011/KorService2"
TOUR = TOUR_BASE + "/searchFestival2"


def fetch_tour(key, start, end, rows=100, max_pages=100):
    out, page = [], 1
    while page <= max_pages:
        q = urllib.parse.urlencode({"MobileOS": "ETC", "MobileApp": "bakkate", "_type": "json",
                                    "eventStartDate": start.strftime("%Y%m%d"), "eventEndDate": end.strftime("%Y%m%d"),
                                    "numOfRows": rows, "pageNo": page, "arrange": "C"})
        # 공공데이터포털 키는 이미 인코딩된 형태일 수 있어 직접 붙임
        # Encoding 키(%가 들어 있음)는 그대로, Decoding 키는 인코딩해서 붙임
        data = json.loads(http_get(f"{TOUR}?serviceKey={tour_key(key)}&{q}"))
        items, total = parse_tour(data)
        out.extend(items)
        if page * rows >= total or not items:
            break
        page += 1
        time.sleep(0.2)
    add_tour_details(key, out)
    return out


def tour_key(key):
    # Encoding 키(%가 들어 있음)는 그대로, Decoding 키는 인코딩해서 붙임
    return key if "%" in key else urllib.parse.quote(key, safe="")


def clean_html(v):
    """TourAPI 글에 섞인 <br>, 링크 태그 등을 정리해 일반 글로 바꿈"""
    import html as _h
    if not v:
        return None
    v = re.sub(r"(?i)<br\s*/?>", "\n", str(v))
    v = re.sub(r"<[^>]+>", "", v)
    v = _h.unescape(v)
    v = re.sub(r"[ \t]+", " ", v)
    v = re.sub(r"\n\s*\n+", "\n", v).strip()
    return v or None


def first_link(v):
    m = re.search(r'href=["\']?(https?://[^"\' >]+)', str(v or "")) or re.search(r"(https?://[^\s<\"']+)", str(v or ""))
    return m.group(1) if m else None


def tour_item(data):
    items = ((data.get("response") or {}).get("body") or {}).get("items") or {}
    it = items.get("item") if isinstance(items, dict) else None
    if isinstance(it, list):
        it = it[0] if it else None
    return it or {}


def add_tour_details(key, events):
    """행사마다 소개글·시간·요금·주최·문의·홈페이지를 채움 (행사당 2번 호출)"""
    base = {"MobileOS": "ETC", "MobileApp": "bakkate", "_type": "json"}
    for e in events:
        cid = e.get("_tour_id")
        if not cid:
            continue
        try:
            q = urllib.parse.urlencode({**base, "contentId": cid})
            c = tour_item(json.loads(http_get(f"{TOUR_BASE}/detailCommon2?serviceKey={tour_key(key)}&{q}")))
            q = urllib.parse.urlencode({**base, "contentId": cid, "contentTypeId": 15})
            d = tour_item(json.loads(http_get(f"{TOUR_BASE}/detailIntro2?serviceKey={tour_key(key)}&{q}")))
        except Exception as ex:
            print(f"  관광공사 상세 건너뜀 {cid}: {ex}", file=sys.stderr)
            continue
        e["description"] = clean_html(c.get("overview"))
        e["time"] = clean_html(d.get("playtime"))
        fee = clean_html(d.get("usetimefestival"))
        if fee:
            e["price"] = fee
            e["is_free"] = True if re.fullmatch(r"(무료|무료입장|무료 관람|무료\s*\(.*\))", fee) else (False if re.search(r"\d", fee) else None)
        e["place"] = clean_html(d.get("eventplace")) or e.get("place")
        e["program"] = clean_html(d.get("program"))
        e["host"] = clean_html(d.get("sponsor1"))
        e["tel"] = clean_html(d.get("sponsor1tel")) or clean_html(c.get("tel"))
        e["age"] = clean_html(d.get("agelimit"))
        e["url"] = first_link(d.get("eventhomepage")) or first_link(c.get("homepage"))
        time.sleep(0.1)


def parse_tour(data):
    body = (data.get("response") or {}).get("body") or {}
    items = (body.get("items") or {})
    items = items.get("item", []) if isinstance(items, dict) else []
    if isinstance(items, dict):
        items = [items]
    out = []
    for it in items:
        lat, lng = fix_latlng(it.get("mapy"), it.get("mapx"))
        out.append(event(
            id="tour-" + str(it.get("contentid", "")),
            source="한국관광공사",
            title=(it.get("title") or "").strip(),
            category=guess_category(it.get("title")) if guess_category(it.get("title")) != "기타" else "축제",
            start=ymd(it.get("eventstartdate")), end=ymd(it.get("eventenddate")),
            address=(it.get("addr1") or "").strip() or None,
            region=((it.get("addr1") or "").split(" ")[0] or None),
            lat=lat, lng=lng,
            image=it.get("firstimage") or None,
            attribution="출처: 한국관광공사 (TourAPI)",
            _tour_id=str(it.get("contentid") or "") or None,
        ))
    return out, int(body.get("totalCount") or 0)


# ---------- 4) 직접 등록 (구글 시트 '공개용' 탭, 승인된 행만) ----------

def fetch_sheet(csv_url, start, end):
    import csv, io
    rows = list(csv.DictReader(io.StringIO(http_get(csv_url))))
    return parse_sheet_rows(rows, start, end)


def parse_sheet_rows(rows, start, end):
    out = []
    for r in rows:
        g = lambda k: (r.get(k) or "").strip() or None
        st, en = ymd(g("시작일")), ymd(g("종료일")) or ymd(g("시작일"))
        if not g("행사 이름") or not overlaps(st, en, start, end):
            continue
        fee = g("입장료")
        out.append(event(
            id="user-" + (g("접수 번호") or ""),
            source="직접 등록",
            title=g("행사 이름"),
            category=g("종류") or "기타",
            start=st, end=en,
            place=g("장소"), address=g("장소"),
            region=(g("장소") or "").split(" ")[0] or None,
            is_free=True if fee == "무료" else False if fee == "유료" else None,
            price=g("가격"), image=g("포스터 링크"),
            time=g("시간"), description=g("소개"),
        ))
    return out


# ---------- 합치기 ----------

def overlaps(st, en, start, end):
    if not st:
        return False
    s = dt.date.fromisoformat(st)
    e = dt.date.fromisoformat(en) if en else s
    return s <= end and e >= start


def norm_key(e):
    t = re.sub(r"^\s*\[[^\]]{1,10}\]", "", (e["title"] or "").lower())  # KOPIS의 [서울] 같은 머리말
    t = re.sub(r"[\s\[\]()<>〈〉《》「」'\"·\-_:]", "", t)
    return (t, e["start"])


# ---------- 핫한 행사만 남기기 ----------
# 목표: 성수 팝업, 파티, 플리마켓, 인디·대중음악 공연처럼 사람들이 일부러 찾아가는 행사.
# 구립·시립 정기공연, 강좌, 어린이 행사, 지역 예술단 공연은 뺌.
PUBLIC_RE = re.compile(
    r"구립|시립|군립|도립|구청|시청|군청|도청|문화원|시민회관|군민회관|구민회관|도서관|복지관|주민센터|평생학습|"
    r"교육청|우리 아이|아이와|가족|패밀리|예술단|합창단|교향악단|관현악단|국악단|어린이|유아|키즈|동요|인형극|아동|청소년|학생|초등|어르신|노인|실버|"
    r"강좌|교실|교육|아카데미|수업|세미나|포럼|설명회|정기연주|정기공연|발표회|성가|찬양|교회|성당|"
    r"송년음악회|신년음악회|경연|콩쿠르|독주회|독창회|리사이틀|협회|연합회|동호회|기념식|시상식|북큐레이션|소장품|상설")
HOT_RE = re.compile(
    r"팝업|pop.?up|플리|플ea|마켓|market|야시장|파티|party|클럽|club|dj|레이브|rave|디제잉|"
    r"인디|밴드|band|내한|단독|콘서트|concert|라이브|live|쇼케이스|팬미팅|페스티벌|festival|페스타|"
    r"힙합|hip.?hop|재즈|jazz|r&b|edm|일렉|록|rock|스탠드업|코미디|미디어아트|몰입형|크리스마스|불꽃|빛초롱|"
    r"러닝|런트립|마라톤", re.I)
HOT_VENUE_RE = re.compile(
    r"롤링홀|웨스트브릿지|벨로주|무신사|원더로크|예스24|YES24|명화라이브|블루스퀘어|KSPO|올림픽|핸드볼|고척|"
    r"LG아트센터|LG SIGNATURE|코엑스|DDP|동대문디자인|성수|홍대|연남|합정|망원|이태원|한남|을지로|익선|"
    r"노들섬|한강|그라운드시소|디뮤지엄|피크닉|아모레|리움|샤롯데|충무아트|유니플렉스|대학로|"
    r"클럽|라운지|바이닐|무브홀|드림홀|프리즘홀|구름아래|스트레인지프룻|생기스튜디오", re.I)
HOT_GENRES = {"대중음악"}
STAGE_GENRES = {"뮤지컬", "연극", "서커스/마술"}
BIG_CITIES = ("서울", "부산", "인천", "대구", "대전", "광주", "경기")


def is_hot(e):
    if e.get("source") == "직접 등록":
        return True
    title = e.get("title") or ""
    where = " ".join(x for x in (e.get("place"), e.get("host"), e.get("address")) if x)
    if PUBLIC_RE.search(title) or PUBLIC_RE.search(where):
        return False
    region = (e.get("region") or e.get("address") or "")
    big = region.startswith(BIG_CITIES)
    hot_title = bool(HOT_RE.search(title))
    hot_venue = bool(HOT_VENUE_RE.search(where))
    cat = e.get("category")
    if cat in ("팝업", "마켓", "파티"):
        return True
    if e.get("source") == "KOPIS":
        genre = e.get("genre") or ""
        if genre in HOT_GENRES or (not genre and cat == "공연" and hot_title):
            return True
        if genre in STAGE_GENRES or not genre:
            return big and (hot_venue or hot_title)
        return hot_venue and hot_title  # 클래식·국악·무용은 유명 장소 + 핫한 제목일 때만
    if cat == "축제":
        return big or hot_title
    return hot_title or hot_venue



def merge(all_events):
    """같은 행사(제목+시작일)가 여러 소스에 있으면 하나로 합치고 빈 칸을 채움."""
    by_key = {}
    for e in all_events:
        if not e.get("title") or not e.get("start"):
            continue
        k = norm_key(e)
        if k not in by_key:
            by_key[k] = e
            continue
        keep = by_key[k]
        for f, v in e.items():
            if keep.get(f) in (None, "") and v not in (None, ""):
                keep[f] = v
        keep.setdefault("also_in", []).append(e["source"])
    out = list(by_key.values())
    for e in out:  # 앱 주소가 https라서 http 그림은 막힘 → https로 바꿈
        if (e.get("image") or "").startswith("http://"):
            e["image"] = "https://" + e["image"][7:]
    for e in out:
        e.pop("_kopis_id", None)
        e.pop("_tour_id", None)
    out.sort(key=lambda e: (e["start"], e["title"]))
    return out


def refresh_sheet_only(a):
    url = os.environ.get("SHEET_CSV_URL", "").strip()
    if not url:
        print("SHEET_CSV_URL 없음 - 건너뜀")
        return 0
    try:
        payload = json.load(open(a.out, encoding="utf-8"))
    except Exception:
        print("기존 events.json이 없어 건너뜀")
        return 0
    start, end = TODAY, TODAY + dt.timedelta(days=a.days)
    fresh = fetch_sheet(url, start, end)
    others = [e for e in payload.get("events", []) if e.get("source") != "직접 등록"]
    events = merge(fresh + others)
    payload.update(events=events, count=len(events))
    payload.setdefault("sources", {})["직접 등록"] = f"{len(fresh)}건"
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    print(f"직접 등록 {len(fresh)}건 반영, 전체 {len(events)}건")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="바까테 전국 행사 수집기")
    ap.add_argument("--days", type=int, default=60, help="오늘부터 며칠 뒤까지 모을지 (기본 60)")
    ap.add_argument("--out", default="events.json")
    ap.add_argument("--kopis-geo", action="store_true", help="KOPIS 공연의 위치·가격까지 가져오기 (호출 많음)")
    ap.add_argument("--only-sheet", action="store_true", help="기존 파일은 두고 주최자 직접 등록 행사만 새로 반영 (매시간용)")
    a = ap.parse_args(argv)
    if a.only_sheet:
        return refresh_sheet_only(a)

    start, end = TODAY, TODAY + dt.timedelta(days=a.days)
    keys = {k: os.environ.get(k, "").strip() for k in ("SEOUL_API_KEY", "KOPIS_API_KEY", "TOUR_API_KEY", "SHEET_CSV_URL")}
    jobs = [("서울시", "SEOUL_API_KEY", lambda k: fetch_seoul(k, start, end)),
            ("KOPIS", "KOPIS_API_KEY", lambda k: fetch_kopis(k, start, end, geo=a.kopis_geo)),
            ("한국관광공사", "TOUR_API_KEY", lambda k: fetch_tour(k, start, end)),
            ("직접 등록", "SHEET_CSV_URL", lambda u: fetch_sheet(u, start, end))]

    collected, report = [], {}
    for name, env, fn in jobs:
        if not keys[env]:
            report[name] = "키 없음 - 건너뜀"
            continue
        if env != "SHEET_CSV_URL" and keys[env].lower().startswith("http"):
            report[name] = f"실패: {env}에 주소가 들어 있어요. 인증키 값만 넣어 주세요"
            continue
        print(f"{name} 모으는 중…", flush=True)
        try:
            got = fn(keys[env])
            collected.extend(got)
            report[name] = f"{len(got)}건"
        except Exception as ex:
            report[name] = f"실패: {ex}"

    collected.sort(key=lambda e: e["source"] != "직접 등록")
    events = merge(collected)
    payload = {"updated_at": dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="seconds"),
               "range": [start.isoformat(), end.isoformat()],
               "sources": report, "count": len(events), "events": events}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)

    for k, v in report.items():
        print(f"{k}: {v}")
    print(f"합친 뒤 {len(events)}건 -> {a.out}")
    return 0 if events or not any(keys.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
