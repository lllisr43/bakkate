// Apps Script(Code.gs)를 가짜 시트 위에서 돌려보는 테스트: node tests/test_apps_script.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const H = {
  '주최자': ['신청 시각','주최자 ID','주최자명','담당자','연락처','이메일','사업자등록번호','활동 링크','소개','상태','로그인 코드','메모'],
  '접수': ['접수 번호','행사 이름','종류','시작일','종료일','시간','장소','입장료','가격','소개','포스터 링크','연락처','상태','메모','주최자 ID'],
  '신청': ['신청 시각','신청번호','행사 ID','행사 이름','행사 날짜','인원','이름','연락처','메모','상태'],
  '예매 클릭': ['클릭 시각','행사 ID','행사 이름','출처','예매 링크'] };
const data = {}; for (const k in H) data[k] = [H[k].slice()];
const mail = [];
function mk(name) { const rows = data[name]; return {
  getDataRange: () => ({ getValues: () => rows.map(r => r.slice()), getDisplayValues: () => rows.map(r => r.map(v => String(v))) }),
  appendRow: (r) => rows.push(r.slice()), getLastRow: () => rows.length,
  getRange: (r, c) => ({ setValue: (v) => { rows[r - 1][c - 1] = v; } }) }; }
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: mk }), getUi: () => ({ alert: () => {}, createMenu: () => ({ addItem() { return this; }, addToUi() {} }) }) };
global.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
global.Utilities = { formatDate: (d, z, f) => f === 'yyyyMMdd' ? '20261211' : f === 'yyMMdd' ? '261211' : '2026-12-11 08:00' };
global.ContentService = { createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }), MimeType: { JSON: 1 } };
global.MailApp = { sendEmail: (to, s, b) => mail.push({ to, b }) };
eval(src + ';global.doPost=doPost;global.sendHostCodes=sendHostCodes;');
const post = (o) => doPost({ postData: { contents: JSON.stringify(o) } });

// 승인 전에는 등록 불가
let r = post({ type: 'hostApply', name: '성수 마켓 팀', person: '민수', phone: '010-1', email: 'Host@Ex.com', link: 'https://insta/x' });
assert(r.ok && r.status === '검토 중');
assert.strictEqual(post({ type: 'hostApply', name: 'x', person: 'y', phone: '1', email: 'host@ex.com' }).already, true);
assert(!post({ type: 'event', email: 'host@ex.com', code: 'AAAAAAAA', title: 'A', start: '2026-12-19', place: 'p' }).ok);
assert(!post({ type: 'hostLogin', email: 'host@ex.com', code: '' }).ok);
// 관리자가 승인 → 코드 발송
data['주최자'][1][9] = '승인'; sendHostCodes();
const code = data['주최자'][1][10]; assert(code.length === 8 && mail.length === 1 && mail[0].b.includes(code));
sendHostCodes(); assert(mail.length === 1, '두 번 보내지 않음');
// 로그인 → 등록 → 바로 승인 상태
assert(post({ type: 'hostLogin', email: 'HOST@ex.com', code: code.toLowerCase() }).ok);
r = post({ type: 'event', email: 'host@ex.com', code, title: '=연남 마켓', category: '마켓', start: '2026-12-19', end: '2026-12-18', place: '연남동', poster: 'javascript:x' });
assert(r.ok); const ev = data['접수'][1];
assert.strictEqual(ev[1], "'=연남 마켓"); assert.strictEqual(ev[4], '2026-12-19'); assert.strictEqual(ev[10], ''); assert.strictEqual(ev[12], '승인'); assert.strictEqual(ev[14], 'H261211001');
// 다른 사람 행사 신청 + 내 행사 신청
post({ type: 'rsvp', eventId: r.id, title: 't', date: '2026-12-19', people: 2, name: '지수', contact: '010', code: 'BK-AAAAA' });
post({ type: 'rsvp', eventId: 'user-other', title: 'o', date: '2026-12-19', people: 1, name: '남', contact: '010', code: 'BK-BBBBB' });
let L = post({ type: 'hostLogin', email: 'host@ex.com', code });
assert(L.ok && L.events.length === 1 && L.rsvps.length === 1 && L.rsvps[0].name === '지수');
assert(post({ type: 'rsvpStatus', email: 'host@ex.com', code, rsvpCode: 'bk-aaaaa', status: '입장' }).ok);
assert.strictEqual(data['신청'][1][9], '입장');
assert(!post({ type: 'rsvpStatus', email: 'host@ex.com', code, rsvpCode: 'BK-BBBBB', status: '취소' }).ok, '남의 행사 신청은 못 바꿈');
assert(!post({ type: 'rsvpStatus', email: 'host@ex.com', code, rsvpCode: 'BK-AAAAA', status: '=해킹' }).ok);
assert(post({ type: 'eventCancel', email: 'host@ex.com', code, eventId: r.id }).ok && data['접수'][1][12] === '취소');
// 정지되면 로그인 불가
data['주최자'][1][9] = '정지'; assert(!post({ type: 'hostLogin', email: 'host@ex.com', code }).ok);
assert(!post({ type: 'nope' }).ok);
console.log('Apps Script 테스트 통과');
