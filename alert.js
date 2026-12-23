// 보유 종목 공시·뉴스 → 본인 텔레그램. 구글 앱스 스크립트(본인 계정)가 5분마다 이 파일을 불러와 실행합니다.
// 이 파일은 공개되므로 종목·키·토큰을 적지 않습니다. 보유 종목과 봇 토큰은 로그인해야 읽히는 Firestore(meta/alert)에 있습니다.
// 로그에도 종목명·토큰을 남기지 않습니다.
function createAlert(env, cfg) {
  const FB = 'https://firestore.googleapis.com/v1/projects/trading-journal0/databases/(default)/documents/journal/main/meta/alert';
  const APP = 'https://dazz9137.github.io/trading-journal/';
  const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' };
  const NEWS_EVERY = 30, NEWS_PER_STOCK = 2;          // 뉴스는 30분마다 묶어서, 종목당 최대 2건
  const DAY_FROM = 6, DAY_TO = 24;                     // 00~06시에는 보내지 않음(사용자 요청). 밤사이 나온 것은 06시에 한 번에 보냄
  const kst = (ms) => new Date(ms + 9 * 3600e3).toISOString();
  const json = (r) => { try { return JSON.parse(r.text); } catch (e) { return null; } };
  const get = (k, d) => { const v = env.getProp(k); return v == null || v === '' ? d : JSON.parse(v); };
  const set = (k, v) => env.setProp(k, JSON.stringify(v));
  const one = (req) => env.fetchAll([req])[0];
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const plain = (s) => String(s == null ? '' : s).replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const flat = (s) => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
  const hash = (s) => { let h = 5381; for (const c of String(s)) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36).padStart(7, '0'); };
  // '2026-12-23T10:15:00', '202612231015', '2026.12.23 10:15' → '202612231015'
  const stamp = (v) => String(v || '').replace(/\D/g, '').slice(0, 12).padEnd(12, '0');

  // ---- Firestore ----
  const dec = (v) => { if (!v) return null; if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue; if ('booleanValue' in v) return v.booleanValue; if (v.arrayValue) return (v.arrayValue.values || []).map(dec); if (v.mapValue) return decMap(v.mapValue.fields); return null; };
  const decMap = (f) => { const o = {}; for (const k in f || {}) o[k] = dec(f[k]); return o; };
  function login() {
    const r = one({ url: 'https://securetoken.googleapis.com/v1/token?key=' + cfg.key, method: 'post', form: { grant_type: 'refresh_token', refresh_token: cfg.link } });
    const j = json(r); if (!j || !j.id_token) throw new Error('매매일지 연결 실패(' + r.code + ')'); return j.id_token;
  }
  function readConf(tok) {
    const r = one({ url: FB, headers: { Authorization: 'Bearer ' + tok } });
    if (r.code !== 200) throw new Error('알림 설정 읽기 실패(' + r.code + ')'); return decMap(json(r).fields);
  }
  function writeConf(tok, o) {
    const f = {}; for (const k in o) f[k] = { stringValue: String(o[k]) };
    const r = one({ url: FB + '?' + Object.keys(o).map((k) => 'updateMask.fieldPaths=' + k).join('&'), method: 'patch', headers: { Authorization: 'Bearer ' + tok }, body: { fields: f } });
    if (r.code !== 200) throw new Error('알림 설정 쓰기 실패(' + r.code + ')');
  }

  // ---- 텔레그램 ----
  const tg = (c, m, body) => json(one({ url: 'https://api.telegram.org/bot' + c.tgToken + '/' + m, method: 'post', body: body || {} })) || {};
  // 앱이 만든 확인 번호로 '시작'을 누른 대화만 받는다(다른 사람이 봇을 찾아 눌러도 연결되지 않음)
  function findChat(c) {
    const r = tg(c, 'getUpdates'); if (!r.ok) throw new Error('텔레그램 봇 확인 실패');
    const m = (r.result || []).map((u) => u.message).filter((x) => x && x.chat && x.chat.type === 'private' && c.tgCode && x.text === '/start ' + c.tgCode).pop();
    return m ? String(m.chat.id) : '';
  }
  function send(c, text, silent) {
    const r = tg(c, 'sendMessage', { chat_id: c.tgChat, text, parse_mode: 'HTML', disable_notification: !!silent, link_preview_options: { is_disabled: true } });
    if (!r.ok) throw new Error('텔레그램 전송 실패(' + (r.error_code || '?') + ')');
  }
  // 4,096자 제한: 줄 단위로 나눠 보냄
  function sendLong(c, head, blocks, silent) {
    let cur = head; const foot = '\n\n<a href="' + APP + '">매매일지 열기</a>';
    for (const b of blocks) { if (cur !== head && (cur + '\n\n' + b).length > 3500) { send(c, cur + foot, silent); cur = head; } cur += '\n\n' + b; }
    if (cur !== head) send(c, cur + foot, silent);
  }

  // ---- 공시·뉴스 ----
  const list = (j) => Array.isArray(j) ? j.reduce((a, x) => a.concat(x && Array.isArray(x.items) ? x.items : [x]), []) : (j && (j.items || j.disclosures || j.list)) || [];
  const notiUrl = (c) => 'https://m.stock.naver.com/api/stock/' + c + '/disclosure?pageSize=10&page=1';
  const newsUrl = (c) => 'https://m.stock.naver.com/api/news/stock/' + c + '?pageSize=20&page=1';
  // 네이버 공시 제목은 '(주)회사명 제목' 꼴. 회사명은 떼어 내고, DART 이름 대조용으로 따로 둔다
  const corp = (t) => { const m = /^(?:(?:\(주\)|주식회사)\s*(\S+)|(\S+?)\s*(?:\(주\)|주식회사))\s+(.+)$/.exec(t); return m ? { name: m[1] || m[2], rest: m[3] } : { name: '', rest: t }; };
  function parseNoti(j, h) {
    return list(j).map((x) => ({ h, corp: corp(plain(x.title)).name, id: String(x.disclosureId || x.id || ''), title: corp(plain(x.title)).rest, at: stamp(x.datetime || x.date), by: plain(x.author || ''), url: 'https://m.stock.naver.com/domestic/stock/' + h.c + '/notice/' + (x.disclosureId || x.id) })).filter((x) => x.id && x.title);
  }
  // DART 최근 공시(전체 회사 50건): 네이버에 없는 정기보고서·지분공시 등 보충. 거래소 공시(접수번호 9번째 자리 8·9)와 주요사항보고서는 네이버에 있어 제외
  function parseDart(xml, by) {
    return (String(xml).match(/<item>[\s\S]*?<\/item>/g) || []).map((b) => { const g = (t) => plain((new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>').exec(b) || [])[1]);
      const m = /^\([^)]*\)\s*(.+?) - (.+)$/.exec(g('title')), no = (/rcpNo=(\d{14})/.exec(g('link')) || [])[1], h = m && by[flat(m[1])], ms = Date.parse(g('dc:date'));
      return h && no && !/[89]/.test(no[8]) && !/주요사항보고서/.test(m[2]) ? { h, id: no, title: m[2], at: stamp(kst(isNaN(ms) ? env.now() : ms).slice(0, 16)), by: 'DART', url: 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + no } : null; }).filter(Boolean);
  }
  function parseNews(j, h) {
    return list(j).map((x) => ({ h, id: String((x.officeId || '') + (x.articleId || x.id || '')), title: plain(x.titleFull || x.title), at: stamp(x.datetime), by: plain(x.officeName || ''), url: x.officeId && x.articleId ? 'https://n.news.naver.com/mnews/article/' + x.officeId + '/' + x.articleId : (x.mobileNewsUrl || '') }))
      .filter((x) => x.id && x.title && x.url && flat(x.title).includes(flat(h.n)));   // 제목에 종목명이 있는 기사만
  }
  // 같은 사건을 다룬 비슷한 제목 묶기(두 글자 조각 겹침)
  const grams = (s) => { const t = flat(s), g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const similar = (a, b) => { const p = grams(a), q = grams(b); let n = 0; p.forEach((g) => { if (q.has(g)) n++; }); return n / Math.max(1, Math.min(p.size, q.size)) >= 0.5; };

  function collect(kind, hold, since) {
    const seenKey = 'seen_' + kind, seen = get(seenKey, null), S = new Set((seen || '').match(/.{7}/g) || []);
    const reqs = hold.map((h) => ({ url: (kind === 'noti' ? notiUrl : newsUrl)(h.c), headers: UA }));
    if (kind === 'noti') reqs.push({ url: 'https://dart.fss.or.kr/api/todayRSS.xml', headers: UA });
    const res = env.fetchAll(reqs), dart = kind === 'noti' ? res.pop() : null;
    const all = []; let bad = 0;
    res.forEach((r, i) => { const j = r.code === 200 ? json(r) : null; if (!j) { bad++; return; } all.push(...(kind === 'noti' ? parseNoti : parseNews)(j, hold[i])); });
    if (hold.length && bad > hold.length / 2) throw new Error((kind === 'noti' ? '공시' : '뉴스') + ' 조회 실패(' + bad + '/' + hold.length + ')');
    if (dart && dart.code === 200) { const by = {}; hold.forEach((h) => { by[flat(h.n)] = h; if (!/0$/.test(h.c)) by[flat(h.n).replace(/\d*우b?$/, '')] = h; }); all.forEach((x) => { if (x.corp) by[flat(x.corp)] = x.h; }); all.push(...parseDart(dart.text, by)); }
    const fresh = []; const add = [];
    for (const x of all) { if (x.at < since) continue; const k = hash(kind + x.id + x.h.c); if (S.has(k)) continue; S.add(k); add.push(k); fresh.push(x); }
    fresh.sort((a, b) => (a.at < b.at ? -1 : 1));
    // 새 표시는 보낸 뒤에 저장한다. 전송이 실패하면 다음 번에 다시 보낸다.
    return { fresh, commit: () => { if (add.length || !seen) set(seenKey, ((seen || '') + add.join('')).slice(-7 * 1200)); } };   // 속성 한 칸 9KB 제한
  }
  const byStock = (L) => { const m = {}; L.forEach((x) => (m[x.h.c] = m[x.h.c] || []).push(x)); return Object.values(m); };
  // 종목명 옆 현재가·등락률. 알림을 보낼 종목만 조회하고, 못 받으면 이름만 보낸다
  function prices(codes) {
    const m = {}; if (!codes.length) return m;
    try { env.fetchAll(codes.map((c) => ({ url: 'https://m.stock.naver.com/api/stock/' + c + '/basic', headers: UA }))).forEach((r, i) => {
      const j = r.code === 200 ? json(r) : null, v = j && Number(j.fluctuationsRatio); if (!j || !j.closePrice || j.fluctuationsRatio == null || isNaN(v)) return;
      m[codes[i]] = ' ' + esc(j.closePrice) + '원 ' + (v > 0 ? '🔴 +' : v < 0 ? '🔵 -' : '⚪ ') + Math.abs(v).toFixed(2) + '%' + (j.marketStatus === 'CLOSE' ? ' (종가)' : '');
    }); } catch (e) { /* 시세가 없어도 알림은 보낸다 */ }
    return m;
  }
  const name = (h, P) => '<b>' + esc(h.n) + '</b>' + (P[h.c] || '');
  const hm = (at) => at.slice(4, 6) + '/' + at.slice(6, 8) + (at.slice(8, 12) === '0000' ? '' : ' ' + at.slice(8, 10) + ':' + at.slice(10, 12));

  function check() {
    const now = env.now(), k = kst(now), hour = Number(k.slice(11, 13));
    if (hour < DAY_FROM || hour >= DAY_TO) return 'night';
    const tok = login(), c = readConf(tok);
    if (c.enabled === false) return 'off';
    if (!c.tgToken) return 'no-bot';
    if (!c.tgChat) {
      c.tgChat = findChat(c); if (!c.tgChat) return 'no-chat';
      writeConf(tok, { tgChat: c.tgChat });
      send(c, '✅ 연결됐습니다.\n\n보유 종목의 <b>공시는 약 5분</b>, <b>뉴스는 약 30분</b> 간격으로 확인해 이 대화로만 보냅니다(00~06시 제외).\n지금부터 새로 나오는 것만 알려 드립니다.');
    }
    if (!get('begin', null)) set('begin', stamp(k.slice(0, 16)));
    const hold = (c.hold || []).filter((h) => h && /^[0-9][0-9A-Z]{5}$/.test(h.c || ''));
    if (!hold.length) return 'no-hold';
    // 새로 산 종목의 지난 공시가 쏟아지지 않게, 시작 이후이면서 최근 36시간 것만
    const old = stamp(kst(now - 36 * 3600e3).slice(0, 16)), begin = get('begin', old), since = begin > old ? begin : old;
    // 공시에 시각 없이 날짜만 오면 그날 0시로 읽히므로 날짜 단위로 비교
    const n = collect('noti', hold, since.slice(0, 8) + '0000');
    if (get('seen_noti', null) === null) n.commit();   // 첫 실행은 지금까지 나온 것을 '본 것'으로만 표시
    else if (n.fresh.length) { const G = byStock(n.fresh), P = prices(G.map((L) => L[0].h.c)); sendLong(c, '📢 <b>새 공시 ' + n.fresh.length + '건</b>', G.map((L) => name(L[0].h, P) + '\n' + L.map((x) => '· <a href="' + esc(x.url) + '">' + esc(x.title) + '</a> ' + hm(x.at)).join('\n'))); n.commit(); }
    else n.commit();
    if (now - get('newsAt', 0) >= (NEWS_EVERY - 2) * 60e3) {
      const first = get('seen_news', null) === null, w = collect('news', hold, since);
      const by = {}; w.fresh.forEach((x) => { const L = by[x.h.c] = by[x.h.c] || []; if (!L.some((y) => similar(y.title, x.title))) L.push(x); });
      const P = first ? {} : prices(Object.keys(by));
      const blocks = Object.values(by).map((L) => { const more = L.length - NEWS_PER_STOCK; return name(L[0].h, P) + '\n' + L.slice(-NEWS_PER_STOCK).map((x) => '· <a href="' + esc(x.url) + '">' + esc(x.title) + '</a>' + (x.by ? ' <i>' + esc(x.by) + '</i>' : '')).join('\n') + (more > 0 ? '\n<a href="https://m.stock.naver.com/domestic/stock/' + L[0].h.c + '/news">그 밖에 ' + more + '건</a>' : ''); });
      if (!first && blocks.length) sendLong(c, '📰 <b>보유 종목 뉴스</b>', blocks, true);
      w.commit(); set('newsAt', now);
    }
    return 'ok';
  }
  // 같은 오류가 이어질 때 하루 한 번만 본인에게 알림
  function run() {
    try { const r = check(); set('fails', 0); return r; }
    catch (e) {
      const n = get('fails', 0) + 1; set('fails', n); const day = kst(env.now()).slice(0, 10);
      if (n >= 6 && get('warned', '') !== day) { try { const c = readConf(login()); if (c.tgChat) { send(c, '⚠️ 알림 확인이 30분 넘게 실패하고 있습니다.\n' + esc(e.message), true); set('warned', day); } } catch (_) {} }
      return 'error: ' + e.message;
    }
  }
  return { run, check };
}
if (typeof module !== 'undefined') module.exports = { createAlert };
