// 국내 전 종목(코스피·코스닥 주식 + ETF) 최근 거래일 종가 → prices.json
// 보유 종목만 골라 받지 않는다: 공개 저장소에 무엇을 들고 있는지 드러나지 않게 하기 위함 (셀프자산관리와 같은 원칙)
import { writeFile } from 'node:fs/promises';
const OUT = process.argv[2] || 'prices.json';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return isFinite(n) && n > 0 ? n : null; };
async function get(url, type = 'json', tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { headers: UA }); if (r.status === 404) return null; if (!r.ok) throw new Error('HTTP ' + r.status); return type === 'json' ? await r.json() : await r.text(); }
    catch (e) { if (i === tries - 1) { console.warn('실패', url, e.message); return null; } await sleep(800 * (i + 1)); }
  }
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); } })); }
const p = {}, mk = {}, nm = {}, dates = {};
const need = [];
for (const m of ['KOSPI', 'KOSDAQ']) {
  for (let pg = 1; pg < 60; pg++) {
    const j = await get(`https://m.stock.naver.com/api/stocks/marketValue/${m}?page=${pg}&pageSize=100`);
    const list = j?.stocks || [];
    for (const s of list) { if (!s.itemCode) continue; mk[s.itemCode] = m; if (s.stockName) nm[s.itemCode] = s.stockName; const c = num(s.closePrice); if (c) { p[s.itemCode] = c; const d = String(s.localTradedAt || '').slice(0, 10); if (d) dates[d] = (dates[d] || 0) + 1; } else need.push(s.itemCode); }
    if (list.length < 100) break;
  }
}
// ETF 목록은 EUC-KR 응답이라 바이트로 받아 직접 디코딩
let etf = null; try { const r = await fetch('https://finance.naver.com/api/sise/etfItemList.nhn', { headers: UA }); const buf = await r.arrayBuffer(); let t = new TextDecoder('utf-8').decode(buf); if (t.includes('\uFFFD')) t = new TextDecoder('euc-kr').decode(buf); etf = JSON.parse(t); } catch (e) { console.warn('ETF 목록 실패', e.message); }
for (const e of etf?.result?.etfItemList || []) { if (!e.itemcode) continue; mk[e.itemcode] = 'ETF'; if (e.itemname) nm[e.itemcode] = e.itemname; const c = num(e.nowVal); if (c) p[e.itemcode] = c; else need.push(e.itemcode); }
console.log('목록', Object.keys(mk).length, '종가', Object.keys(p).length, '추가 조회', need.length);
// 목록에 종가가 없으면 일봉으로 보충 ("YYYYMMDD|시|고|저|종|량")
await pool(need, 8, async (c) => {
  const x = await get(`https://fchart.stock.naver.com/sise.nhn?symbol=${c}&timeframe=day&count=2&requestType=0`, 'text');
  const all = [...(x || '').matchAll(/data="(\d{8})\|[^|]*\|[^|]*\|[^|]*\|([\d.]+)\|/g)]; const last = all[all.length - 1];
  if (last) { p[c] = Number(last[2]); const d = `${last[1].slice(0, 4)}-${last[1].slice(4, 6)}-${last[1].slice(6, 8)}`; dates[d] = (dates[d] || 0) + 1; }
});
// 기준일: 삼성전자 일봉의 마지막 거래일. 장중(15:40 전)에 돌면 오늘 봉은 아직 종가가 아니므로 직전 거래일로 표시
let asOf = Object.entries(dates).sort((a, b) => b[1] - a[1])[0]?.[0];
{ const x = await get('https://fchart.stock.naver.com/sise.nhn?symbol=005930&timeframe=day&count=2&requestType=0', 'text');
  const ds = [...(x || '').matchAll(/data="(\d{8})\|/g)].map((m) => `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`);
  const kst = new Date(Date.now() + 9 * 3600e3), today = kst.toISOString().slice(0, 10), hm = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  if (ds.length) asOf = ds[ds.length - 1] === today && hm < 15 * 60 + 40 ? (ds[ds.length - 2] || asOf) : ds[ds.length - 1];
  if (asOf === today && hm < 15 * 60 + 40) { const d = new Date(today + 'T00:00:00Z'); do { d.setUTCDate(d.getUTCDate() - 1); } while ([0, 6].includes(d.getUTCDay())); asOf = d.toISOString().slice(0, 10); } }
const n = Object.keys(p).length;
console.log('저장', n, '종목 · 기준일', asOf);
if (n < 1500) { console.error('종가가 너무 적게 모였습니다(접속 차단 의심). 저장하지 않습니다.'); process.exit(1); }
await writeFile(OUT, JSON.stringify({ asOf, updatedAt: new Date().toISOString(), src: '네이버 증권', p, m: mk, n: nm }));
