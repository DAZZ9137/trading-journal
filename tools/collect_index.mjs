// 코스피·코스닥 일별 종가 → market-index.json (주간·월간 흐름, 연간 월별 지수 비교, 결제일→매매일 계산의 거래일 달력)
import { readFile, writeFile } from 'node:fs/promises';
const OUT = process.argv[2] || 'market-index.json', FROM = '20250101';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kst = new Date(Date.now() + 9 * 3600e3), today = kst.toISOString().slice(0, 10), hm = kst.getUTCHours() * 60 + kst.getUTCMinutes();
// 응답 형식: ["YYYYMMDD", 시가, 고가, 저가, 종가, 거래량, 외국인소진율]
async function bars(symbol) {
  const url = `https://m.stock.naver.com/front-api/external/chart/domestic/info?symbol=${symbol}&requestType=1&startTime=${FROM}&endTime=${today.replace(/-/g, '')}&timeframe=day`;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = new Map();
      for (const x of (await r.text()).matchAll(/\["(\d{4})(\d\d)(\d\d)",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)/g)) { const d = `${x[1]}-${x[2]}-${x[3]}`, c = Number(x[4]); if (c > 0 && !(d === today && hm < 15 * 60 + 40)) m.set(d, c); } // 장중 값은 종가가 아니므로 뺀다
      return m;
    } catch (e) { if (i === 2) throw e; await sleep(800 * (i + 1)); }
  }
}
const old = JSON.parse(await readFile(OUT, 'utf8'));
const k = await bars('KOSPI'), q = await bars('KOSDAQ');
const d = [...k.keys()].filter((x) => q.has(x)).sort();
// 이미 있던 거래일이 하나라도 빠졌으면 응답이 잘린 것이므로 저장하지 않는다(거래일 달력이 틀어지면 매매일 계산도 틀어짐)
const have = new Set(d), lost = old.d.filter((x) => !have.has(x));
if (lost.length) { console.error('기존 거래일이 빠졌습니다. 저장하지 않습니다:', lost.length, lost.slice(0, 5)); process.exit(1); }
console.log('저장', d.length, '거래일 ·', d[0], '~', d[d.length - 1]);
await writeFile(OUT, JSON.stringify({ src: '네이버 증권', updatedAt: d[d.length - 1], d, k: d.map((x) => k.get(x)), q: d.map((x) => q.get(x)) }));
