# 바까테 행사 수집기

전국 행사를 매일 자동으로 모아 `docs/events.json` 하나로 만들어요. 앱은 이 파일 주소만 읽으면 돼요.
GitHub의 무료 기능(Actions + Pages)만 써서 서버 비용이 들지 않아요.

## 모으는 곳

| 소스 | 내용 | 키 발급 |
|---|---|---|
| 서울시 문화행사 정보 | 서울 공연·전시·축제·교육 (위치 포함) | data.seoul.go.kr 로그인 → 인증키 신청 |
| KOPIS | 전국 공연 (연극·뮤지컬·콘서트 등) | kopis.or.kr → OpenAPI → 서비스키 신청 |
| 한국관광공사 TourAPI | 전국 축제·행사 (위치 포함) | data.go.kr에서 "한국관광공사_국문 관광정보 서비스" 활용신청 |
| 직접 등록 | 주최자가 앱에서 올린 행사 중 '승인'한 것 | 아래 "주최자 등록 받기" 참고 |

키가 없는 소스는 자동으로 건너뛰어요. 하나만 있어도 돌아가요.

## 설정 (한 번만)

1. GitHub에 새 저장소를 만들고 이 폴더 내용을 올려요.
2. 저장소 → Settings → Secrets and variables → Actions → **New repository secret**에서
   `SEOUL_API_KEY`, `KOPIS_API_KEY`, `TOUR_API_KEY`, `SHEET_CSV_URL` 을 등록해요.
3. Settings → Pages → Source를 **main 브랜치 / docs 폴더**로 지정해요.
4. Actions 탭 → "행사 수집" → **Run workflow**로 첫 실행을 해요.

이후 매일 새벽 자동으로 갱신되고, 앱은 이 주소에서 읽으면 돼요:
`https://<내아이디>.github.io/<저장소이름>/events.json`

## 주최자 등록 받기 (구글 시트, 무료)

1. 구글 시트 "바까테 행사 등록 접수"를 열고 확장 프로그램 → Apps Script에 `apps_script/Code.gs` 내용을 붙여넣어요.
2. 배포 → 새 배포 → 유형 **웹 앱**, 실행 사용자 **나**, 액세스 **모든 사용자** → 배포. 나온 URL이 앱의 등록 버튼이 보낼 주소예요.
3. 앱은 이 주소로 JSON을 POST해요: `{"title","category","start":"YYYY-MM-DD","end","time","place","fee":"무료|유료","price","desc","poster","contact"}`
4. 들어온 줄은 '접수' 탭에 **검토 중**으로 쌓여요. 상태를 **승인**으로 바꾸면 '공개용' 탭에 나타나요.
5. 파일 → 공유 → 웹에 게시 → **'공개용' 탭만**, 형식 **CSV**로 게시하고 그 주소를 GitHub 비밀값 `SHEET_CSV_URL`에 넣어요.
   '접수' 탭에는 주최자 연락처가 있으니 절대 통째로 게시하지 마세요. '공개용' 탭에는 연락처가 빠져 있어요.

## 앱 열기

`docs/` 폴더가 바로 바까테 앱이에요. 3단계에서 Pages를 켜면 이 주소가 앱이 돼요:
`https://<내아이디>.github.io/<저장소이름>/`

- 아이폰: 사파리로 열고 공유 → **홈 화면에 추가**하면 앱처럼 실행돼요.
- 행사는 같은 폴더의 `events.json`을 읽어요. 아직 비어 있으면 예시 데이터와 안내 문구가 보여요.
- 등록 기능을 켜려면 `docs/index.html` 위쪽 `REGISTER_URL`에 Apps Script 웹 앱 주소를 붙여넣어요.

## 내 컴퓨터에서 실행

```
SEOUL_API_KEY=... KOPIS_API_KEY=... TOUR_API_KEY=... python collect_events.py --days 60
python tests/test_collect.py   # 샘플 데이터로 동작 확인
```

## 데이터 모양

```json
{ "id": "kopis-PF123", "source": "KOPIS", "title": "...", "category": "공연",
  "start": "2026-12-12", "end": "2026-12-12", "place": "...", "address": "...",
  "region": "서울특별시", "lat": 37.54, "lng": 127.06, "is_free": false,
  "price": "전석 20,000원", "image": "...", "url": "...", "attribution": "출처: ..." }
```

같은 행사가 여러 곳에 있으면 하나로 합치고 `also_in`에 다른 출처를 적어요.

## 꼭 지킬 것

- **출처 표시:** 공공데이터는 출처를 밝혀야 써도 돼요. 행사 상세 화면에 `attribution` 값을 작게 보여주세요.
- **운영 승인:** KOPIS 등은 개발 단계는 자동 승인이지만, 실제 서비스할 땐 활용 사례 등록·심의가 필요할 수 있어요.
- **호출 한도:** 각 API에 하루 호출 한도가 있어요. `--kopis-geo`는 공연마다 상세를 불러와 호출이 많으니, 한도에 걸리면 빼고 돌리세요.
- 주소 형식이나 응답 항목이 기관 사정으로 바뀔 수 있어요. 수집이 0건이면 Actions 로그의 "실패:" 메시지부터 보세요.
