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
 *  - 카카오·네이버 로그인, 내 리스트(저장), 팔로우 ('사용자'·'저장'·'팔로우' 탭은 없으면 자동으로 만듦)
 *    필요한 키는 Apps Script > 프로젝트 설정 > 스크립트 속성에 넣기:
 *    KAKAO_REST_KEY, (선택) KAKAO_SECRET, NAVER_CLIENT_ID, NAVER_SECRET
 *
 * 설치: 시트 메뉴 확장 프로그램 > Apps Script > 이 코드 붙여넣기 > 저장
 *       > 배포 > 새 배포 > 유형: 웹 앱, 실행: 나, 액세스: 모든 사용자 > 배포
 *       > 나온 웹 앱 URL을 앱(docs/index.html)의 REGISTER_URL에 넣기
 */
const CATEGORIES = ['팝업', '파티', '마켓', '공연', '전시', '러닝', '기타'];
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
      case 'login': return login(d);
      case 'me': return me(d);
      case 'save': return saveEvent(d);
      case 'unsave': return unsaveEvent(d);
      case 'saveMany': return saveMany(d);
      case 'follow': return follow(d, true);
      case 'unfollow': return follow(d, false);
      case 'profile': return profile(d);
      case 'feed': return feed(d);
      case 'setProfile': return setProfile(d);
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

/* ---------- 사용자: 카카오·네이버 로그인, 내 리스트, 팔로우 ---------- */
// 사용자 탭: A 가입 시각 | B 사용자 ID | C 로그인 | D 로그인 고유번호 | E 닉네임 | F 소개 | G 세션 | H 최근 접속
// 저장 탭:   A 시각 | B 사용자 ID | C 행사 ID | D 행사 이름 | E 행사 날짜 | F 한마디
// 팔로우 탭: A 시각 | B 팔로우하는 사용자 ID | C 팔로우 받는 사용자 ID
const USER_HEAD = { '사용자': ['가입 시각', '사용자 ID', '로그인', '로그인 고유번호', '닉네임', '소개', '세션', '최근 접속'],
  '저장': ['시각', '사용자 ID', '행사 ID', '행사 이름', '행사 날짜', '한마디'], '팔로우': ['시각', '팔로우하는 ID', '팔로우 받는 ID'] };
function tab(name) {
  let sh = sheet(name);
  if (!sh) { sh = SpreadsheetApp.getActive().insertSheet(name); sh.appendRow(USER_HEAD[name]); sh.setFrozenRows(1); }
  return sh;
}
const prop = (k) => PropertiesService.getScriptProperties().getProperty(k) || '';
function randomId(n) { const abc = 'abcdefghijkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += abc[Math.floor(Math.random() * abc.length)]; return s; }

// 로그인 코드로 카카오·네이버에 물어봐서 진짜 사용자인지 확인
function oauthUser(provider, code, redirect, state) {
  const opt = (payload) => ({ method: 'post', payload: payload, muteHttpExceptions: true });
  if (provider === 'kakao') {
    const key = prop('KAKAO_REST_KEY');
    if (!key) throw new Error('카카오 로그인 준비 중이에요');
    const p = { grant_type: 'authorization_code', client_id: key, redirect_uri: redirect, code: code };
    if (prop('KAKAO_SECRET')) p.client_secret = prop('KAKAO_SECRET');
    const t = JSON.parse(UrlFetchApp.fetch('https://kauth.kakao.com/oauth/token', opt(p)).getContentText());
    if (!t.access_token) throw new Error('카카오 로그인이 만료됐어요. 다시 시도해 주세요');
    const u = JSON.parse(UrlFetchApp.fetch('https://kapi.kakao.com/v2/user/me', { headers: { Authorization: 'Bearer ' + t.access_token }, muteHttpExceptions: true }).getContentText());
    if (!u.id) throw new Error('카카오 정보를 받지 못했어요');
    const nick = (u.kakao_account && u.kakao_account.profile && u.kakao_account.profile.nickname) || (u.properties && u.properties.nickname) || '';
    return { uid: String(u.id), nick: nick };
  }
  if (provider === 'naver') {
    const id = prop('NAVER_CLIENT_ID'), secret = prop('NAVER_SECRET');
    if (!id || !secret) throw new Error('네이버 로그인 준비 중이에요');
    const t = JSON.parse(UrlFetchApp.fetch('https://nid.naver.com/oauth2.0/token', opt({ grant_type: 'authorization_code', client_id: id, client_secret: secret, code: code, state: state })).getContentText());
    if (!t.access_token) throw new Error('네이버 로그인이 만료됐어요. 다시 시도해 주세요');
    const u = JSON.parse(UrlFetchApp.fetch('https://openapi.naver.com/v1/nid/me', { headers: { Authorization: 'Bearer ' + t.access_token }, muteHttpExceptions: true }).getContentText());
    if (!u.response || !u.response.id) throw new Error('네이버 정보를 받지 못했어요');
    return { uid: String(u.response.id), nick: u.response.nickname || u.response.name || '' };
  }
  throw new Error('지원하지 않는 로그인이에요');
}

function login(d) {
  const provider = d.provider === 'naver' ? 'naver' : 'kakao';
  const redirect = cleanText(d.redirect, 300);
  if (!/^https:\/\/[^\s]+$/.test(redirect) || !cleanText(d.code, 500)) return json({ ok: false, error: '로그인 정보가 없어요' });
  let o;
  try { o = oauthUser(provider, cleanText(d.code, 500), redirect, cleanText(d.state, 100)); }
  catch (err) { return json({ ok: false, error: err.message }); }
  return withLock(() => {
    const sh = tab('사용자'), rows = sh.getDataRange().getValues(), session = randomId(32);
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][2] === provider && String(rows[i][3]).replace(/^'/, '') === o.uid) {
        sh.getRange(i + 1, 7, 1, 2).setValues([[session, now()]]);
        return json({ ok: true, session: session, user: { id: String(rows[i][1]), nickname: String(rows[i][4]), bio: String(rows[i][5]) } });
      }
    }
    const id = randomId(6), nick = safeText(cleanText(o.nick, 20)) || '바까테 ' + id.slice(0, 4);
    sh.appendRow([now(), id, provider, "'" + o.uid, nick, '', session, now()]);
    return json({ ok: true, session: session, user: { id: id, nickname: nick, bio: '' }, isNew: true });
  });
}

// 세션으로 사용자 찾기
function userBySession(session) {
  session = cleanText(session, 40);
  if (session.length < 32) return null;
  const rows = tab('사용자').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (rows[i][6] === session) return { row: i + 1, id: String(rows[i][1]), nickname: String(rows[i][4]), bio: String(rows[i][5]) };
  return null;
}
function userInfo(ids) {
  const rows = tab('사용자').getDataRange().getValues(), out = {};
  for (let i = 1; i < rows.length; i++) if (!ids || ids.indexOf(String(rows[i][1])) >= 0) out[String(rows[i][1])] = { id: String(rows[i][1]), nickname: String(rows[i][4]), bio: String(rows[i][5]) };
  return out;
}
function savesOf(uid) {
  const rows = tab('저장').getDataRange().getDisplayValues(), out = [];
  for (let i = rows.length - 1; i >= 1; i--) if (rows[i][1] === uid) out.push({ at: rows[i][0], eventId: rows[i][2], title: rows[i][3], date: rows[i][4], note: rows[i][5] });
  return out;
}
function followsOf(uid) {
  const rows = tab('팔로우').getDataRange().getValues(), following = [], followers = [];
  for (let i = 1; i < rows.length; i++) { if (rows[i][1] === uid) following.push(String(rows[i][2])); if (rows[i][2] === uid) followers.push(String(rows[i][1])); }
  return { following: following, followers: followers };
}

function me(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const f = followsOf(u.id), info = userInfo(f.following);
  return json({ ok: true, user: { id: u.id, nickname: u.nickname, bio: u.bio }, saves: savesOf(u.id), following: f.following.map(id => info[id]).filter(Boolean), followers: f.followers.length });
}

function saveEvent(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const eid = cleanText(d.eventId, 80);
  if (!eid) return json({ ok: false, error: '행사 정보가 없어요' });
  const note = safeText(cleanText(d.note, 80));
  return withLock(() => {
    const sh = tab('저장'), rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][1] === u.id && rows[i][2] === eid) { if (d.note != null) sh.getRange(i + 1, 6).setValue(note); return json({ ok: true }); }
    }
    sh.appendRow([now(), u.id, eid, safeText(cleanText(d.title, 100)), cleanText(d.date, 10), note]);
    CacheService.getScriptCache().remove('popular');
    return json({ ok: true });
  });
}
function saveMany(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 200);
  return withLock(() => {
    const sh = tab('저장'), have = {};
    sh.getDataRange().getValues().forEach(r => { if (r[1] === u.id) have[r[2]] = true; });
    const add = items.map(it => [now(), u.id, cleanText(it.eventId, 80), safeText(cleanText(it.title, 100)), cleanText(it.date, 10), ''])
      .filter(r => r[2] && !have[r[2]] && (have[r[2]] = true));
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 6).setValues(add);
    CacheService.getScriptCache().remove('popular');
    return json({ ok: true, added: add.length });
  });
}
function unsaveEvent(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  return withLock(() => {
    const sh = tab('저장'), rows = sh.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) if (rows[i][1] === u.id && rows[i][2] === d.eventId) sh.deleteRow(i + 1);
    CacheService.getScriptCache().remove('popular');
    return json({ ok: true });
  });
}

function follow(d, on) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const target = cleanText(d.userId, 10);
  if (!target || target === u.id || !userInfo([target])[target]) return json({ ok: false, error: '팔로우할 수 없어요' });
  return withLock(() => {
    const sh = tab('팔로우'), rows = sh.getDataRange().getValues();
    let found = 0;
    for (let i = rows.length - 1; i >= 1; i--) if (rows[i][1] === u.id && rows[i][2] === target) { found++; if (!on) sh.deleteRow(i + 1); }
    if (on && !found) sh.appendRow([now(), u.id, target]);
    return json({ ok: true });
  });
}

// 다른 사람의 리스트 (공개 정보만: 닉네임, 소개, 저장한 행사, 팔로워 수)
function profile(d) {
  const id = cleanText(d.userId, 10), u = userInfo([id])[id];
  if (!u) return json({ ok: false, error: '없는 사용자예요' });
  const f = followsOf(id), viewer = d.session ? userBySession(d.session) : null;
  return json({ ok: true, user: u, saves: savesOf(id).slice(0, 200), followers: f.followers.length, following: f.following.length,
    isFollowing: !!(viewer && f.followers.indexOf(viewer.id) >= 0), isMe: !!(viewer && viewer.id === id) });
}

// 내가 팔로우한 사람들이 최근 저장한 행사
function feed(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const following = followsOf(u.id).following, info = userInfo(following);
  const rows = tab('저장').getDataRange().getDisplayValues(), out = [];
  for (let i = rows.length - 1; i >= 1 && out.length < 100; i--) {
    if (following.indexOf(rows[i][1]) >= 0) out.push({ at: rows[i][0], user: info[rows[i][1]], eventId: rows[i][2], title: rows[i][3], date: rows[i][4], note: rows[i][5] });
  }
  return json({ ok: true, items: out });
}

function setProfile(d) {
  const u = userBySession(d.session);
  if (!u) return json({ ok: false, error: '다시 로그인해 주세요', relogin: true });
  const nick = safeText(cleanText(d.nickname, 20)), bio = safeText(cleanText(d.bio, 80));
  if (!nick) return json({ ok: false, error: '닉네임을 넣어 주세요' });
  tab('사용자').getRange(u.row, 5, 1, 2).setValues([[nick, bio]]);
  return json({ ok: true, user: { id: u.id, nickname: nick, bio: bio } });
}

// 행사별 저장 수 (앱이 '많이 저장한 순'으로 정렬할 때 씀). 10분 캐시
function doGet(e) {
  const type = e && e.parameter && e.parameter.type;
  if (type !== 'popular') return json({ ok: true });
  const cache = CacheService.getScriptCache(), hit = cache.get('popular');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const counts = {};
  tab('저장').getDataRange().getValues().slice(1).forEach(r => { if (r[2]) counts[r[2]] = (counts[r[2]] || 0) + 1; });
  const out = JSON.stringify({ ok: true, counts: counts });
  if (out.length < 90000) cache.put('popular', out, 600);
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}
