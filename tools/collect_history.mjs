// 국내 전 종목(prices.json에 있는 코드) 최근 25거래일 종가 → history.json (보유 탭 '차트 모아보기'용)
// 보유 종목만 골라 받지 않는다: 공개 저장소에 무엇을 들고 있는지 드러나지 않게 하기 위함 (collect_prices.mjs와 같은 원칙)
// 매번 전체를 새로 받는다: 액면분할·권리락이 있으면 과거 종가도 수정주가로 바뀌기 때문
import { readFile, writeFile } from 'node:fs/promises';
const OUT = process.argv[2] || 'history.json', KEEP = 25;
const LIMIT = Number(process.env.LIMIT) || Infinity; // 시험용: 앞의 몇 종목만
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kst = new Date(Date.now() + 9 * 3600e3), today = kst.toISOString().slice(0, 10), hm = kst.getUTCHours() * 60 + kst.getUTCMinutes();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const from = ymd(new Date(kst - 50 * 864e5)), to = ymd(kst);
// 응답 형식: ["YYYYMMDD", 시가, 고가, 저가, 종가, 거래량, 외국인소진율]
async function bars(code) {
  const url = `https://m.stock.naver.com/front-api/external/chart/domestic/info?symbol=${code}&requestType=1&startTime=${from}&endTime=${to}&timeframe=day`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = new Map();
      for (const x of (await r.text()).matchAll(/\["(\d{4})(\d\d)(\d\d)",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)/g)) { const d = `${x[1]}-${x[2]}-${x[3]}`, c = Number(x[4]); if (c > 0 && !(d === today && hm < 15 * 60 + 40)) m.set(d, c); } // 장중 값은 종가가 아니므로 뺀다
      return m;
    } catch (e) { if (i === 2) return null; await sleep(800 * (i + 1)); }
  }
}
const base = await bars('005930'); // 거래일 기준: 삼성전자 일봉
if (!base || base.size < 10) { console.error('거래일을 확인하지 못했습니다. 저장하지 않습니다.'); process.exit(1); }
const d = [...base.keys()].sort().slice(-KEEP);
const codes = Object.keys(JSON.parse(await readFile('prices.json', 'utf8')).p).slice(0, LIMIT);
const h = {}; let i = 0, fail = 0;
await Promise.all(Array.from({ length: 8 }, async () => { while (i < codes.length) { const c = codes[i++], m = await bars(c); if (!m) { fail++; continue; } const a = d.map((x) => m.get(x) ?? null); if (a.some((v) => v != null)) h[c] = a; } }));
const n = Object.keys(h).length;
console.log('저장', n, '/', codes.length, '종목 · 실패', fail, '·', d[0], '~', d[d.length - 1]);
if (n < codes.length * 0.8) { console.error('일봉이 너무 적게 모였습니다(접속 차단 의심). 저장하지 않습니다.'); process.exit(1); }
await writeFile(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), src: '네이버 증권', d, h }));
