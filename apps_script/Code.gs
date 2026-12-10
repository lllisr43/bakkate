/**
 * 바까테 - 구글 시트에 붙이는 Apps Script
 *
 * 하는 일
 *  - 주최자 신청 받기 ('주최자' 탭, 검토 중)
 *  - 관리자가 상태를 '승인'으로 바꾸고 메뉴 [바까테 > 승인한 주최자에게 코드 보내기]를 누르면
 *    로그인 코드를 만들어 주최자 이메일로 보냄
 *  - 승인된 주최자만 행사 등록 가능 ('접수' 탭, 바로 '승인' 상태로 공개됨. 관리자가 언제든 '반려' 가능)
 *  - 주최자 로그인: 내 행사, 신청자 명단, 신청 상태 바꾸기(확정/취소/입장)
 *  - 일반 사용자의 참가 신청('신청' 탭)과 예매 클릭 기록('예매 클릭' 탭)
 *
 * 설치: 시트 메뉴 확장 프로그램 > Apps Script > 이 코드 붙여넣기 > 저장
 *       > 배포 > 새 배포 > 유형: 웹 앱, 실행: 나, 액세스: 모든 사용자 > 배포
 *       > 나온 웹 앱 URL을 앱(docs/index.html)의 REGISTER_URL에 넣기
 */
const CATEGORIES = ['팝업', '마켓', '공연', '전시', '러닝', '기타'];
const RSVP_STATUS = ['신청', '확정', '취소', '입장'];

const cleanText = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const cleanLong = (v, n) => String(v == null ? '' : v).replace(/\t/g, ' ').trim().slice(0, n);
// 시트가 수식으로 읽지 않도록 =, +, -, @ 로 시작하는 값은 앞에 ' 를 붙임
const safeText = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v);
const now = () => Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const sheet = (name) => SpreadsheetApp.getActive().getSheetByName(name);

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (d.type) {
      case 'rsvp': return addRsvp(d);
      case 'click': return addClick(d);
      case 'hostApply': return hostApply(d);
      case 'hostLogin': return hostLogin(d);
      case 'event': return addEvent(d);
      case 'rsvpStatus': return setRsvpStatus(d);
      case 'eventCancel': return cancelEvent(d);
      default: return json({ ok: false, error: '알 수 없는 요청이에요' });
    }
  } catch (err) {
    return json({ ok: false, error: '처리하지 못했어요. 잠시 후 다시 시도해 주세요' });
  }
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------- 주최자 ---------- */
// 주최자 탭: A 신청 시각 | B 주최자 ID | C 주최자명 | D 담당자 | E 연락처 | F 이메일 | G 사업자등록번호 | H 활동 링크 | I 소개 | J 상태 | K 로그인 코드 | L 메모
function hostApply(d) {
  const name = cleanText(d.name, 60), person = cleanText(d.person, 30), phone = cleanText(d.phone, 30);
  const email = cleanText(d.email, 100).toLowerCase();
  if (!name || !person || !phone || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json({ ok: false, error: '주최자명, 담당자, 연락처, 이메일을 확인해 주세요' });
  }
  return withLock(() => {
    const sh = sheet('주최자');
    const rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][5]).toLowerCase() === email && rows[i][9] !== '반려') {
        return json({ ok: true, status: rows[i][9], already: true });
      }
    }
    const id = 'H' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd') + ('000' + sh.getLastRow()).slice(-3);
    sh.appendRow([now(), id, safeText(name), safeText(person), safeText(phone), safeText(email),
      safeText(cleanText(d.biz, 20)), safeText(cleanText(d.link, 300)), safeText(cleanLong(d.about, 500)), '검토 중', '', '']);
    return json({ ok: true, status: '검토 중' });
  });
}

// 승인된 주최자인지 확인. 맞으면 {row, id, name, email, phone} 돌려줌
function findHost(email, code) {
  email = cleanText(email, 100).toLowerCase(); code = cleanText(code, 20).toUpperCase();
  if (!email || code.length < 8) return null;
  const rows = sheet('주최자').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[5]).toLowerCase() === email && String(r[10]).toUpperCase() === code && r[9] === '승인') {
      return { row: i + 1, id: String(r[1]), name: String(r[2]), email: email, phone: String(r[4]) };
    }
  }
  return null;
}

function hostLogin(d) {
  const h = findHost(d.email, d.code);
  if (!h) return json({ ok: false, error: '이메일이나 코드가 맞지 않거나, 아직 승인 전이에요' });
  const ev = sheet('접수').getDataRange().getDisplayValues();
  const events = [];
  for (let i = 1; i < ev.length; i++) {
    const r = ev[i];
    if (r[14] === h.id) events.push({ id: 'user-' + r[0], no: r[0], title: r[1], category: r[2], start: r[3], end: r[4], time: r[5], place: r[6], status: r[12], memo: r[13] });
  }
  const ids = events.map(e => e.id);
  const rs = sheet('신청').getDataRange().getDisplayValues();
  const rsvps = [];
  for (let i = 1; i < rs.length; i++) {
    const r = rs[i];
    if (ids.indexOf(r[2]) >= 0) rsvps.push({ at: r[0], code: r[1], eventId: r[2], people: Number(r[5]) || 1, name: r[6], contact: r[7], memo: r[8], status: r[9] });
  }
  return json({ ok: true, host: { id: h.id, name: h.name }, events: events, rsvps: rsvps });
}

/* ---------- 행사 등록 (승인된 주최자만) ---------- */
// 접수 탭: A 접수 번호 | B 행사 이름 | C 종류 | D 시작일 | E 종료일 | F 시간 | G 장소 | H 입장료 | I 가격 | J 소개 | K 포스터 링크 | L 연락처 | M 상태 | N 메모 | O 주최자 ID
function addEvent(d) {
  const h = findHost(d.email, d.code);
  if (!h) return json({ ok: false, error: '승인된 주최자만 등록할 수 있어요. 다시 로그인해 주세요' });
  const title = cleanText(d.title, 100), start = cleanText(d.start, 10);
  if (!title || !isDate(start) || !cleanText(d.place, 200)) return json({ ok: false, error: '행사 이름, 시작일, 장소는 꼭 필요해요' });
  const end = isDate(cleanText(d.end, 10)) && cleanText(d.end, 10) >= start ? cleanText(d.end, 10) : start;
  const category = CATEGORIES.indexOf(d.category) >= 0 ? d.category : '기타';
  const fee = d.fee === '유료' ? '유료' : '무료';
  const poster = /^https?:\/\//i.test(cleanText(d.poster, 500)) ? cleanText(d.poster, 500) : '';
  return withLock(() => {
    const sh = sheet('접수');
    const id = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd') + '-' + ('0000' + sh.getLastRow()).slice(-4);
    sh.appendRow([id, safeText(title), category, start, end, safeText(cleanText(d.time, 30)), safeText(cleanText(d.place, 200)),
      fee, safeText(cleanText(d.price, 50)), safeText(cleanLong(d.desc, 1000)), safeText(poster), safeText(h.phone),
      '승인', '', h.id]);
    return json({ ok: true, id: 'user-' + id });
  });
}

function cancelEvent(d) {
  const h = findHost(d.email, d.code);
  if (!h) return json({ ok: false, error: '다시 로그인해 주세요' });
  const sh = sheet('접수'), rows = sh.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if ('user-' + rows[i][0] === d.eventId && rows[i][14] === h.id) {
      sh.getRange(i + 1, 13).setValue('취소');
      return json({ ok: true });
    }
  }
  return json({ ok: false, error: '내 행사가 아니에요' });
}

/* ---------- 참가 신청 ---------- */
// 신청 탭: A 신청 시각 | B 신청번호 | C 행사 ID | D 행사 이름 | E 행사 날짜 | F 인원 | G 이름 | H 연락처 | I 메모 | J 상태
function addRsvp(d) {
  const people = Math.min(10, Math.max(1, parseInt(d.people, 10) || 1));
  const name = cleanText(d.name, 30), contact = cleanText(d.contact, 50);
  if (!name || !contact || !d.eventId) return json({ ok: false, error: '이름과 연락처가 필요해요' });
  return withLock(() => {
    sheet('신청').appendRow([now(), safeText(cleanText(d.code, 20)), safeText(cleanText(d.eventId, 80)), safeText(cleanText(d.title, 100)),
      cleanText(d.date, 10), people, safeText(name), safeText(contact), safeText(cleanText(d.memo, 100)), '신청']);
    return json({ ok: true });
  });
}

function setRsvpStatus(d) {
  const h = findHost(d.email, d.code);
  if (!h) return json({ ok: false, error: '다시 로그인해 주세요' });
  if (RSVP_STATUS.indexOf(d.status) < 0) return json({ ok: false, error: '바꿀 수 없는 상태예요' });
  const target = cleanText(d.rsvpCode, 20).toUpperCase();
  const mine = sheet('접수').getDataRange().getDisplayValues().filter(r => r[14] === h.id).map(r => 'user-' + r[0]);
  const sh = sheet('신청'), rows = sh.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][1].toUpperCase() === target) {
      if (mine.indexOf(rows[i][2]) < 0) return json({ ok: false, error: '내 행사의 신청이 아니에요' });
      sh.getRange(i + 1, 10).setValue(d.status);
      return json({ ok: true, rsvp: { code: rows[i][1], name: rows[i][6], people: Number(rows[i][5]) || 1, eventId: rows[i][2], status: d.status } });
    }
  }
  return json({ ok: false, error: '그런 신청번호가 없어요' });
}

/* ---------- 예매 클릭 기록 ---------- */
function addClick(d) {
  sheet('예매 클릭').appendRow([now(), safeText(cleanText(d.id, 80)), safeText(cleanText(d.title, 100)), cleanText(d.source, 20), safeText(cleanText(d.url, 300))]);
  return json({ ok: true });
}

/* ---------- 관리자 메뉴 ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('바까테')
    .addItem('승인한 주최자에게 코드 보내기', 'sendHostCodes')
    .addToUi();
}

// '주최자' 탭에서 상태가 '승인'인데 코드가 비어 있는 주최자에게 코드를 만들어 이메일로 보냄
function sendHostCodes() {
  const sh = sheet('주최자'), rows = sh.getDataRange().getValues();
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let sent = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r[9] !== '승인' || r[10]) continue;
    let code = '';
    for (let k = 0; k < 8; k++) code += abc[Math.floor(Math.random() * abc.length)];
    sh.getRange(i + 1, 11).setValue(code);
    MailApp.sendEmail(String(r[5]), '[바까테] 주최자 승인 안내',
      r[2] + ' 님, 바까테 주최자로 승인되었어요.\n\n' +
      '앱의 [주최자] 메뉴에서 아래 정보로 로그인하면 행사를 등록하고 신청자를 관리할 수 있어요.\n\n' +
      '이메일: ' + r[5] + '\n로그인 코드: ' + code + '\n\n' +
      '코드는 다른 사람에게 알려주지 마세요. 잃어버리면 이 메일에 답장해 주세요.');
    sent++;
  }
  SpreadsheetApp.getUi().alert(sent ? sent + '명에게 코드를 보냈어요.' : '보낼 주최자가 없어요. 상태를 승인으로 바꿨는지 확인해 주세요.');
}
