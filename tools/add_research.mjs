// 종목검색결과 탭에 분석 결과를 추가한다: node tools/add_research.mjs 입력.json [research.json]
// 저장소가 공개라 내용은 암호화해서만 올린다. 공개키는 research.json의 pub, 여는 키는 앱의 Firestore(meta/research)에만 있다. 입력.json은 커밋하지 말 것.
// 입력: 배열 [{at:"2026-12-30T00:44"(한국 시간), name, code, theme:["분야·테마"], head(한 줄 결론), sec:[[제목,[문장]]], src:[[이름,https 주소]], srcNote, more:[[항목,값,설명]]}]
// 시장·주가 흐름·지표는 네이버 증권에서 지금 값을 받아 채우므로 분석 직후에 실행한다. 컨테이너에서는 NODE_USE_ENV_PROXY=1 필요.
// 같은 날짜·같은 종목을 다시 넣으면 앱은 at이 늦은 것(같으면 나중에 넣은 것)만 보여 준다.
import { readFileSync, writeFileSync } from "node:fs";
import { webcrypto as wc } from "node:crypto";
const [,, inp, out="research.json"] = process.argv;
const L = JSON.parse(readFileSync(inp,"utf8")), F = JSON.parse(readFileSync(out,"utf8"));
if(!Array.isArray(L)||!L.length) throw Error("입력이 빈 배열입니다");
const strs = a => Array.isArray(a)&&a.every(x=>typeof x==="string");
for(const x of L){
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(x.at)||!/^[0-9A-Z]{6}$/.test(x.code)||!x.name||!x.head||!strs(x.theme)||!x.theme.length||!Array.isArray(x.sec)||!x.sec.every(s=>s[0]&&strs(s[1]))) throw Error("형식 오류: "+(x.name||x.code||"이름 없음"));
  for(const s of x.src||[]) if(!/^https:\/\//.test(s[1])) throw Error("출처 주소 오류: "+x.name);
}
const get = async u => { const r = await fetch("https://m.stock.naver.com"+u,{headers:{"User-Agent":"Mozilla/5.0"},signal:AbortSignal.timeout(15000)}); if(!r.ok) throw Error("HTTP "+r.status+" "+u); return r.text(); };
const num = v => { const n = Number(String(v??"").replace(/[,배%원]/g,"")); return v==null||v===""||v==="-"||!Number.isFinite(n)?null:n; };
const kst = new Date(Date.now()+9*3600e3), today = kst.toISOString().slice(0,10), ymd = d => d.toISOString().slice(0,10).replace(/-/g,"");
async function fill(x){
  const api = "/api/stock/"+x.code;
  const bs = JSON.parse(await get(api+"/basic")), it = JSON.parse(await get(api+"/integration"));
  if(bs.stockName.replace(/\s/g,"")!==x.name.replace(/\s/g,"")) throw Error(`종목번호 확인: ${x.code}는 ${bs.stockName} (입력 ${x.name})`);
  const T = Object.fromEntries(it.totalInfos.map(t=>[t.key,t.value]));
  const bars = [...(await get(`/front-api/external/chart/domestic/info?symbol=${x.code}&requestType=1&startTime=${ymd(new Date(kst-366*864e5))}&endTime=${ymd(kst)}&timeframe=day`)).matchAll(/\["(\d{4})(\d\d)(\d\d)",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)/g)].map(m=>[`${m[1]}-${m[2]}-${m[3]}`,Number(m[4])]).filter(b=>b[1]>0);
  if(!bars.length) throw Error("일봉 없음: "+x.name);
  x.market = bs.stockEndType==="etf"?"ETF":{0:"KOSPI",1:"KOSDAQ"}[bs.sosok]||"";
  x.asOf = bars.at(-1)[0]; x.live = x.asOf===today&&kst.getUTCHours()*60+kst.getUTCMinutes()<15*60+40; // 장중에 넣은 값 표시용
  x.close = bars.at(-1)[1]; x.chart = { d:bars.map(b=>b[0].slice(2).replace(/-/g,"")).join(","), c:bars.map(b=>b[1]) };
  x.k = { chg:num(bs.fluctuationsRatio), cap:T["시총"], per:num(T.PER), eps:num(T.EPS), pbr:num(T.PBR), dy:num(T["배당수익률"]), hi:num(T["52주 최고"]), lo:num(T["52주 최저"]), tp:num(it.consensusInfo?.priceTargetMean), bps:num(T.BPS), fper:num(T["추정PER"]), fr:num(T["외인소진율"]), val:T["대금"]||"", vol:num(T["거래량"]) };
  let fi=null; try{ fi = JSON.parse(await get(api+"/finance/quarter")).financeInfo; }catch(e){ console.error(x.name,"분기 실적 없음",e.message); }
  if(fi){
    const q = fi.trTitleList.filter(t=>t.isConsensus==="N").map(t=>t.key), now = q.at(-1), ago = String(Number(now)-100);
    const v = (n,k) => num(fi.rowList.find(r=>r.title===n)?.columns?.[k]?.value);
    if(now) Object.assign(x.k,{ q:now, sales:[v("매출액",now),v("매출액",ago)], op:[v("영업이익",now),v("영업이익",ago)], net:[v("당기순이익",now),v("당기순이익",ago)], roe:v("ROE",now), debt:v("부채비율",now), quick:v("당좌비율",now) });
  }
}
for(const x of L) await fill(x);
const b64 = u => Buffer.from(u).toString("base64");
const EC = { name:"ECDH", namedCurve:"P-256" };
const pub = await wc.subtle.importKey("jwk", { kty:"EC", crv:"P-256", ...F.pub }, EC, false, []);
const e = await wc.subtle.generateKey(EC, true, ["deriveKey"]);
const key = await wc.subtle.deriveKey({ name:"ECDH", public:pub }, e.privateKey, { name:"AES-GCM", length:256 }, false, ["encrypt"]);
const iv = wc.getRandomValues(new Uint8Array(12));
const ct = await wc.subtle.encrypt({ name:"AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(L)));
F.items.push({ e:b64(await wc.subtle.exportKey("raw", e.publicKey)), iv:b64(iv), ct:b64(ct) });
writeFileSync(out, JSON.stringify(F));
console.log(`${L.length}종목 추가, 묶음 ${F.items.length}개`);
