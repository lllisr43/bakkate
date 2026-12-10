/**
 * 바까테 행사 등록 접수 - 구글 시트에 붙이는 Apps Script
 *
 * 앱의 "무료로 등록하기" 버튼이 이 주소로 POST를 보내면
 * '접수' 탭에 한 줄이 추가되고 상태는 '검토 중'으로 들어갑니다.
 * 시트에서 상태를 '승인'으로 바꾸면 '공개용' 탭에 나타나고,
 * 다음 날 새벽 수집기가 앱에 올립니다.
 *
 * 설치: 시트 메뉴 확장 프로그램 > Apps Script > 이 코드 붙여넣기 > 배포 > 새 배포
 *       > 유형: 웹 앱, 실행: 나, 액세스: 모든 사용자 > 배포 후 나오는 URL을 앱에 넣기
 */
const SHEET_NAME = '접수';
const MAX_LEN = { title: 100, place: 200, desc: 1000, url: 500, contact: 100, price: 50, time: 30 };
const CATEGORIES = ['팝업', '마켓', '공연', '전시', '러닝', '기타'];

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents || '{}');
    if (d.type === 'rsvp') return addRsvp(d);
    if (d.type === 'click') return addClick(d);
    const clean = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
    // 시트가 수식으로 읽지 않도록 =, +, -, @ 로 시작하는 값은 앞에 ' 를 붙임
    const safe = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v);

    const title = clean(d.title, MAX_LEN.title);
    const start = clean(d.start, 10);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
      return json({ ok: false, error: '행사 이름과 시작일(YYYY-MM-DD)은 꼭 필요해요' });
    }
    const end = /^\d{4}-\d{2}-\d{2}$/.test(clean(d.end, 10)) ? clean(d.end, 10) : start;
    const category = CATEGORIES.indexOf(d.category) >= 0 ? d.category : '기타';
    const fee = d.fee === '유료' ? '유료' : '무료';

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd');
      const id = today + '-' + ('0000' + sh.getLastRow()).slice(-4);
      sh.appendRow([
        id, safe(title), category, start, end,
        safe(clean(d.time, MAX_LEN.time)), safe(clean(d.place, MAX_LEN.place)),
        fee, safe(clean(d.price, MAX_LEN.price)), safe(clean(d.desc, MAX_LEN.desc)),
        safe(clean(d.poster, MAX_LEN.url)), safe(clean(d.contact, MAX_LEN.contact)),
        '검토 중', ''
      ]);
      return json({ ok: true, id: id });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

const cleanText = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const safeText = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v);
const now = () => Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');

// 참가 신청: '신청' 탭에 한 줄 추가
function addRsvp(d) {
  const people = Math.min(10, Math.max(1, parseInt(d.people, 10) || 1));
  const name = cleanText(d.name, 30), contact = cleanText(d.contact, 50);
  if (!name || !contact || !d.eventId) return json({ ok: false, error: '이름과 연락처가 필요해요' });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    SpreadsheetApp.getActive().getSheetByName('신청').appendRow([
      now(), safeText(cleanText(d.code, 20)), safeText(cleanText(d.eventId, 80)), safeText(cleanText(d.title, 100)),
      cleanText(d.date, 10), people, safeText(name), safeText(contact), safeText(cleanText(d.memo, 100)), '신청'
    ]);
  } finally { lock.releaseLock(); }
  return json({ ok: true });
}

// 예매하기 클릭 기록: '예매 클릭' 탭에 한 줄 추가 (제휴 협상용 숫자)
function addClick(d) {
  SpreadsheetApp.getActive().getSheetByName('예매 클릭').appendRow([
    now(), safeText(cleanText(d.id, 80)), safeText(cleanText(d.title, 100)), cleanText(d.source, 20), safeText(cleanText(d.url, 300))
  ]);
  return json({ ok: true });
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
