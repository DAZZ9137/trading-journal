// 국내 전 종목(코스피·코스닥)의 투자 지표 재료 → fund.json. 종목검색결과 탭의 'AI 종목 분석'이 쓴다(브라우저에서는 네이버를 직접 부를 수 없음)
// 분석할 종목만 골라 받지 않는다: 공개 저장소에 무엇을 보는지 드러나지 않게 하기 위함 (collect_prices.mjs와 같은 원칙)
// PER·PBR·시가총액은 앱이 종가로 계산하므로, 여기에는 주당 값과 분기 실적만 담는다
//   f: 코드 → [EPS, BPS, 주당배당금, 52주최고, 52주최저, 평균목표가, 외국인비율, 주식수(백만), 예상EPS, 분기, 매출, 전년, 영업이익, 전년, 순이익, 전년, ROE, 부채비율, 당좌비율]
//   v: 코드 → [전일 대비 %, 거래대금(억)] · vd: v의 거래일(장중에 돌면 넣지 않음)
import { writeFile, readFile } from 'node:fs/promises';
const OUT = process.argv[2] || 'fund.json', LIMIT = Number(process.env.LIMIT) || Infinity; // LIMIT: 시험용
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' }, B = 'https://m.stock.naver.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => { const n = Number(String(v ?? '').replace(/[,배%원]/g, '')); return v == null || v === '' || v === '-' || !Number.isFinite(n) ? null : n; };
async function get(u) { for (let i = 0; i < 3; i++) { try { const r = await fetch(B + u, { headers: UA, signal: AbortSignal.timeout(15000) }); if (r.status === 404 || r.status === 409) return null; if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } catch (e) { if (i === 2) return null; await sleep(700 * (i + 1)); } } }
const old = await readFile(OUT, 'utf8').then(JSON.parse).catch(() => ({ f: {} }));
const kst = new Date(Date.now() + 9 * 3600e3), hm = kst.toISOString().slice(11, 16), wd = kst.getUTCDay(), live = wd >= 1 && wd <= 5 && hm >= '08:00' && hm < '15:40';
const L = [], days = {};
for (const m of ['KOSPI', 'KOSDAQ']) for (let pg = 1; pg < 60; pg++) { const s = (await get(`/api/stocks/marketValue/${m}?page=${pg}&pageSize=100`))?.stocks || []; for (const x of s) if (x.stockEndType === 'stock') { L.push(x); const d = String(x.localTradedAt || '').slice(0, 10); days[d] = (days[d] || 0) + 1; } if (s.length < 100) break; }
if (L.length < 1500) { console.error('종목 목록이 너무 적습니다. 저장하지 않습니다.', L.length); process.exit(1); }
const f = {}, v = {}, T = L.slice(0, LIMIT); let i = 0, miss = 0;
await Promise.all(Array.from({ length: 10 }, async () => { while (i < T.length) {
  const x = T[i++], c = x.itemCode, px = num(x.closePrice), mv = num(x.marketValue);
  if (!live) v[c] = [num(x.fluctuationsRatio), num(String(x.accumulatedTradingValue ?? '').replace(/,/g, '')) == null ? null : Math.round(num(x.accumulatedTradingValue)) / 100];
  const [it, fq] = await Promise.all([get(`/api/stock/${c}/integration`), get(`/api/stock/${c}/finance/quarter`)]);
  if (!it) { miss++; if (old.f[c]) f[c] = old.f[c]; continue; }
  const t = Object.fromEntries((it.totalInfos || []).map((y) => [y.key, y.value])), fi = fq?.financeInfo;
  const q = (fi?.trTitleList || []).filter((y) => y.isConsensus === 'N').map((y) => y.key), now = q.at(-1), ago = now && String(Number(now) - 100);
  const g = (n, k) => num(fi?.rowList?.find((r) => r.title === n)?.columns?.[k]?.value), p2 = (n) => now ? [g(n, now), g(n, ago)] : [null, null];
  f[c] = [num(t.EPS), num(t.BPS), num(t['주당배당금']), num(t['52주 최고']), num(t['52주 최저']), num(it.consensusInfo?.priceTargetMean), num(t['외인소진율']), px && mv ? Math.round(mv * 1e8 / px / 1e4) / 100 : null, num(t['추정EPS']), now ? Number(now) : null, ...p2('매출액'), ...p2('영업이익'), ...p2('당기순이익'), now ? g('ROE', now) : null, now ? g('부채비율', now) : null, now ? g('당좌비율', now) : null];
} }));
const n = Object.keys(f).length; console.log('저장', n, '/', T.length, '· 실패', miss, live ? '· 장중이라 등락률·거래대금 제외' : '');
if (miss > T.length * 0.2) { console.error('실패가 많아 저장하지 않습니다(접속 차단 의심).'); process.exit(1); }
const vd = live ? '' : Object.entries(days).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
const s = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
await writeFile(OUT, JSON.stringify({ src: '네이버 증권', vd, f: s(f), v: s(v) }));
