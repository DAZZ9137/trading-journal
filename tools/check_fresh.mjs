// 갱신할 필요가 있는지 판단 → GITHUB_OUTPUT에 run=true/false
// GitHub 예약 실행은 몇 시간씩 늦게 돌아서 하루에 여러 번 걸어 두고, 이미 최신이면 여기서 건너뛴다
import { readFile, appendFile } from 'node:fs/promises';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; trading-journal/1.0)' };
const kstOf = (t) => new Date(t + 9 * 3600e3).toISOString();
const now = kstOf(process.env.NOW ? Date.parse(process.env.NOW) : Date.now()), hm = now.slice(11, 16), wd = new Date(now).getUTCDay();
async function decide() {
  // 평일 08:00~15:40에는 시세가 아직 종가가 아니므로 저장하지 않는다(수동·push 실행 포함)
  if (wd >= 1 && wd <= 5 && hm >= '08:00' && hm < '15:40') return [false, '장중'];
  if (process.env.EVENT !== 'schedule') return [true, '직접 실행'];
  try {
    const f = async (n) => JSON.parse(await readFile(n, 'utf8'));
    const ymd = (t) => kstOf(t).slice(0, 10).replace(/-/g, '');
    const r = await fetch(`https://m.stock.naver.com/front-api/external/chart/domestic/info?symbol=005930&requestType=1&startTime=${ymd(Date.now() - 20 * 864e5)}&endTime=${ymd(Date.now())}&timeframe=day`, { headers: UA, signal: AbortSignal.timeout(15000) });
    const last = [...(await r.text()).matchAll(/\["(\d{4})(\d\d)(\d\d)"/g)].map((x) => `${x[1]}-${x[2]}-${x[3]}`).sort().pop();
    if (!last) return [true, '거래일 확인 실패'];
    const p = await f('prices.json'), h = await f('history.json'), i = await f('market-index.json');
    const ok = p.asOf === last && kstOf(Date.parse(p.updatedAt)).slice(0, 16) >= last + 'T15:40' && h.d.at(-1) === last && i.d.at(-1) === last;
    return [!ok, `최근 거래일 ${last} · 저장된 종가 ${p.asOf}`];
  } catch (e) { return [true, '확인 실패: ' + e.message]; }
}
const [run, why] = await decide();
console.log(run ? '갱신' : '건너뜀', '·', why);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `run=${run}\n`);
