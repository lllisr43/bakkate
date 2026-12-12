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
function mk(name) { const rows = data[name]; if (!rows) return null; return {
  getDataRange: () => ({ getValues: () => rows.map(r => r.slice()), getDisplayValues: () => rows.map(r => r.map(v => String(v))) }),
  appendRow: (r) => rows.push(r.slice()), getLastRow: () => rows.length, setFrozenRows() {}, deleteRow: (i) => rows.splice(i - 1, 1),
  getRange: (r, c) => ({ setValue: (v) => { rows[r - 1][c - 1] = v; }, setValues: (vs) => vs.forEach((row, k) => { rows[r - 1 + k] = rows[r - 1 + k] || []; row.forEach((v, j) => { rows[r - 1 + k][c - 1 + j] = v; }); }) }) }; }
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: mk, insertSheet: (n) => { data[n] = []; return mk(n); } }), getUi: () => ({ alert: () => {}, createMenu: () => ({ addItem() { return this; }, addToUi() {} }) }) };
global.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
global.Utilities = { formatDate: (d, z, f) => f === 'yyyyMMdd' ? '20261211' : f === 'yyMMdd' ? '261211' : '2026-12-11 08:00' };
global.ContentService = { createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }), MimeType: { JSON: 1 } };
const PROPS = { KAKAO_REST_KEY: 'k', NAVER_CLIENT_ID: 'n', NAVER_SECRET: 's' };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => PROPS[k] }) };
const CACHE = {}; global.CacheService = { getScriptCache: () => ({ get: (k) => CACHE[k] || null, put: (k, v) => { CACHE[k] = v; }, remove: (k) => { delete CACHE[k]; } }) };
global.UrlFetchApp = { fetch: (url, o) => ({ getContentText: () => JSON.stringify(
  url.includes('kauth') ? (o.payload.code === 'good' ? { access_token: 'T1' } : { error: 'invalid_grant' }) :
  url.includes('kapi') ? { id: 111, kakao_account: { profile: { nickname: '=민지' } } } :
  url.includes('nid.naver.com') ? { access_token: 'T2' } : { response: { id: 'nv9', nickname: '준호' } }) }) };
global.MailApp = { sendEmail: (to, s, b) => mail.push({ to, b }) };
eval(src + ';global.doPost=doPost;global.doGet=doGet;global.sendHostCodes=sendHostCodes;');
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

// ---- 사용자: 로그인, 저장, 팔로우 ----
const R = 'https://lllisr43.github.io/bakkate/';
assert(!post({ type: 'login', provider: 'kakao', code: 'bad', redirect: R }).ok, '잘못된 코드');
assert(!post({ type: 'login', provider: 'kakao', code: 'good', redirect: 'http://evil' }).ok, 'https만');
const A = post({ type: 'login', provider: 'kakao', code: 'good', redirect: R });
assert(A.ok && A.session.length === 32 && A.isNew && A.user.nickname === "'=민지");
const A2 = post({ type: 'login', provider: 'kakao', code: 'good', redirect: R });
assert(A2.ok && !A2.isNew && A2.user.id === A.user.id && A2.session !== A.session, '같은 사람은 같은 ID, 새 세션');
assert(!post({ type: 'me', session: A.session }).ok, '옛 세션은 무효');
const B = post({ type: 'login', provider: 'naver', code: 'x', state: 's', redirect: R });
assert(B.ok && B.user.nickname === '준호' && B.user.id !== A.user.id);
assert(post({ type: 'save', session: A2.session, eventId: 'kopis-1', title: '인디 공연', date: '2026-12-19' }).ok);
assert(post({ type: 'save', session: A2.session, eventId: 'kopis-1', note: '줄 길어요' }).ok);
assert(post({ type: 'saveMany', session: A2.session, items: [{ eventId: 'kopis-1' }, { eventId: 'seoul-2', title: '마켓' }, { eventId: 'seoul-2' }] }).added === 1);
assert(post({ type: 'save', session: B.session, eventId: 'kopis-1' }).ok);
let mine = post({ type: 'me', session: A2.session });
assert(mine.ok && mine.saves.length === 2 && mine.saves.find(x => x.eventId === 'kopis-1').note === '줄 길어요');
assert.deepStrictEqual(doGet({ parameter: { type: 'popular' } }).counts, { 'kopis-1': 2, 'seoul-2': 1 });
assert(!post({ type: 'follow', session: B.session, userId: B.user.id }).ok, '나는 팔로우 못 함');
assert(post({ type: 'follow', session: B.session, userId: A.user.id }).ok);
assert(post({ type: 'follow', session: B.session, userId: A.user.id }).ok && data['팔로우'].length === 2, '중복 팔로우 안 생김');
let pf = post({ type: 'profile', userId: A.user.id, session: B.session });
assert(pf.ok && pf.isFollowing && pf.followers === 1 && pf.saves.length === 2 && !('session' in pf.user));
assert(JSON.stringify(pf).indexOf(A2.session) < 0 && JSON.stringify(pf).indexOf('111') < 0, '세션·카카오 번호는 안 보임');
let fd = post({ type: 'feed', session: B.session });
assert(fd.ok && fd.items.length === 2 && fd.items[0].user.id === A.user.id);
assert(post({ type: 'unsave', session: A2.session, eventId: 'seoul-2' }).ok);
assert.deepStrictEqual(doGet({ parameter: { type: 'popular' } }).counts, { 'kopis-1': 2 });
assert(post({ type: 'unfollow', session: B.session, userId: A.user.id }).ok && data['팔로우'].length === 1);
assert(post({ type: 'setProfile', session: B.session, nickname: '준호짱', bio: '성수 팝업 다 감' }).user.bio === '성수 팝업 다 감');
assert(!post({ type: 'save', session: 'x'.repeat(32), eventId: 'a' }).ok);
console.log('Apps Script 테스트 통과');
