(function(){
'use strict';
const $ = s => document.querySelector(s);
const VF = window.Vex && window.Vex.Flow;
const clamp = (v,a,b) => Math.min(b, Math.max(a, v));
const params = new URLSearchParams(location.search);
if (params.has('demo')){
  const report = msg => { const d=document.createElement('pre'); d.className='dev-err'; d.textContent=msg; document.body.prepend(d); };
  window.addEventListener('error', e => report(`${e.message} @${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', e => report('promise: '+(e.reason && (e.reason.stack || e.reason))));
}

/* ---------- 파이썬 연결 (개발용 미리보기에서는 가짜 API) ---------- */
let API = null;
function devApi(){
  return {
    recent: async () => [], choose_file: async () => null, transcribe: async () => false,
    open: async () => ({path:'demo', name:params.get('name')||'demo.wav', media:params.get('media')||'', isVideo:false,
      ...await (async () => { const j = await (await fetch(params.get('demo'))).json();   // 저장된 작업 파일(result+edits)도 열 수 있다
        return j.result ? {result:j.result, edits:j.edits||null} : {result:j, edits:null}; })()}),
    save_edits: async () => true, forget_edits: async () => true, make_proxy: async () => ({error:'dev'}), pitch_shift: async () => ({error:'dev'}),
    save_musicxml: async x => { window.__xml = x; return null; }, save_pdf: async p => { window.__pdf = p; return null; }, reveal: async () => {},
    yt_info: async () => ({id:'jNQXAC9IVRw', title:'Me at the zoo', duration:19, uploader:'jawed', url:'https://www.youtube.com/watch?v=jNQXAC9IVRw'}),
    yt_download: async () => false, yt_cancel: async () => true, get_pref: async () => null, set_pref: async () => true,
  };
}

/* ---------- 상태 ---------- */
const SETTINGS = ['jazzReading','engrave','barAnchor','readable','bpm','autoBpm','offset','follow','ts','key','grid','triplet','noteLen','fill','graces','arpeggio','voices','chords','chordFix','shift','handMode','minVel','minConf','split','zoom'];
const DEFAULTS = {jazzReading:true,engrave:true,barAnchor:null,readable:true, key:'auto', ts:'4/4', grid:3, triplet:true, noteLen:'key', fill:6, graces:true, arpeggio:true, voices:true, chords:true, chordFix:[], shift:0, handMode:'auto', minVel:12, minConf:0.6, split:60, follow:true};
const S = {path:null, name:'', isVideo:true, duration:0, notes:[], pedals:[], result:null,
  bpm:100, autoBpm:100, offset:0, zoom:72, ...DEFAULTS,
  sel:null, source:'raw'};
let nid = 1;

/* ---------- 음 이름, 조 ---------- */
const SH=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'], FL=['C','D♭','D','E♭','E','F','G♭','G','A♭','A','B♭','B'];
const VSH=['c','c#','d','d#','e','f','f#','g','g#','a','a#','b'], VFL=['c','db','d','eb','e','f','gb','g','ab','a','bb','b'];
const KEYS=[['C',0,0],['G',7,0],['D',2,0],['A',9,0],['E',4,0],['B',11,0],['F#',6,0],['F',5,1],['Bb',10,1],['Eb',3,1],['Ab',8,1],['Db',1,1]]
  .map(([id,pc,f]) => ({id,pc,flats:!!f}));
const FIFTHS={C:0,G:1,D:2,A:3,E:4,B:5,'F#':6,F:-1,Bb:-2,Eb:-3,Ab:-4,Db:-5};
const keyLabel = k => { const N=k.flats?FL:SH; return `${N[k.pc]}장조 / ${N[(k.pc+9)%12]}단조`; };
const majorName = k => (k.flats?FL:SH)[k.pc]+'장조';
const pitchName = (p,flats) => (flats?FL:SH)[p%12] + (Math.floor(p/12)-1);
const vfKey = (p,flats) => (flats?VFL:VSH)[p%12] + '/' + (Math.floor(p/12)-1);
const MAJ=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88], MIN=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function corr(a,b){ const ma=a.reduce((s,x)=>s+x,0)/12, mb=b.reduce((s,x)=>s+x,0)/12; let n=0,da=0,db=0;
  for(let i=0;i<12;i++){ n+=(a[i]-ma)*(b[i]-mb); da+=(a[i]-ma)**2; db+=(b[i]-mb)**2; } return n/(Math.sqrt(da*db)||1); }
function detectKey(off=0){   // off: 음높이에 더해 판정 (조옮김한 곡을 원래 높이로 되돌려 볼 때 -S.shift)
  const h = new Array(12).fill(0); S.notes.filter(visible).forEach(n => h[(n.p+off+120)%12] += n.d);
  let best = {r:-2, pc:0, minor:false};
  for (let pc=0; pc<12; pc++){
    const hv = Array.from({length:12}, (_,i) => h[(i+pc)%12]);
    const rM=corr(hv,MAJ), rm=corr(hv,MIN);
    if (rM>best.r) best={r:rM,pc,minor:false};
    if (rm>best.r) best={r:rm,pc,minor:true};
  }
  const key = KEYS.find(k => k.pc === (best.minor ? (best.pc+3)%12 : best.pc));
  return {key, pc:best.pc, minor:best.minor, name:(key.flats?FL:SH)[best.pc] + (best.minor?'단조':'장조')};
}
/* 조옮김: S.shift = 원래 높이에서 몇 반음 옮겼는지 (-6~+5). 음(S.notes)·기준선·고친 코드는 옮긴 높이로 저장하고,
 * 원본 소리는 같은 만큼 옮긴 소리 파일을 만들어 영상 소리 대신 들려준다 */
const nearShift = d => { d = ((d % 12) + 12) % 12; return d > 5 ? d - 12 : d; };
const keyOfPc = pc => KEYS.find(k => k.pc === ((pc % 12) + 12) % 12);

const visible = n => n.v >= S.minVel;
let AUTOHAND = new Map();                          // 자동 양손 판정 결과 (음 id → 'L'|'R')
const autoHand = n => (S.handMode==='auto' && AUTOHAND.get(n.id)) || (n.p >= S.split ? 'R' : 'L');
const handOf = n => n.hand || autoHand(n);
let GRACE = {main:new Map(), ids:new Set()};       // 꾸밈음: 주음 id → [꾸밈음들], 꾸밈음 id 모음
let ROLLS = new Map();                              // 긁어 친 화음: 음 id → {t: 묶은 시각, dir}
const needsReview = n => n.c < S.minConf && !n.ok;
const byId = id => S.notes.find(n => n.id === id);

/* ---------- 박 찾기: 템포 추정 + 박 추적(동적계획법) ---------- */
const EFS = 100;               // 박 추적용 시간 해상도 (초당 100칸)
const TIGHT = 100;             // 템포가 갑자기 바뀌는 것을 얼마나 막을지
let ENV = new Float32Array(1), BEATS = [0, 0.6], DEV_BEATS = null;
function onsetEnvelope(){
  const N = Math.ceil((Math.max(S.duration, lastNoteEnd()) + 3) * EFS);
  const raw = new Float32Array(N);
  for (const n of S.notes){ if (!visible(n)) continue; const i = Math.round(n.t*EFS); if (i>=0 && i<N) raw[i] += 0.3 + n.v/127; }
  const k=[0.06,0.24,0.4,0.24,0.06], out=new Float32Array(N);
  for (let i=0;i<N;i++){ let s=0; for (let j=-2;j<=2;j++){ const x=i+j; if (x>=0 && x<N) s+=raw[x]*k[j+2]; } out[i]=s; }
  return out;
}
function estimateTempo(env){
  const sc=[]; let bestLag=60, best=-1;
  for (let lag=25; lag<=150; lag++){
    let s=0; for (let i=0;i+lag<env.length;i++) s+=env[i]*env[i+lag];
    const bpm=6000/lag, w=Math.exp(-0.5*Math.pow(Math.log2(bpm/110)/0.9,2));
    sc[lag]=s*w; if (sc[lag]>best){ best=sc[lag]; bestLag=lag; }
  }
  if (best <= 0) return 100;                       // 음이 없으면 템포를 알 수 없다
  let lag=bestLag;
  if (sc[lag-1]!==undefined && sc[lag+1]!==undefined){ const a=sc[lag-1], b=sc[lag], c=sc[lag+1], den=a-2*b+c; if (den<0) lag += 0.5*(a-c)/den; }
  return clamp(Math.round(6000/lag), 40, 200);
}
function trackBeats(){
  const spb = 60/S.bpm, end = Math.max(S.duration, lastNoteEnd()) + 2*spb;
  const uniform = () => { BEATS=[]; for (let t=S.offset; t<=end || BEATS.length<2; t+=spb) BEATS.push(t); };
  if (DEV_BEATS){ BEATS = DEV_BEATS.slice(); let l=BEATS[BEATS.length-1]; while (l < end){ l += spb; BEATS.push(l); } return; }   // 점검용: 밖에서 준 박
  if (!S.follow){ uniform(); return; }
  const env=ENV, N=env.length, P=spb*EFS, a0=clamp(Math.round(S.offset*EFS),0,N-1);
  let mean=0; for (let i=0;i<N;i++) mean+=env[i]; mean/=N;
  let sd=0; for (let i=0;i<N;i++) sd+=(env[i]-mean)**2; sd=Math.sqrt(sd/N)||1;
  const score=new Float32Array(N).fill(-1e9), back=new Int32Array(N).fill(-1);
  score[a0]=env[a0]/sd;
  const lo=Math.max(1,Math.round(P*0.5)), hi=Math.round(P*2);
  for (let t=a0+lo; t<N; t++){
    let best=-1e9, bi=-1;
    for (let u=Math.max(a0,t-hi); u<=t-lo; u++){
      const s=score[u]; if (s<-1e8) continue;
      const d=Math.log((t-u)/P), v=s-TIGHT*d*d;
      if (v>best){ best=v; bi=u; }
    }
    if (bi>=0){ score[t]=best+env[t]/sd; back[t]=bi; }
  }
  let lastOn=a0; for (const n of S.notes) if (visible(n)) lastOn=Math.max(lastOn, Math.round(n.t*EFS));
  let e=-1, eb=-1e9;
  for (let t=Math.max(a0,lastOn-Math.round(P)); t<=Math.min(N-1,lastOn+Math.round(P)); t++) if (score[t]>eb){ eb=score[t]; e=t; }
  const fr=[]; while (e>=0){ fr.push(e); if (e===a0) break; e=back[e]; }
  if (!fr.length || fr[fr.length-1]!==a0){ uniform(); return; }
  BEATS = fr.reverse().map(f => f/EFS);
  let last = BEATS[BEATS.length-1];
  while (last < end || BEATS.length<2){ last += spb; BEATS.push(last); }
}
function beatPos(t){
  const B=BEATS, n=B.length;
  if (t < B[0]) return (t-B[0])/(B[1]-B[0]);
  if (t >= B[n-1]) return n-1 + (t-B[n-1])/(B[n-1]-B[n-2]);
  let lo=0, hi=n-1; while (hi-lo>1){ const m=(lo+hi)>>1; if (B[m]<=t) lo=m; else hi=m; }
  return lo + (t-B[lo])/(B[lo+1]-B[lo]);
}
function timeAt(bp){
  const B=BEATS, n=B.length;
  if (bp < 0) return B[0] + bp*(B[1]-B[0]);
  if (bp >= n-1) return B[n-1] + (bp-n+1)*(B[n-1]-B[n-2]);
  const i=Math.floor(bp); return B[i] + (bp-i)*(B[i+1]-B[i]);
}
function avgTempo(){
  const lastBeat = beatPos(lastNoteEnd()), k = clamp(Math.floor(lastBeat), 1, BEATS.length-1);
  return Math.round(60*k/(BEATS[k]-BEATS[0]));
}

/* ---------- 분석: 박에 맞추기 → 마디 나누기 ---------- */
const TPB = 24;                                   // 한 박 = 24틱 (2·3·4·8 분할 모두 정수)
const T8 = TPB/2, T16 = TPB/4, T32 = TPB/8, TR = TPB/3, T6 = TPB/6;   // 8분, 16분, 32분, 셋잇단 8분, 6잇단 16분음표
const gridTicks = () => S.grid*TPB/12;             // 설정값(가장 짧은 음표, 쉼표 채우기)은 1박 = 12 단위로 저장돼 있다
const CHORD_TOGETHER = 0.05;                       // 이 시간(초) 안에 시작한 음은 함께 친 화음으로 본다
const BPMEAS = {'4/4':4,'3/4':3,'2/4':2,'6/8':3};
let A = null;

// 지속 페달을 밟고 있는 동안 뗀 음은 페달을 뗄 때까지 울린다
function pedalEnd(n){
  const off = n.t+n.d;
  for (const e of S.pedals) if (e.type==='sustain' && off>=e.t && off<e.t+e.d) return e.t+e.d;
  return off;
}
// 음 길이 쓰는 방식: 'key' = 건반을 누른 길이대로, 'sound' = 페달로 울리는 만큼 길게
const keyLen = () => S.noteLen !== 'sound';
const soundingEnd = n => keyLen() ? n.t+n.d : pedalEnd(n);

/* 긁어 친 화음(아르페지오): 화음을 아래에서 위로(또는 위에서 아래로) 빠르게 차례로 쳐서, 앞 음을 누른 채 쌓은 것.
 * 한 화음으로 묶어 같은 박자 칸에 두고 물결선을 붙인다 (따로 쓰면 짧은 음표·붙임줄·두 성부가 얽혀 읽기 어렵다).
 * 조건: 서로 다른 세 음 넘게, 이웃 간격 ROLL_STEP초 안, 전체 펼침 ROLL_MIN~ROLL_SPAN초, 음높이가 한 방향,
 * 마지막 음을 칠 때 앞 음이 모두 눌려 있음. 같은 간격으로 더 이어지면 긁기가 아니라 펼친 화음(분산화음) 음형이라 묶지 않는다.
 * 양손에 걸쳐도 된다. 물결선은 아래에서 위로 ROLL_MARK초 넘게 펼친 것만 붙인다. 위에서 아래로 펼친 것은 대개 오른손이 먼저 치고
 * 왼손이 살짝 늦은 것이라, ROLL_DOWN초 안이면 한 화음으로 묶기만 하고 그보다 길면 그대로 둔다.
 * 돌려주는 값: Map(음 id → {t: 묶은 화음을 둘 시각, dir: 1 위로 / -1 아래로, mark: 물결선을 붙일지}) */
const ROLL_STEP = 0.09, ROLL_SPAN = 0.2, ROLL_MIN = 0.03, ROLL_TOGETHER = 0.025, ROLL_MARK = 0.05, ROLL_DOWN = 0.06;
function findRolls(vis){
  const out = new Map();
  if (!S.arpeggio) return out;
  const ns = [...vis].sort((a,b) => a.t-b.t || a.p-b.p), cl = [];   // cl: 거의 같이 친 음 묶음
  for (const n of ns){ const c = cl[cl.length-1]; if (c && n.t - c.t <= ROLL_TOGETHER) c.ns.push(n); else cl.push({t:n.t, ns:[n]}); }
  const lo = c => Math.min(...c.ns.map(n => n.p)), hi = c => Math.max(...c.ns.map(n => n.p));
  const G = gridTicks(), qErr = t => { const k = beatPos(t)*TPB; return Math.abs(k - Math.round(k/G)*G); };
  for (let i=0; i+1<cl.length; i++){
    for (const dir of [1, -1]){
      const ok = (a, b) => b.t-a.t <= ROLL_STEP && (dir > 0 ? lo(b) > hi(a) : hi(b) < lo(a));
      let j = i+1;
      while (j < cl.length && cl[j].t - cl[i].t <= ROLL_SPAN && ok(cl[j-1], cl[j])) j++;
      const g = cl.slice(i, j), last = g[g.length-1], span = last.t - g[0].t;
      if (g.length < 2 || span < ROLL_MIN || (dir < 0 && span > ROLL_DOWN)) continue;
      if (j < cl.length && ok(last, cl[j])) continue;                       // 같은 방향으로 더 이어지는 음형
      const members = g.flatMap(c => c.ns);
      if (new Set(members.map(n => n.p)).size < 3) continue;
      if (members.length===3 && members.some(a=>members.some(b=>b.t-a.t>.025 &&
          handOf(a)===handOf(b) && Math.abs(a.p-b.p)<=2 && a.d<.18))) continue;
      // 양손이 조금 어긋났을 뿐, 어느 손도 펼쳐 치지 않은 경우
      if (['L','R'].every(h=>g.filter(c=>c.ns.some(n=>handOf(n)===h)).length<2)) continue;
      if (!g.slice(0, -1).every(c => c.ns.every(n => n.t + n.d >= last.t + 0.02))) continue;   // 앞 음을 누른 채
      const at = g.reduce((b, c) => qErr(c.t) < qErr(b.t) - 0.5 ? c : b, g[0]).t;   // 박자 칸에 가장 잘 맞는 음의 시각에 둔다
      members.forEach(n => out.set(n.id, {t:at, dir, mark: dir > 0 && span >= ROLL_MARK}));
      i = j - 1; break;
    }
  }
  return out;
}

/* 꾸밈음: 아주 짧은 음이 같은 손의 더 긴 음 바로 앞에 가까운 음높이로 붙어 있으면 꾸밈음으로 본다.
 * 짧은 음이 2~3개 이어진 뒤 주음이 오면 꾸밈음 묶음으로 본다. */
// 한 손의 타건 묶음끼리 비교한다. 같은 화음의 다른 음이 사이에 있어도 해결음을 찾는다.
function findGraces(vis){
  const main=new Map(), ids=new Set(), anchors=new Map();
  if (!S.graces) return {main,ids,anchors};
  for (const h of ['R','L']){
    const events=[];
    for (const n of vis.filter(n=>handOf(n)===h && !ROLLS.has(n.id)).sort((a,b)=>a.t-b.t || a.p-b.p)){
      const last=events[events.length-1];
      if (last && n.t-last.t<.038 && !last.notes.some(x=>Math.abs(x.p-n.p)<=2 && n.t-x.t>=.025)) last.notes.push(n);
      else events.push({t:n.t,notes:[n]});
    }
    for (let i=0;i+1<events.length;i++){
      if(S.readable){
        const a=events[i],b=events[i+1], beat=timeAt(beatPos(a.t)+1)-a.t;
        const gap=(b.t-a.t)/beat;
        // A crushed octave has to resolve as a unit, including its quieter key.
        if(a.notes.length===2 && b.notes.length===2 &&
           Math.abs(a.notes[0].p-a.notes[1].p)===12 && gap>.08 && gap<.31 &&
           a.notes.every(g=>!g.noGrace && !main.has(g.id) && g.d<beat*.30 &&
             b.notes.some(n=>n.p===g.p+1 && !main.has(n.id))) &&
           (!events[i+2] || events[i+2].t-b.t>beat*.4)){
          for(const g of a.notes){
            const m=b.notes.find(n=>n.p===g.p+1);
            ids.add(g.id);main.set(m.id,[g]);
          }
          continue;
        }
      }
      const start=events[i], beat=timeAt(beatPos(start.t)+1)-start.t;
      const limit=Math.min(.15,beat*.29);
      for (const g of start.notes){
        if (g.noGrace || ids.has(g.id) || main.has(g.id) || (g.d>Math.min(.18,beat*.38) && !(S.readable && (start.notes.length>1 && g.d<beat*.9 || start.notes.length===1 && g.d<beat*.5)))) continue;
        const chain=[g];
        let cur=g;
        for (let j=i+1;j<events.length && j<=i+3;j++){
          const e=events[j], gap=e.t-events[j-1].t;
          if (gap>limit+.012) break;
          const m=e.notes.filter(n=>!ids.has(n.id) && !main.has(n.id))
            .sort((a,b)=>Math.abs(a.p-cur.p)-Math.abs(b.p-cur.p))[0];
          if (!m) break;
          const step=Math.abs(m.p-cur.p);
          if (!step || step>4 || m.t-cur.t<.024 || m.t-cur.t>limit) break;
          const next=events[j+1], prev=events[i-1];
          const before=prev ? start.t-prev.t : Infinity, after=next ? next.t-e.t : Infinity;
          const tight=gap<Math.min(.096,beat*.195);
          const crush=start.notes.length>1 && step===1 && (!S.readable || start.notes.every(n=>Math.abs(n.p-g.p)>=9 || n===g) || g.d>=gap*.65) && (g.d<=gap+.06 || (m.d<g.d*.65 && gap<beat*.24)) &&
            !start.notes.some(n=>n.p===m.p);
          const stableBass=h==='L' && g.p<S.split-5 && e.notes.length>1;
          if (stableBass) break;
          const quick=step<=2 && m.t-cur.t<.096 && tight && m.d>=.075 && after>gap*1.35;
          const lead=g.d<=Math.min(.115,beat*.225) && m.d>=Math.max(.14,g.d*1.65);
          // 등간격 런과 옥타브 교대는 작은 음표로 축약하지 않는다.
          const prior=events[i-2];
          const onPulse=prior && Math.abs(prev.t-prior.t-before)<.025 &&
            Math.abs(before-gap)<.025 && prev.notes.some(n=>Math.abs(n.p-g.p)<=4);
          const regular=chain.length===1 && ((before<gap*1.35 && after<gap*1.35) || onPulse);
          // 세 음 이상 등간격으로 계속되는 스케일은 꾸밈음 사슬이 아니다.
          if (chain.length>1 && before<gap*1.35 && after<gap*1.35) break;
          const turn=next && after<Math.min(.105,beat*.21) &&
            next.notes.some(n=>Math.abs(n.p-m.p)<=2 && n.p!==m.p);
          const phase=beatPos(g.t);
          const target=beatPos(m.t);
          const crossing=Math.floor((phase+.04)/BPMEAS[S.ts])!==Math.floor((target+.04)/BPMEAS[S.ts]);
          // Retain metrical approaches into a new bar and distinct inner voices.
          if(S.readable && chain.length===1 && step===1 && start.notes.length>=2 &&
            gap<beat*.28 && (crossing || (g.d>m.d*1.6 && g.d>beat*.38)) && !start.notes.some(n=>n.p===m.p)){
            main.set(m.id,chain);ids.add(g.id);
            if(!crossing) anchors.set(m.id,start.t);
            break;
          }
          if(S.readable && chain.length===1 && step===1 && start.notes.length===1 &&
             g.p>m.p && gap<beat*.16 && before>beat*.45 && after>beat*.5 &&
             g.d<beat*.5 && m.d<beat*.15 && !m.noGrace){
            main.set(m.id,chain);ids.add(g.id);break;
          }
          if(g.d>Math.min(.18,beat*.38))break;
          if(S.readable && chain.length===1 && gap>beat*.17 && start.notes.length>1 &&
             before<beat*.32 && after<beat*.33 && step===1)break;
          if(S.readable && chain.length===1 && gap>beat*.17 &&
             ((step>1 && start.notes.length>1) || crossing || (step>1 && (before<beat*.2 || (g.d>beat*.12 && !(step===2 && m.d>beat*.55 && before>beat*.28)))) || (crush && gap>beat*.265 && g.d>=.14))) break;
          // Keep chromatic motion inside an even scalar run full-sized.
          if(S.readable && chain.length===1 && regular && !crush && prior &&
             Math.abs(prev.t-prior.t-gap)<beat*.07 && before<beat*.32 && after<beat*.32 &&
             Math.abs(prev.notes[0].p-g.p)<=3)break;
          const slide=S.readable && [1,3,8,10].includes((g.p-S.shift+120)%12) && m.p===g.p+1 && chain.length===1 && step===1 && start.notes.length===1 &&
            gap<beat*.31 && g.d<=beat*.27 && (before>beat*.33 || Math.abs(phase-Math.round(phase))<.04 || after<beat*.29) && m.d>.085 && (before>gap*1.22 || g.d<gap*.55) &&
            (after>gap*1.22 || g.d<gap*.65);
          if ((!regular || crush || (slide && after<beat*.31 && before<beat*.23)) && !turn && (crush || slide || quick || lead || (chain.length>1 && tight && m.d>=.11 && after>gap*1.4))){
            main.set(m.id,chain);
            for (const n of chain) ids.add(n.id);
            // 화음 안에서 미끄러진 음은 나머지 화음과 한자리에 기보한다.
            if (start.notes.some(n=>n!==g && (n.d>e.t-start.t+.015 || (S.readable && n.d>gap*.75 && after<beat*.23 && n.p>m.p)) && !ids.has(n.id)) && !(S.readable && chain.length===1 && g.p<m.p && start.notes.length===2 && Math.abs(start.notes[0].p-start.notes[1].p)===6 && gap<beat*.25 && gap>beat*.18))
              anchors.set(m.id,start.t);
            break;
          }
          if (m.noGrace || m.d>.165 || !tight || step>2 || !turn) break;
          chain.push(m); cur=m;
        }
      }
    }
  }
  return {main,ids,anchors};
}

/* ---------- 코드(화음 이름): 박마다 울리는 음을 화음 틀에 맞추고, 동적계획법으로 너무 자주 바뀌지 않게 ---------- */
// 화음 틀: 이름, 뼈대 음 [근음에서의 반음, 역할], 함께 울려도 틀리지 않은 텐션(9·11·13음 등), 복잡도 부담 (같은 소리면 단순한 화음을 고른다)
// 역할: r 근음, t 3음(sus는 4음), f 5음, a 화음 성격을 정하는 5음(♭5·♯5, 6코드의 5음), s 7음(6코드는 6음)
const CHORDS = [
  ['',     [[0,'r'],[4,'t'],[7,'f']],          [2],           0],
  ['m',    [[0,'r'],[3,'t'],[7,'f']],          [2],           0],
  ['7',    [[0,'r'],[4,'t'],[7,'f'],[10,'s']], [1,2,3,6,8,9], 0.06],
  ['M7',   [[0,'r'],[4,'t'],[7,'f'],[11,'s']], [2,9],         0.06],
  ['m7',   [[0,'r'],[3,'t'],[7,'f'],[10,'s']], [2,5,9],       0.06],
  ['m7♭5', [[0,'r'],[3,'t'],[6,'a'],[10,'s']], [2,5,8],       0.12],
  ['dim7', [[0,'r'],[3,'t'],[6,'a'],[9,'s']],  [],            0.14],
  ['dim',  [[0,'r'],[3,'t'],[6,'a']],          [],            0.16],
  ['aug',  [[0,'r'],[4,'t'],[8,'a']],          [],            0.16],
  ['sus4', [[0,'r'],[5,'t'],[7,'f']],          [2],           0.08],
  ['7sus4',[[0,'r'],[5,'t'],[7,'f'],[10,'s']], [2,9],         0.1],
  ['6',    [[0,'r'],[4,'t'],[7,'a'],[9,'s']],  [2],           0.12],
  ['m6',   [[0,'r'],[3,'t'],[7,'a'],[9,'s']],  [2],           0.14]];
const CHORD_MISS = {r:0.15, t:0.25, f:0.1, a:0.25, s:0.2};   // 뼈대 음이 (거의) 안 울릴 때의 부담
const CHORD_TENSION = 0.6, CHORD_OUT = 0.9;                  // 텐션은 뼈대 음의 6할만큼 맞는 음으로, 밖의 음은 9할만큼 틀린 음으로 친다
const CHORD_BASS = {r:0.3, x:-0.1, o:-0.2};                  // 베이스가 근음이면 가산, 텐션·밖의 음이면 감산 (그 밖의 뼈대 음이면 0.05)
const BASS_MAX = 55, BASS_KEEP = 2;   // G3 아래 음을 베이스로 본다. 베이스를 새로 치지 않은 박은 직전 베이스(2박 안에 친 것)가 이어진다
const CHORD_CANDS = [];
for (let r=0; r<12; r++) for (const [kind, core, tens, cx] of CHORDS){
  const role = new Array(12).fill('o');            // 음마다 이 화음에서의 역할: 뼈대 역할 / 'x' 텐션 / 'o' 밖의 음
  for (const t of tens) role[(t+r)%12] = 'x';
  for (const [iv, ro] of core) role[(iv+r)%12] = ro;
  CHORD_CANDS.push({root:r, kind, role, pcs:core.map(([iv]) => (iv+r)%12), cx});
}
const CHORD_CHANGE = {bar:.32, half:.55, beat:1.08};     // 코드를 바꾸는 부담: 마디 처음 < 마디 가운데 < 그 밖의 박
// 코드 근음 철자는 조표에 맞춘다 (C장조에서 B♭7·F♯m7♭5, A장조에서 C♯m·G♯7)
function chordSpell(key){
  const n = key.flats ? (key.pc*5)%12 : (key.pc*7)%12, N = [...FL];   // n: 조표의 ♭ 또는 ♯ 개수
  if (key.flats){ if (n < 3) N[6] = 'F♯'; }
  else { N[6] = 'F♯'; if (n >= 2) N[1] = 'C♯'; if (n >= 3) N[8] = 'G♯'; if (n >= 4) N[3] = 'D♯'; if (n >= 5) N[10] = 'A♯'; }
  return N;
}
/* 슬래시 코드의 베이스 철자: 화음음이면 근음에서 몇 번째 음인지에 맞춘다 (A7/C♯: A의 3음이라 D♭이 아니라 C♯) */
const LETTERS = 'CDEFGAB', NATURAL = [0,2,4,5,7,9,11], DEGREE_STEPS = [0,1,1,2,2,3,4,4,4,5,6,6];   // 반음 간격 → 글자 몇 칸 위
function bassSpell(root, bass, N){
  const L = LETTERS.indexOf(N[root][0]), letter = (L + DEGREE_STEPS[(bass-root+12)%12]) % 7;
  const acc = ((bass - NATURAL[letter]) % 12 + 18) % 12 - 6;   // -6~5
  return acc===0 ? LETTERS[letter] : acc===1 ? LETTERS[letter]+'♯' : acc===-1 ? LETTERS[letter]+'♭' : N[bass];   // 겹올림·겹내림은 피한다
}
const chordName = (c, key) => { if (c.label) return c.label; const N = chordSpell(key);
  return N[c.root] + c.kind + (c.bass!==null && c.bass!==c.root ? '/'+bassSpell(c.root, c.bass, N) : ''); };

/* 사용자가 적은 코드 이름 → {root, kind, bass, label}. 'Bb7', 'C#m7b5', 'Cmaj7', 'F/A', 'C9'처럼 적어도 된다.
 * 틀에 없는 이름(C9, Cm11 등)은 가장 가까운 틀(7, m7)로 판정에 쓰고, 화면에는 적은 그대로 보여 준다. 알아볼 수 없으면 null */
const PC_OF = {C:0, D:2, E:4, F:5, G:7, A:9, B:11};
function parseChord(text){
  const m = String(text).trim().match(/^([A-Ga-g])([b♭#♯]?)([^/]*?)\s*(?:\/\s*([A-Ga-g])([b♭#♯]?))?$/);
  if (!m) return null;
  const acc = a => a==='b'||a==='♭' ? -1 : a==='#'||a==='♯' ? 1 : 0, sym = a => ({b:'♭','♭':'♭','#':'♯','♯':'♯'})[a] || '';
  const L = m[1].toUpperCase(), root = (PC_OF[L] + acc(m[2]) + 12) % 12;
  const q = m[3].trim().replace(/b(?=\d)/g,'♭').replace(/#(?=\d)/g,'♯'), t = q.replace(/[()]/g,'');
  let kind = '';
  if (/^(m7♭5|min7♭5|-7♭5|ø)/.test(t)) kind = 'm7♭5';
  else if (/^(dim7|°7|o7)/.test(t)) kind = 'dim7';
  else if (/^(dim|°|o)/.test(t)) kind = 'dim';
  else if (/^(aug|\+)/.test(t)) kind = 'aug';
  else if (/^(maj|M|Δ)/.test(t)) kind = /^(maj|M|Δ)6/.test(t) ? '6' : /\d/.test(t) ? 'M7' : '';
  else if (/^(min|m|-)/.test(t)){ const r = t.replace(/^(min|m|-)/, ''); kind = /^6/.test(r) ? 'm6' : /^(7|9|11|13)/.test(r) ? 'm7' : 'm'; }
  else if (/^(7|9|11|13)/.test(t)) kind = /sus/.test(t) ? '7sus4' : '7';
  else if (/^sus/.test(t)) kind = 'sus4';
  else if (/^6/.test(t)) kind = '6';
  const bass = m[4] ? (PC_OF[m[4].toUpperCase()] + acc(m[5]) + 12) % 12 : null;
  return {root, kind, bass, label: L + sym(m[2]) + q + (m[4] ? '/' + m[4].toUpperCase() + sym(m[5]) : '')};
}

// 박 하나의 음 무게(seg)가 화음 틀(c)에 얼마나 맞는지
function chordFit(seg, c, inKey){
  if (!seg.tot) return 0;
  let core = 0, tens = 0, out = 0, miss = 0;
  for (let pc=0; pc<12; pc++){
    const x = seg.w[pc]/seg.tot, ro = c.role[pc];
    if (ro==='o') out += x; else if (ro==='x') tens += x; else { core += x; if (x < 0.04) miss += CHORD_MISS[ro]; }
  }
  let bass = seg.low < Infinity ? c.role[seg.low%12] : null;
  if (bass==='t' && c.kind.includes('sus')) bass = 'x';   // sus 코드의 4음이 베이스면 G7sus4/C처럼 어색한 이름이 된다
  const bs = bass===null ? 0 : CHORD_BASS[bass] ?? 0.05;
  // 각 박 시작에 실제로 함께 친 화음과 전위 베이스를 우선한다.
  const attack = seg.attack;
  let attackFit=0;
  if (attack && attack.size>=3){
    const exact=c.pcs.length===attack.size && c.pcs.every(p=>attack.has(p));
    if (exact) attackFit=.68 + (seg.attackBass===c.root ? .34 : 0);
    else if (!attack.has(c.root) && !attack.has((c.root+7)%12)) attackFit=-.18;
  }
  return attackFit + core + CHORD_TENSION*tens - CHORD_OUT*out - miss - c.cx + inKey + bs;
}
let CHORD_SEGS = null;   // 마지막 판정의 박별 음 무게와 조 (코드 고치기 창에서 후보를 고를 때 쓴다)
function detectChords(vis, key){
  const bm = BPMEAS[S.ts], nBeats = Math.max(1, Math.ceil(beatPos(lastNoteEnd())) + 1);
  // 박마다 울리는 음의 무게 (누른 동안은 그대로, 페달로만 울리는 동안은 절반. 세게·낮게 친 음일수록 무겁게, 높은 멜로디는 가볍게)
  const segs = Array.from({length:nBeats}, () => ({w:new Array(12).fill(0), tot:0, low:Infinity, keys:[]}));
  for (const n of vis){
    if (GRACE.ids.has(n.id)) continue;
    const b0 = beatPos(n.t), bk = beatPos(n.t+n.d), b1 = Math.max(bk, beatPos(pedalEnd(n)));
    const reg = handOf(n)==='L' ? (n.p<55?1.75:1.35) : n.p>=72?.55:.9;
    for (let b = Math.max(0, Math.floor(b0)); b < Math.min(nBeats, Math.ceil(bk)); b++) segs[b].keys.push([b0, bk, n.p]);
    for (let b = Math.max(0, Math.floor(b0)); b < Math.min(nBeats, Math.ceil(b1)); b++){
      const ov = Math.min(b+1, b1) - Math.max(b, b0); if (ov <= 0.05) continue;
      const held = Math.max(0, Math.min(b+1, bk) - Math.max(b, b0));
      const passing = b0>b+.45 && bk-b0<.4;
      const pulse = b0>=b-.09 && b0<b+.16 && handOf(n)==='L';
      const wt = (Math.max(held,pulse?.28:0) + (ov-held)*.2) * (.5 + n.v/127) * reg * (passing ? .48 : 1);
      segs[b].w[n.p%12] += wt; segs[b].tot += wt;
      if (ov >= 0.25) segs[b].low = Math.min(segs[b].low, n.p);
      segs[b].byP = segs[b].byP || new Map(); segs[b].byP.set(n.p, (segs[b].byP.get(n.p)||0) + wt);
    }
  }
  // 짧게 끊은 재즈 화음도 유지하고, 박 끝의 경과 저음은 다음 박으로 분리한다.
  for (const [i,seg] of segs.entries()){
    const a=seg.keys.filter(([t])=>t>=i-.095 && t<i+.13);
    if (!a.length) continue;
    const t=Math.min(...a.map(x=>x[0]));
    const ps=a.filter(x=>x[0]-t<.095).map(x=>x[2]);
    seg.attack=new Set(ps.map(p=>p%12));
    seg.attackBass=Math.min(...ps)%12;
    if (seg.attack.size>=3) seg.struck=Math.min(...ps);
  }
  // 베이스: 박 안에서 친 낮은 음은 짧게 끊어 쳐도(엇박의 짧은 베이스) 베이스로 본다
  const lows = vis.filter(n => n.p < BASS_MAX && !GRACE.ids.has(n.id)).map(n => [n.p, beatPos(n.t)]).sort((a,b) => a[1]-b[1]);
  let li = 0, lastBass = null;
  segs.forEach((seg, b) => {
    let struck = Infinity;
    for (; li < lows.length && lows[li][1] < b+1; li++){ if (lows[li][1] >= b-0.1) struck = Math.min(struck, lows[li][0]); lastBass = lows[li]; }
    seg.low = seg.struck ?? Math.min(seg.low, struck);
    if (seg.low >= BASS_MAX && lastBass && lastBass[1] >= b - BASS_KEEP) seg.low = Math.min(seg.low, lastBass[0]);
  });
  // 건반을 실제로 동시에 누른 음이 없는 박은 멜로디뿐이라 코드를 정하지 않는다 (페달로 겹친 멜로디는 화음이 아니다).
  // 동시에 누름: 0.2박 넘게, 그리고 짧은 쪽 음 길이의 절반 넘게 겹침 (레가토로 살짝 겹쳐 이어 친 멜로디는 제외),
  // 또는 서로 다른 세 음 넘게 함께 침 (짧게 끊어 친 반주 화음)
  segs.forEach((seg, b) => {
    const ks = seg.keys, lo = b, hi = b+1;
    let poly = false;
    for (let i=0; i<ks.length && !poly; i++) for (let j=i+1; j<ks.length; j++){
      if (ks[i][0] >= lo-0.1 && new Set(ks.filter(x => Math.abs(x[0]-ks[i][0]) < 0.1).map(x => x[2]%12)).size >= 3){ poly = true; break; }
      const s0 = Math.max(ks[i][0], ks[j][0], lo), s1 = Math.min(ks[i][1], ks[j][1], hi);
      const shorter = Math.min(ks[i][1]-ks[i][0], ks[j][1]-ks[j][0]);
      if (s1 - s0 >= Math.max(0.2, shorter*0.5)){ poly = true; break; }
    }
    if (!poly){ seg.w.fill(0); seg.tot = 0; seg.byP = null; }
  });
  const scale = new Set([0,2,4,5,7,9,11].map(x => (x+key.pc)%12));   // 조의 음계 안 화음에 작은 가산점
  const inKey = CHORD_CANDS.map(c => c.pcs.every(pc => scale.has(pc)) ? 0.06 : 0);
  CHORD_SEGS = {segs, inKey, key};
  // 사용자가 고친 코드: 그 박은 그 코드로 정해 두고 앞뒤 박을 판정한다 ('' = 코드 없음)
  const fix = new Map();
  for (const f of S.chordFix || []){
    const k = Math.round(beatPos(f.t)); if (k < 0 || k >= nBeats) continue;
    const pc = f.name ? parseChord(f.name) : null;
    fix.set(k, pc ? {...pc, ci: CHORD_CANDS.findIndex(c => c.root===pc.root && c.kind===pc.kind)} : {none: !f.name, label: f.name});
  }
  const C = CHORD_CANDS.length, dp = [], back = [];
  for (let k=0; k<nBeats; k++){
    const cost = k%bm===0 ? CHORD_CHANGE.bar : (bm===4 && k%bm===2) ? CHORD_CHANGE.half : CHORD_CHANGE.beat;
    const cur = new Float64Array(C), bk = new Int32Array(C), fk = fix.get(k);
    let bestPrev = 0, bi = 0;
    if (k){ for (let c=0; c<C; c++) if (dp[k-1][c] > dp[k-1][bi]) bi = c; bestPrev = dp[k-1][bi]; }
    for (let c=0; c<C; c++){
      const stay = k ? dp[k-1][c] : 0;
      let change = k ? bestPrev - (segs[k].tot ? cost : .45) : 0;
      const next=CHORD_CANDS[c];
      let from=bi;
      if(k && segs[k].tot && (next.kind==='7'||next.kind===''||next.kind==='M7'||next.kind==='m')){
        const prior=CHORD_CANDS.findIndex(x=>x.root===(next.root+7)%12 && x.kind===(next.kind==='7'?'m7':'7'));
        if(prior>=0 && dp[k-1][prior]-cost+.18>change){change=dp[k-1][prior]-cost+.18; from=prior;}
      }
      if (stay >= change){ cur[c] = stay; bk[c] = c; } else { cur[c] = change; bk[c] = from; }
      cur[c] += fk && fk.ci >= 0 ? (c===fk.ci ? 0 : -100) : chordFit(segs[k], CHORD_CANDS[c], inKey[c]);
    }
    dp.push(cur); back.push(bk);
  }
  let c = 0; for (let x=0; x<C; x++) if (dp[nBeats-1][x] > dp[nBeats-1][c]) c = x;
  const path = new Array(nBeats);
  for (let k=nBeats-1; k>=0; k--){ path[k] = c; c = back[k][c]; }
  // 마디마다 첫머리(소리가 처음 나는 박)에, 그리고 마디 중간에 바뀌면 그 박에 쓴다. 베이스가 근음이 아닌 화음음이면 C/E처럼
  const out = []; let last = -1;
  for (let k=0; k<nBeats; k++){
    if (k%bm===0 && (!S.readable || k%(4*bm)===0)) last = -1;
    const fk = fix.get(k);
    if (fk){
      if (!fk.none) out.push({tick:k*TPB, root:fk.root ?? null, kind:fk.kind || '', bass:fk.bass ?? null, label:fk.label, fix:true});
      last = path[k]; continue;
    }
    if (!segs[k].tot || path[k]===last) continue;
    const old=CHORD_CANDS[last],now=CHORD_CANDS[path[k]];
    if(S.readable && old && k%bm && old.root===now.root &&
       [['','M7','6'],['m','m7','m6']].some(g=>g.includes(old.kind)&&g.includes(now.kind))) continue;
    // 베이스는 그 박에서 충분히 크게 울린 가장 낮은 음 (무게의 1할 이상)
    const strong = [...(segs[k].byP || new Map())].filter(([,w]) => w >= segs[k].tot*0.1).map(([p]) => p);
    const cd = CHORD_CANDS[path[k]];
    const low = segs[k].struck!=null && segs[k].struck<BASS_MAX ? segs[k].attackBass :
      strong.length && Math.min(...strong)<BASS_MAX ? Math.min(...strong)%12 : null;
    const sustained=segs[k].keys.some(([t,e,p])=>p<BASS_MAX && p%12===low && e-t>=.7) ||
      (segs[k+1]?.low%12===low && path[k+1]===path[k]);
    const slash = sustained && low!==null && cd.pcs.includes(low) && !(cd.kind.includes('sus') && cd.role[low]==='t');
    out.push({tick:k*TPB, root:cd.root, kind:cd.kind, bass: slash ? low : null});
    last = path[k];
  }
  return out;
}
// k번째 박에 어울리는 코드 후보 (코드 고치기 창)
function chordChoices(k, n=8){
  if (!CHORD_SEGS || !CHORD_SEGS.segs[k] || !CHORD_SEGS.segs[k].tot) return [];
  const {segs, inKey, key} = CHORD_SEGS, seg = segs[k];
  const low = seg.low < Infinity ? seg.low%12 : null;
  return CHORD_CANDS.map((c,i) => ({c, s:chordFit(seg, c, inKey[i])})).sort((a,b) => b.s-a.s).slice(0, n)
    .map(({c}) => chordName({root:c.root, kind:c.kind, bass: low!==null && c.pcs.includes(low) && low!==c.root ? low : null}, key));
}

/* 진단용: 한 박자 칸에 들어간 음의 손 벌림을 확인한다. 손 배분은 원래 타건 시각으로 계산한다. */
const slots = ns => ns.map(n => ({id:n.id, p:n.p, t:n.t, g:Math.round(beatPos(n.t)*TPB/gridTicks())}));

// Quantize the written part only. Keep distinct attacks and complete tuplet groups.
// Fit repeated octave strokes across beat boundaries. Never merge attacks.
function regularOctaves(qs,trip,six,fast){
  for(const h of ['L','R']){
    const ns=qs.filter(q=>q.h===h).sort((a,b)=>a.n.t-b.n.t);
    for(let i=0;i<ns.length;){
      let j=i+1;
      while(j<ns.length && Math.abs(ns[j].n.p-ns[j-1].n.p)===12 &&
        (j===i+1||ns[j].n.p===ns[j-2].n.p) && ns[j].n.t-ns[j-1].n.t<.16) j++;
      const run=ns.slice(i,j), first=run[0], last=run.at(-1);
      const span=last.tick-first.tick;
      if(run.length>=7 && span/(run.length-1)>3.32 && span/(run.length-1)<4.65){
        const start=Math.round(first.tick/T6)*T6;
        const end=start+(run.length-1)*T6;
        const lo=Math.floor(start/TPB),hi=Math.floor(end/TPB);
        const rest=ns.filter((q,k)=>(k<i||k>=j) && q.start>=lo*TPB && q.start<(hi+1)*TPB);
        if(start>=leadTicks && (!i||ns[i-1].start<start) && (j===ns.length||ns[j].start>end) &&
           rest.every(q=>q.start%T6===0 || Math.abs(q.tick-Math.round(q.tick/TPB)*TPB)<T32 ||
             (q.start>end+T6 && rest.filter(x=>x.start===q.start).length>=2 &&
              rest.every(x=>x.start===q.start || Math.abs(q.start-x.start)>T6))) && run.every((q,k)=>Math.abs(q.tick-start-k*T6)<T8*.65)){
          for(const q of rest) if(q.start>end+T6 && q.start%T6){
            q.start=Math.round(q.start/T6)*T6;
            q.end=Math.max(q.start+T6,Math.min((hi+1)*TPB,Math.round(q.end/T6)*T6));
            q.keyUp=q.end;
          }
          for(const q of rest) if(Math.abs(q.tick-Math.round(q.tick/TPB)*TPB)<T32){
            const dest=Math.round(q.tick/TPB)*TPB;
            if((dest<start||dest>end) && !rest.some(r=>r!==q && r.start===dest && r.n.p===q.n.p))q.start=dest;
          }
          for(let b=lo;b<=hi;b++){trip[h].add(b);six[h].add(b);fast[h].delete(b);}
          run.forEach((q,k)=>{
            q.start=start+k*T6;q.end=q.keyUp=q.start+T6;q.trip=true;q.fast=false;
          });
          // Resolve an incomplete final sextuplet into three eighth-note
          // triplets only when a pair of octave chords follows at the pulse.
          const edge=(hi+1)*TPB;
          const tail=ns.slice(j,j+4);
          if(end===edge-TPB+2*T6 && tail.length===4 && j+4<=ns.length &&
             tail[0].tick>last.tick+T8 && Math.abs(tail[0].tick-edge)<T16 &&
             Math.abs(tail[2].tick-edge-T8)<T8*.75 &&
             [0,2].every(k=>Math.abs(tail[k].tick-tail[k+1].tick)<1 &&
               Math.abs(tail[k].n.p-tail[k+1].n.p)===12) &&
             (!ns[j+4] || ns[j+4].start>=edge+TPB) && !trip[h].has(hi+1)){
            six[h].delete(hi);
            run.slice(-3).forEach((q,k)=>{q.start=edge-TPB+k*TR;q.end=q.keyUp=q.start+TR;});
            tail.forEach((q,k)=>{q.start=edge+(k<2?0:T8);q.end=q.keyUp=q.start+T8;q.trip=q.fast=false;});
          }
        }
      }
      i=j;
    }
  }
}
function simplifyReading(qs,trip,six,fast){
  for (const h of ['L','R']){
    const beats=new Map();
    for (const q of qs) if(q.h===h){
      const b=Math.floor(q.start/TPB);
      if(!beats.has(b)) beats.set(b,new Map());
      const row=beats.get(b);
      if(!row.has(q.start)) row.set(q.start,[]);
      row.get(q.start).push(q);
    }
    // Recognize recurring long-short pairs, including alternating bass and chords.
    const pairs=new Map();
    for(const [b,row] of beats){
      if(row.size!==2 || !row.has(b*TPB) || six[h].has(b) || fast[h].has(b)) continue;
      const off=[...row.keys()].find(t=>t!==b*TPB);
      const dt=off-b*TPB;
      if((dt===T8+T16 && row.get(off).some(q=>q.tick-b*TPB>16.5)) || row.get(off).length>1 || row.get(b*TPB).length>1 || dt<T8 || dt>T8+T16) continue;
      // Preserve deliberately dotted and explicitly ternary rhythms.
      if(trip[h].has(b) || row.get(off).some(q=>q.tick-b*TPB>17.4)) continue;
      const shape=g=>g.length>1?'chord':'single';
      pairs.set(b,{off,shape:shape(row.get(b*TPB))+shape(row.get(off))});
    }
    for(const [b,row] of beats){
      if(six[h].has(b) || fast[h].has(b)) continue;
      const pair=pairs.get(b);
      const recurring=pair && [-4,-2,-1,1,2,4].some(d=>pairs.get(b+d)?.shape===pair.shape) &&
        ![-1,1].some(d=>Math.abs(row.get(pair.off)[0].n.p-row.get(b*TPB)[0].n.p)<=2 && pairs.get(b+d)?.off===(b+d)*TPB+T8+T16 && pair.off===b*TPB+T8+T16);
      if(trip[h].has(b)) continue;
      const starts=[...row.keys()].sort((a,b)=>a-b);
      const target=starts.map(t=>{
        if(recurring && t===pair.off) return b*TPB+T8;
        const near=Math.round(t/T8)*T8;
        if(near>=(b+1)*TPB || row.size>2) return t;
        return row.get(t).every(q=>Math.abs(q.tick-near)<=T32+1) ? near : t;
      });
      if(new Set(target).size!==starts.length) continue;

      starts.forEach((t,i)=>{
        for(const q of row.get(t)){
          const delta=target[i]-t;
          q.start=target[i];
          for(const key of ['end','keyUp']){
            let end=q[key]+delta;
            if(recurring && end<=(b+1)*TPB) end=Math.max(q.start+T8,Math.round(end/T8)*T8);
            else if(end%T32 && !trip[h].has(Math.floor(end/TPB))) end=Math.round(end/T16)*T16;
            q[key]=Math.max(q.start+T32,end);
          }
        }
      });
    }
  }
}

// Phase of the bar is independent of the recording start. Preserve pickup attacks.
let leadTicks=0;
function alignBars(vis){
  const m=BPMEAS[S.ts];
  leadTicks=0;
  if(!vis.length || (!S.readable && S.barAnchor==null)) return;
  let phase=0;
  if(Number.isFinite(S.barAnchor)){
    const k=Math.max(0,Math.min(BEATS.length-2,Math.round(beatPos(S.barAnchor))));
    const shift=S.barAnchor-BEATS[k];
    BEATS=BEATS.map(t=>t+shift);
    phase=k%m;
  }else if(m===4 && S.ts==='4/4'){
    const rows=Array.from({length:Math.max(2,Math.min(64,BEATS.length))},()=>[]);
    for(const n of vis){
      const t=beatPos(n.t), k=Math.round(t);
      if(rows[k] && Math.abs(t-k)<.21) rows[k].push(n);
    }
    const weights=Array(m).fill(0), counts=Array(m).fill(0);
    let bassHits=0, prev=null;
    rows.forEach((ns,i)=>{
      counts[i%m]++;
      const bass=ns.filter(n=>n.p<BASS_MAX && handOf(n)==='L');
      if(!bass.length) return;
      const low=Math.min(...bass.map(n=>n.p));
      const pcs=new Set(ns.map(n=>n.p%12));
      const stable=pcs.has((low+7)%12) && (pcs.has((low+4)%12)||pcs.has((low+3)%12));
      weights[i%m]+=1+(low<48?.55:0)+(stable?1:0)+(prev!==low%12?.5:0)+Math.min(1,ns.length/6);
      prev=low%12; bassHits++;
    });
    if(bassHits>=5){
      const scores=weights.map((w,i)=>(w+.45*weights[(i+2)%m])/Math.max(1,counts[i]));
      // A short dominant pickup resolving to a full chord is strong downbeat evidence.
      const bass=i=>Math.min(...rows[i].map(n=>n.p));
      const root=bass(1);
      if(bass(0)<BASS_MAX && root<BASS_MAX && (bass(0)-root+120)%12===7 &&
         rows[1].some(n=>(n.p-root)%12===7) && rows[1].some(n=>[3,4].includes((n.p-root)%12))) scores[1]+=1.6;
      const best=scores.indexOf(Math.max(...scores));
      if(scores[best]>scores[0]+.38) phase=best;
    }
  }
  const pad=(m-phase)%m;
  leadTicks=pad*TPB;
  const step=BEATS[1]-BEATS[0];
  for(let i=0;i<pad;i++) BEATS.unshift(BEATS[0]-step);
}
// Optional editorial swing notation. Only the written grid changes. A
// recurring short backbeat in both hands is required, not just a 4/4 meter.
function jazzPhrasing(qs,trip,six,fast){
  if(!S.jazzReading || !S.readable || !keyLen() || gridTicks()!==T16 || S.ts!=='4/4')return;
  const group=h=>{
    const map=new Map();
    for(const q of qs)if(q.h===h){
      if(!map.has(q.start))map.set(q.start,[]);
      map.get(q.start).push(q);
    }
    return map;
  };
  const R=group('R'), L=group('L');
  const sorted=m=>[...m.keys()].sort((a,b)=>a-b);
  const rt=sorted(R), lt=sorted(L);
  const pulse=(m,times)=>compingPulse(times.map(t=>({start:t,keyUp:Math.max(...m.get(t).map(q=>q.keyUp))})));
  if(!pulse(L,lt) || !pulse(R,rt))return;
  const M=TPB*4;
  const put=(notes,t,d)=>{
    for(const q of notes){
      q.start=t;q.end=q.keyUp=t+d;q.beat=Math.floor(t/TPB);q.fast=q.trip=false;
    }
  };
  const beats=new Map(),bassBeats=new Map();
  for(const t of lt){
    const b=Math.floor(t/TPB);
    if(!bassBeats.has(b))bassBeats.set(b,[]);
    bassBeats.get(b).push(t);
  }
  for(const t of rt){
    const b=Math.floor(t/TPB);
    if(!beats.has(b))beats.set(b,[]);
    beats.get(b).push(t);
  }
  const simple=b=>!trip.R.has(b) && !six.R.has(b) && !fast.R.has(b);
  const stride=t=>L.get(t)?.length===1 && L.get(t)[0].n.d<.17;
  const off=TPB-T16;
  for(const [b,times] of beats){
    const t=b*TPB;
    if(t<leadTicks || six.R.has(b))continue;
    const [a,c,d]=times;
    const left=bassBeats.get(b)||[];
    // Distinguish a pickup or a turn with unequal accents from a
    // continuous triplet run. Leave actual repeated triplet beats intact.
    if(trip.R.has(b) && times.length===3 && a===t && c===t+TR && d===t+2*TR &&
       !trip.R.has(b-1) && !trip.R.has(b+1) && !trip.L.has(b) &&
       R.get(c).length===1 && R.get(d).length===1){
      const x=R.get(c)[0], y=R.get(d)[0];
      const opening=t%M===0 && !left.length && R.get(a).length===1 &&
        R.get(t+TPB)?.length>=2 && x.tick>c+.5 && y.n.d<x.n.d*.8;
      const closing=(b+1)%4===0 && R.get(a).length>=2 && left.length===2 &&
        left[0]===t && L.get(t).length>=2 && stride(left[1]) &&
        left[1]===t+off && Math.abs(y.tick-L.get(left[1])[0].tick)<2 &&
        Math.abs(x.n.p-y.n.p)<=2;
      if(opening || closing){
        trip.R.delete(b); fast.R.delete(b);
        const one=opening?T8:T16;
        put(R.get(a),t,one);put([x],t+one,T16);put([y],t+one+T16,TPB-one-T16);
        if(closing){
          put(L.get(t),t,T8);put(L.get(left[1]),t+T8,T8);
        }
      }
    }
    // A short chromatic neighbour after a sustained octave can produce one
    // isolated 32nd. Mark its short articulation, preserving raw playback.
    if(times.length===3 && a===t && c===t+off && d===c+T32 &&
       R.get(c).length===2 && R.get(d).length===1 && !beats.has(b+1) &&
       L.has(t+TPB) && (b+1)%4!==0 && !trip.R.has(b)){
      const pair=R.get(c),n=R.get(d)[0];
      if(Math.abs(pair[0].n.p-pair[1].n.p)===12 && n.n.d<.08 &&
          pair.every(q=>q.keyUpTick>t+TPB+T8) && pair.some(q=>Math.abs(q.n.p-n.n.p)===1)){
        put(pair,c,T16);put([n],t+TPB,TPB);n.shortMark=true;
        fast.R.delete(b);
      }
    }
  }
  // Anticipated accompaniment against a moving line. Keep attacks assigned
  // to the same sixteenth in both hands when the line is already shifted.
  for(let i=1;i+1<lt.length;i++){
    const t=lt[i], b=t/TPB;
    if(!Number.isInteger(b) || lt[i-1]!==t-TPB || !simple(b) || !simple(b-1) ||
       trip.L.has(b) || trip.L.has(b-1) || t<=leadTicks)continue;
    const notes=L.get(t),prev=L.get(t-TPB),next=L.get(lt[i+1]);
    const short=notes.filter(q=>q.n.d<.14).length>notes.length/2;
    if(!short || notes.some(q=>q.roll) || prev.some(q=>q.roll || q.keyUpTick>t+T16))continue;
    const runs=k=>(beats.get(k)||[]).filter(s=>R.get(s).length===1 && s%T16===0).length;
    const moving=runs(b-1)>=3 && runs(b)>=3 && runs(b+1)>=3;
    const prevHit=t-T16;
    // An overlapping sustain in both hands signals a shared accent.
    // Preserve separated hits when the right chord already released.
    const sharedAccent=notes.some(q=>q.keyUpTick>t+T8) &&
      R.get(prevHit)?.some(q=>q.keyUpTick>t+T8);
    const alignChord=b%4===3 && notes.length>=2 && prev.length===1 &&
      ((sharedAccent && R.get(prevHit)?.length>=2 && !R.has(t) && lt[i+1]===t+off) ||
       (runs(b-2)>=3 && runs(b-1)>=3 && runs(b)>=3 &&
        Math.max(...notes.map(q=>q.n.p))-Math.min(...notes.map(q=>q.n.p))<=2));
    const alignBass=b%4===2 && notes.length===1 && prev.length>=3 && next.length>=2 &&
      lt[i+1]===t+TPB && moving && R.get(t)?.length===1;
    if(!alignChord && !alignBass)continue;
    if(alignBass && !R.has(prevHit)){
      const r=R.get(t)[0],following=R.get(t+T16);
      if(!following || following.length!==1 || !R.has(t-T8) || !R.has(t+T8) ||
         Math.abs(r.tick-notes[0].tick)>1 || following[0].n.p-r.n.p!==1)continue;
      put([r],prevHit,T16);put(following,t,T8);
    }
    put(prev,t-TPB,off);put(notes,prevHit,T16);
    if(alignChord)for(const q of prev)q.releaseAt=prevHit;
    for(const q of notes)q.releaseAt=t;
  }
}
function compute(){
  ENV = onsetEnvelope(); trackBeats();
  const vis = S.notes.filter(visible);
  AUTOHAND = S.handMode==='auto' && window.ScoreHands ? ScoreHands.assign(vis, S.split) : new Map();
  alignBars(vis);
  ROLLS = findRolls(vis);
  GRACE = findGraces(vis);
  const G = gridTicks();
  // 함께 친 음(시작이 50ms 안)은 박자 칸에 맞추기 전에 한 묶음으로 만들어 같은 위치에 둔다.
  // 따로 맞추면 칸 경계 근처에서 한 음은 앞 칸, 다른 음은 뒤 칸으로 가서 화음이 쪼개진다.
  // 다만 같은 손이 반음·온음 옆 음을 20ms 넘게 떨어져 짧게(0.15초 미만) 친 것은 빠른 런이지 화음이 아니다 (2도가 섞인 화음은 길게 누른다)
  const onsetOf = new Map(), sorted = vis.filter(n => !GRACE.ids.has(n.id)).sort((a,b) => a.t-b.t);
  const stepAfter = (grp, n) => n.d < 0.15 && grp.some(m => handOf(m)===handOf(n) && Math.abs(m.p-n.p) <= 2 && n.t-m.t > 0.02 && m.d < 0.15);
  for (let i=0; i<sorted.length;){
    let j = i+1; while (j<sorted.length && sorted[j].t - sorted[i].t < CHORD_TOGETHER && !stepAfter(sorted.slice(i,j), sorted[j])) j++;
    const group = sorted.slice(i, j), roll = group.find(n => ROLLS.has(n.id));
    // 긁은 화음에 든 음이 있으면 같이 친 음까지 그 화음 자리로 (따로 두면 같은 칸에 몰린 음으로 보고 밀어낸다)
    const t = roll ? ROLLS.get(roll.id).t : group.reduce((s,n) => s+n.t, 0)/group.length;
    group.forEach(n => onsetOf.set(n.id, t));
    i = j;
  }
  ROLLS.forEach((r, id) => { if (onsetOf.has(id)) onsetOf.set(id, r.t); });   // 긁은 화음은 한 순간으로
  // 장식된 화음의 주음은 나머지 화음의 실제 묶음 시각에 맞춘다.
  const nearby=new Map(), visibleById=new Map();
  if (GRACE.anchors.size) for (const n of sorted){
    visibleById.set(n.id,n);
    const slot=Math.floor(n.t/.025);
    if (!nearby.has(slot)) nearby.set(slot,[]);
    nearby.get(slot).push(n);
  }
  for (const [id,t] of GRACE.anchors){
    const slot=Math.floor(t/.025);
    const candidates=[slot-1,slot,slot+1].flatMap(i=>nearby.get(i)||[]);
    const n=visibleById.get(id);
    if (!n) continue;
    const mates=candidates.filter(x=>x!==n && Math.abs(x.t-t)<.025 && handOf(x)===handOf(n));
    if (mates.length && !mates.some(x=>x.p===n.p)){
      const first=onsetOf.get(mates[0].id);
      const chain=GRACE.main.get(id);
      if(S.readable && chain?.length>1 && beatPos(n.t)-beatPos(first)>.24){
        const mid=(first+n.t)/2;
        for(const x of mates)onsetOf.set(x.id,mid);
        onsetOf.set(id,mid);
      }else onsetOf.set(id,first);
    }
  }
  const qs = sorted.map(n => {
    const tick = beatPos(onsetOf.get(n.id))*TPB, endTick = beatPos(soundingEnd(n))*TPB, keyUpTick = beatPos(n.t+n.d)*TPB;
    return {n, h:handOf(n), roll:ROLLS.has(n.id) && ROLLS.get(n.id).mark ? 1 : 0, tick, endTick, keyUpTick, playTick:beatPos(pedalEnd(n))*TPB, qS:Math.round(tick/G)*G, qT:Math.round(tick/TR)*TR, q32:Math.round(tick/T32)*T32, q6:Math.round(tick/T6)*T6, beat:Math.floor((tick+TPB/6)/TPB)};
  });
  if(S.readable && G===T16){
    // A spread chord that resolves on the downbeat belongs to the new bar.
    const M=BPMEAS[S.ts]*TPB;
    const nearBars=new Map();
    for(const q of qs){
      const boundary=Math.round(q.tick/M)*M;
      if(Math.abs(q.tick-boundary)>T16+3)continue;
      if(!nearBars.has(boundary))nearBars.set(boundary,[]);
      nearBars.get(boundary).push(q);
    }
    for(const q of qs){
      const b=Math.ceil(q.tick/M)*M;
      const local=nearBars.get(b)||[];
      // A bass octave can straddle the quantization midpoint. Align with
      // the upper key and simultaneous chord, not a previous approach bass.
      if(b>0 && q.h==='L' && b-q.tick>T32 && b-q.tick<=T16 &&
         local.some(x=>x.h==='L' && Math.abs(x.tick-b)<2 && x.n.p===q.n.p+12) &&
         local.some(x=>x.h==='R' && Math.abs(x.tick-b)<2) &&
         !local.some(x=>x!==q && x.n.p===q.n.p && Math.abs(x.tick-b)<T32)){
        q.tick=q.qS=q.qT=q.q6=q.q32=b;q.beat=b/TPB;continue;
      }
      if(b>0 && GRACE.main.has(q.n.id) && b-q.tick>T32 && b-q.tick<T16 &&
         local.some(x=>x.h!==q.h && Math.abs(x.tick-b)<1.5) &&
         !local.some(x=>x!==q && x.h===q.h && Math.abs(x.tick-b)<T32)){
        q.tick=q.qS=q.qT=q.q6=q.q32=b;q.beat=b/TPB;continue;
      }
      if(b-q.tick<=T32 || b-q.tick>T16+.5) continue;
      const around=nearBars.get(b)||[], early=around.filter(r=>Math.abs(r.tick-q.tick)<1.7);
      if(early.length<3 || !early.some(r=>r.h==='L') || !early.some(r=>r.h==='R')) continue;
      if(!around.some(r=>Math.abs(r.tick-b)<1.5 && (GRACE.main.has(r.n.id)||r.n.d>.15||
        early.some(a=>a.h===r.h && Math.abs(a.n.p-r.n.p)===1)))) continue;
      if(early.some(n=>around.some(r=>r!==n && r.n.p===n.n.p && Math.abs(r.tick-b)<2)))continue;
      for(const r of early){ r.tick=r.qS=r.qT=r.q6=r.q32=b; r.beat=b/TPB; }
    }
  }
  if(S.readable && G===T16){
    const attacks=new Map();
    for(const q of qs){
      const k=Math.round(q.tick/TPB);
      if(Math.abs(q.tick-TPB*k)>1.7)continue;
      const key=q.h+k;
      if(!attacks.has(key))attacks.set(key,[]);
      attacks.get(key).push(q);
    }
    for(const group of attacks.values()){
      if(group.length<3 || group.some(q=>q.roll) || new Set(group.map(q=>q.n.p)).size!==group.length)continue;
      const t=group.reduce((v,q)=>v+q.tick,0)/group.length;
      for(const q of group){
        q.tick=t;q.qS=q.qT=q.q6=q.q32=Math.round(t/TPB)*TPB;
        onsetOf.set(q.n.id,timeAt(t/TPB));
      }
    }
  }
  if(S.readable && G===T16){
    // A short pair of separated bass keys played just before the beat can
    // be a single staggered accompaniment chord, not a pair of sextuplets.
    const low=qs.filter(q=>q.h==='L').sort((a,b)=>a.tick-b.tick);
    for(let i=1;i<low.length;i++){
      const a=low[i-1],b=low[i],gap=b.tick-a.tick;
      const t=Math.round((a.tick+b.tick)/(2*T16))*T16;
      if(t%TPB!==TPB-T16 || gap<=2 || gap>T6+.25 || a.n.d>.14 || b.n.d>.14 ||
         Math.abs(b.n.p-a.n.p)<4 || Math.abs(b.n.p-a.n.p)>12 ||
         (low[i-2] && low[i-2].tick>t-T8) || (low[i+1] && low[i+1].tick<t+T8))continue;
      a.tick=b.tick=a.qS=b.qS=t;
      a.beat=b.beat=Math.floor(t/TPB);
      onsetOf.set(a.n.id,timeAt(t/TPB));onsetOf.set(b.n.id,timeAt(t/TPB));
    }
  }
  // 규칙적인 단음 진행이 박의 경계에 걸려도 한 음씩 같은 간격을 유지한다.
  if (G===T16) for (const h of ['R','L']){
    const onsets=new Map();
    for (const q of qs) if (q.h===h){
      if (!onsets.has(q.tick)) onsets.set(q.tick,[]);
      onsets.get(q.tick).push(q);
    }
    const seq=[...onsets.keys()].sort((a,b)=>a-b);
    for (let i=0;i<seq.length;){
      let j=i+1;
      while (j<seq.length && Math.abs(seq[j]-seq[j-1]-G)<=G*.29) j++;
      if (j-i>=4){
        const run=seq.slice(i,j);
        let start=G*Math.round(run.reduce((s,t,k)=>s+t-k*G,0)/run.length/G);
        if(S.readable && run.length>=8 && Math.abs(run[0]-Math.round(run[0]/G)*G)<G*.45 &&
          run.every((t,k)=>Math.abs(t-Math.round(run[0]/G)*G-k*G)<G*.94))
          start=Math.round(run[0]/G)*G;
        if (start>=0 && (!i || seq[i-1]<start-G/2) && (j===seq.length || seq[j]>start+(run.length-.5)*G)
            && run.every((t,k)=>Math.abs(t-start-k*G)<G*.94)){
          run.forEach((t,k)=>onsets.get(t).forEach(q=>{q.qS=start+k*G; q.straight=true;}));
        }
      }
      i=j;
    }
  }
  const trip = {R:new Set(), L:new Set()};
  if (S.triplet && G < TPB){
    for (const h of ['R','L']){
      const by = new Map();
      qs.forEach(q => { if (q.h!==h) return; if (!by.has(q.beat)) by.set(q.beat,[]); by.get(q.beat).push(q); });
      by.forEach((arr,b) => {
        // 셋잇단 자리(⅓, ⅔ 박)에 음이 두 개 이상 정확히 있고, 셋잇단으로 볼 때 오차가 절반 이하일 때만
        // 화음의 음 개수가 아니라 서로 다른 타건 위치로 셋잇단음표를 판정한다.
        arr = [...new Map(arr.map(q=>[q.tick,q])).values()];
        const onTrip = new Set(arr.filter(q=>{
          const r=((q.qT%TPB)+TPB)%TPB;
          return (r===TR || r===2*TR) && Math.abs(q.tick-q.qT)<TPB/12;
        }).map(q=>q.qT)).size;
        if (onTrip < 2 || arr.some(q=>q.straight)) return;
        if(S.readable && arr.length===3){
          const times=arr.map(q=>q.tick).sort((a,b)=>a-b);
          if(Math.abs((times[1]-times[0])-(times[2]-times[1]))>T32 &&
             times[0]-b*TPB<2 && times[1]-b*TPB>9 && times[2]-b*TPB>=15.5)return;
        }
        let eS=0, eT=0; arr.forEach(q => { eS+=Math.abs(q.tick-q.qS); eT+=Math.abs(q.tick-q.qT); });
        if (eT < eS*0.5) trip[h].add(b);
      });
    }
  }
  // 빠른 런: 16분음표 칸에 따로 친 음이 몰리면 32분음표나 6잇단(셋잇단 16분음표) 칸으로 나눠 본다.
  // 더 많이 갈라지는 쪽, 같으면 읽기 쉬운 6잇단 (32분음표 오차가 확실히 적을 때만 32분음표). 6잇단 박은 셋잇단 박에도 넣는다
  const fast = {R:new Set(), L:new Set()}, six = {R:new Set(), L:new Set()};
  if (G <= T16){
    for (const h of ['R','L']){
      const by = new Map();   // 16분음표 칸이 속한 박으로 묶는다 (같은 칸에 부딪히는 음은 반드시 같은 묶음에 들어가게)
      qs.forEach(q => { if (q.h!==h) return; const rb = Math.floor(q.qS/TPB); if (!by.has(rb)) by.set(rb,[]); by.get(rb).push(q); });
      by.forEach((arr,b) => {
        const cl = [...new Map(arr.map(q => [onsetOf.get(q.n.id), q])).values()];   // 따로 친 묶음마다 하나
        const n16 = new Set(cl.map(q => q.qS)).size, n32 = new Set(cl.map(q => q.q32)).size, n6 = S.triplet ? new Set(cl.map(q => q.q6)).size : 0;
        // 같은 간격의 빠른 교대음은 개별 오차보다 전체 주기를 우선한다.
        const ticks=cl.map(q=>q.tick).sort((a,b)=>a-b);
        const step=ticks.length>1 ? (ticks[ticks.length-1]-ticks[0])/(ticks.length-1) : 0;
        if (S.triplet && ticks.length>=5 && n6===ticks.length && Math.abs(step-T6)<.55 &&
            ticks.every((t,i)=>!i || Math.abs(t-ticks[i-1]-step)<1.6)){
          six[h].add(b); trip[h].add(b); return;
        }
        if(S.readable && ticks.length===3 && ticks[0]-b*TPB>T6 &&
           ticks[1]-ticks[0]>T8*.72 && ticks[2]-ticks[1]<T6 && cl.some(q=>GRACE.main.has(q.n.id))){
          fast[h].add(b);trip[h].delete(b);return;
        }
        if (n16 >= cl.length || Math.max(n32, n6) <= n16) return;
        const e32 = cl.reduce((s,q) => s + Math.abs(q.tick-q.q32), 0), e6 = cl.reduce((s,q) => s + Math.abs(q.tick-q.q6), 0);
        if (n6 > n32 || (n6 === n32 && e6 <= e32*1.5)){ six[h].add(b); trip[h].add(b); }
        else { fast[h].add(b); trip[h].delete(b); }
      });
    }
  }
  const EG = keyLen() ? Math.max(G, T8) : G;         // 누른 길이대로 쓸 때는 음 끝을 8분음표 단위로 (자잘한 쉼표를 줄인다)
  qs.forEach(q => {
    const rb = Math.floor(q.qS/TPB);
    if (six[q.h].has(rb) || fast[q.h].has(rb)) q.beat = rb;
    q.trip = trip[q.h].has(q.beat); q.fast = fast[q.h].has(q.beat);
    const tg = six[q.h].has(q.beat) ? T6 : TR;     // 셋잇단 박의 칸 크기
    q.start = Math.max(leadTicks, q.trip ? Math.round(q.tick/tg)*tg : q.fast ? q.q32 : q.qS);
    if (q.trip){
      const e3 = Math.round(q.endTick/tg)*tg;
      q.end = e3 <= (q.beat+1)*TPB ? Math.max(q.start+tg, e3) : Math.max(q.start+tg, Math.round(q.endTick/G)*G);
    } else if (q.fast){
      const e32 = Math.round(q.endTick/T32)*T32;
      q.end = e32 <= (q.beat+1)*TPB ? Math.max(q.start+T32, e32) : Math.max(q.start+T32, Math.round(q.endTick/EG)*EG);
    } else q.end = Math.max(q.start+G, Math.round(q.endTick/EG)*EG);
    q.keyUp = Math.max(q.start+(q.fast ? T32 : q.trip ? tg : G), Math.round(q.keyUpTick/G)*G);   // 페달과 상관없이 실제로 건반을 뗀 때
  });

  // 같은 손에서 따로 친 음(50ms 넘게 떨어짐)이 같은 칸에 몰리면 한 화음으로 붙어 버린다.
  // 앞 음을 앞 칸으로, 또는 뒤 음을 뒤 칸으로 옮겨 순서를 살린다 (빈 칸이고, 옮긴 뒤 오차가 한 칸 안일 때만. 오차가 적은 쪽)
  const crowd = {before:0, after:0, left:[]};
  for (const h of ['R','L']){
    const byOnset = new Map();
    qs.forEach(q => { if (q.h!==h) return; const k = onsetOf.get(q.n.id); if (!byOnset.has(k)) byOnset.set(k, []); byOnset.get(k).push(q); });
    const cs = [...byOnset.entries()].sort((a,b) => a[0]-b[0]).map(([,g]) => ({g, tick:g[0].tick, start:g[0].start, step:g[0].trip ? (six[h].has(g[0].beat) ? T6 : TR) : g[0].fast ? T32 : G}));
    const move = (c, to) => { c.start = to; c.g.forEach(q => { q.start = to; q.end = Math.max(q.end, to+c.step); q.keyUp = Math.max(q.keyUp, to+c.step); }); };
    const ok = (c, to) => to >= 0 && Math.abs(c.tick-to) < c.step && (Math.floor(to/TPB)===Math.floor(c.start/TPB) || to%TPB===0);
    for (let i=1; i<cs.length; i++){
      const a = cs[i-1], b = cs[i];
      if (b.start !== a.start) continue;
      crowd.before++;
      const prev = i>=2 ? cs[i-2].start : -Infinity, next = i+1<cs.length ? cs[i+1].start : Infinity;
      const aTo = a.start - a.step, bTo = b.start + b.step;
      const costA = aTo > prev && ok(a, aTo) ? Math.abs(a.tick-aTo) : Infinity;
      const costB = bTo < next && ok(b, bTo) ? Math.abs(b.tick-bTo) : Infinity;
      if (costA === Infinity && costB === Infinity){ crowd.after++; crowd.left.push({h, start:b.start, gap:b.g[0].n.t - a.g[0].n.t}); continue; }
      if (costA < costB) move(a, aTo); else move(b, bTo);
    }
  }

  // 빠른 런: 한 손이 단음(또는 두 음)으로 0.3박 안 간격으로 4번 넘게 이어 치는데 칸이 겹치거나 순서가 뒤집히면,
  // 런 전체를 32분음표 칸에 순서대로 한 칸씩 다시 놓는다 (옮기는 거리 합이 가장 작게, 동적계획법). 리듬은 근사지만 음이 쌓이지 않는다
  if (G <= T16) for (const h of ['R','L']){
    const byOnset = new Map();
    qs.forEach(q => { if (q.h!==h) return; const k = onsetOf.get(q.n.id); if (!byOnset.has(k)) byOnset.set(k, []); byOnset.get(k).push(q); });
    const cs = [...byOnset.entries()].sort((a,b) => a[0]-b[0]).map(([,g]) => ({g, tick:g[0].tick, start:g[0].start}));
    for (let i=0; i<cs.length;){
      let j = i+1;
      while (j<cs.length && cs[j].g.length<=2 && cs[j-1].g.length<=2 && cs[j].tick-cs[j-1].tick <= TPB*0.3) j++;
      const run = cs.slice(i, j); i = j;
      if (run.length < 4 || run.every((c,k) => !k || c.start > run[k-1].start)) continue;
      // 칸 후보: 제자리 32분음표 칸에서 -2~+3칸. 앞 음보다 반드시 뒤 칸. 거리는 제곱으로 따져 오차를 여러 음에 고르게 나눈다
      const OPTS = [-2,-1,0,1,2,3], cand = run.map(c => OPTS.map(d => (Math.round(c.tick/T32)+d)*T32));
      const err = (c, s) => (c.tick-s)**2;
      let prev = cand[0].map(s => ({cost:err(run[0], s), from:-1}));
      const table = [prev];
      for (let k=1; k<run.length; k++){
        const cur = cand[k].map(s => {
          let best = {cost:Infinity, from:-1};
          prev.forEach((p,pi) => { if (p.cost < best.cost && cand[k-1][pi] < s) best = {cost:p.cost, from:pi}; });
          return {cost:best.cost + err(run[k], s), from:best.from};
        });
        table.push(cur); prev = cur;
      }
      let pi = prev.reduce((b,p,x) => p.cost < prev[b].cost ? x : b, 0);
      if (!isFinite(prev[pi].cost)) continue;
      for (let k=run.length-1; k>=0; k--){
        const s0 = cand[k][pi];
        run[k].g.forEach(q => {
          q.start = Math.max(0, s0); q.beat = Math.floor(q.start/TPB); q.trip = false; q.fast = true;
          q.end = Math.max(q.start+T32, Math.round(q.endTick/T32)*T32); q.keyUp = Math.max(q.start+T32, Math.round(q.keyUpTick/T32)*T32);
        });
        pi = table[k][pi].from;
      }
      // 런이 지나간 박은 32분음표 박으로. 같은 손의 다른 음도 그 박에서는 32분음표 칸에 다시 맞춘다
      const beats = new Set(run.flatMap(c => c.g.map(q => q.beat)));
      beats.forEach(b => { fast[h].add(b); trip[h].delete(b); six[h].delete(b); });
      qs.forEach(q => { if (q.h===h && !q.fast && beats.has(Math.floor(q.start/TPB))){
        q.start = q.q32; q.beat = Math.floor(q.start/TPB); q.trip = false; q.fast = true;
        q.end = Math.max(q.start+T32, Math.round(q.endTick/T32)*T32); q.keyUp = Math.max(q.start+T32, q.keyUp); } });
    }
  }

  if(S.readable && G===T16 && S.triplet) regularOctaves(qs,trip,six,fast);
  // Unify keys of one close voicing if another hand split its onset.
  if(S.readable && G===T16) for(const h of ['L','R']){
    const sorted=qs.filter(q=>q.h===h).sort((a,b)=>a.n.t-b.n.t);
    for(let i=0;i<sorted.length;){
      let j=i+1;
      while(j<sorted.length && sorted[j].n.t-sorted[i].n.t<.029)j++;
      const cluster=sorted.slice(i,j), st=Math.min(...cluster.map(q=>q.start));
      if(cluster.length>=2 && st%TPB===0 && new Set(cluster.map(q=>q.n.p)).size===cluster.length &&
         cluster.every(q=>q.start-st<=T16 && !q.fast && !q.trip && Math.abs(beatPos(q.n.t)*TPB-st)<2)){
        for(const q of cluster)q.start=st;
      }
      i=j;
    }
  }
  // Rejoin staggered voicings before quantization turns them into two attacks.
  if(S.readable && G===T16){
    const line=qs.filter(q=>q.h==='R').sort((a,b)=>a.tick-b.tick);
    for(let i=0;i<line.length;){
      let j=i+1;
      while(j<line.length && line[j].tick-line[i].tick<1.65)j++;
      const group=line.slice(i,j), t=group.at(-1).qS;
      const pitches=group.map(q=>q.n.p);
      if(group.length>=3 && group.length<=5 && t%TPB===TPB-T16 &&
         Math.max(...pitches)-Math.min(...pitches)<=12 &&
         new Set(pitches).size===pitches.length && group.every(q=>q.qS===t && !q.fast && !q.trip) &&
         (!i || line[i-1].start<t) && (j===line.length||line[j].start>t)){
        for(const q of group){q.start=t;q.end=Math.max(t+T16,q.end);q.keyUp=Math.max(t+T16,q.keyUp);}
      }
      i=j;
    }
  }
  if(S.readable && G===T16){
    // Prefer a single pair of 32nds at the end of a beat to a dotted
    // 16th and an isolated short note. Keep dense runs on their own grid.
    for(const h of ['L','R']){
      const rows=new Map();
      for(const q of qs)if(q.h===h){
        const b=Math.floor(q.start/TPB);
        if(!rows.has(b))rows.set(b,new Map());
        const row=rows.get(b);
        if(!row.has(q.start))row.set(q.start,[]);
        row.get(q.start).push(q);
      }
      for(const [b,row] of rows){
        const t=b*TPB;
        if(trip[h].has(b))continue;
        if(row.size===3 && row.has(t+T16) && row.has(t+T8+T32) && row.has(t+T8+T16) &&
           row.get(t+T16).some(q=>GRACE.main.has(q.n.id))){
          for(const start of [t+T8+T32,t+T8+T16])for(const q of row.get(start)){
            q.start+=T32;q.keyUp=q.end=q.start+T32;
          }
          for(const q of row.get(t+T16))q.end=q.keyUp=t+T8+T16;
        }
        if(row.size===3 && row.has(t) && row.has(t+T32) && row.has(t+T8+T16) &&
           row.get(t).length===1 && row.get(t+T32).length===1 &&
           Math.abs(row.get(t)[0].n.p-row.get(t+T32)[0].n.p)===12){
          const a=row.get(t)[0],d=row.get(t+T32)[0];
          a.keyUp=a.end=d.start=t+T16;d.keyUp=d.end=t+TPB-T16;
        }
      }
    }
  }
  // 격자 변경 경계에서 셋잇단과 일반 분할을 한 박에 섞지 않는다.
  for (const h of ['R','L']){
    const byBeat=new Map();
    for (const q of qs) if (q.h===h){
      const b=Math.floor(q.start/TPB);
      if (!byBeat.has(b)) byBeat.set(b,[]);
      byBeat.get(b).push(q);
    }
    for (const [b,notes] of byBeat){
      const off=notes.filter(q=>q.start%TPB);
      if (!off.length) continue;
      if (off.some(q=>q.start%T6!==0)){
        trip[h].delete(b); six[h].delete(b);
        for (const q of off) if (q.start%T32){
          q.start=Math.round(q.start/T32)*T32;
          q.end=Math.max(q.end,q.start+T32);
        }
      }
    }
  }
  if(S.readable) simplifyReading(qs,trip,six,fast);
  if(S.readable && G===T16){
    // Re-evaluate a late first note against the bass and the following
    // pulse. A whole phrase must not drift because of one late attack.
    const bars=new Map(), M=BPMEAS[S.ts]*TPB;
    for(const q of qs){
      const m=Math.floor(q.start/M)*M;
      if(!bars.has(m))bars.set(m,{L:[],R:[]});
      bars.get(m)[q.h].push(q);
    }
    for(const [m,{L,R}] of bars){
      const line=R.slice().sort((a,b)=>a.start-b.start);
      const start=line.slice(0,3);
      if(line.length>=4 && line[3].start===m+TPB && L.some(q=>q.start===m) &&
         start[0].tick-m<T32 && start.every((q,i)=>!q.fast && !q.trip &&
            q.start===m+(i+1)*G && Math.abs(q.tick-q.start+G)<G*.75) &&
         start[2].tick-start[0].tick>2*G){
        start.forEach((q,i)=>{q.start=m+i*G;q.end=q.keyUp=q.start+(i===2?T8:T16);});
      }
      for(let i=1;i<line.length-1;i++){
        const q=line[i], t=q.start;
        if(t%TPB!==TPB-T16 || q.trip || q.fast || trip.R.has(Math.floor(t/TPB)) ||
           t-line[i-1].start<TPB || line[i+1].start!==t+T16 || q.tick>t-2 ||
           q.keyUpTick-q.tick>T16 || !L.some(x=>x.start===t+T16))continue;
        q.start-=T16; q.end=q.keyUp=t+T16;
      }
    }
  }
  if(S.readable && G===T16 && keyLen()){
    // Fit continuous eighth-note phrases to one swing pulse. An isolated
    // dotted pair is not enough evidence to displace either onset.
    const byTime=new Map(), left=new Map(), barTicks=TPB*BPMEAS[S.ts];
    for(const q of qs)if(q.h==='L'){
      if(!left.has(q.start))left.set(q.start,[]);
      left.get(q.start).push(q);
    }
    for(const q of qs)if(q.h==='R'){
      if(!byTime.has(q.start))byTime.set(q.start,[]);
      byTime.get(q.start).push(q);
    }
    const times=[...byTime.keys()].sort((a,b)=>a-b);
    for(let i=0;i<times.length;){
      let j=i+1;
      const aligned=k=>Math.round(byTime.get(times[k])[0].tick/T8)*T8;
      const near=k=>byTime.get(times[k]).every(q=>!q.trip && !q.fast && !trip.R.has(Math.floor(q.start/TPB)) &&
        Math.floor(q.start/TPB)===Math.floor(aligned(k)/TPB) && Math.abs(q.tick-aligned(k))<=4.6);
      while(j<times.length && Math.floor(times[j]/barTicks)===Math.floor(times[i]/barTicks) && near(j-1) && near(j) && aligned(j)-aligned(j-1)===T8)j++;
      if(j-i>=4 && (!i || times[i-1]<aligned(i)) && (j===times.length || times[j]>aligned(j-1)) &&
         times.slice(i,j).filter((t,k)=>t!==aligned(i+k)).length>=2 &&
         times.slice(i,j).every(t=>byTime.get(t).length<=2) &&
         times.slice(i,j).some(t=>t%TPB===T16 || byTime.get(t).some(q=>GRACE.main.has(q.n.id)))){
        const endIndex=j-i>=4 && times[i]%TPB===T16 && times[i+1]%TPB===TPB-T16 ? i+2:j;
        for(let k=i;k<endIndex;k++){
          const dest=aligned(k);
          for(const q of byTime.get(times[k])){
            q.start=dest;q.end=q.keyUp=dest+T8;
          }
          const bass=left.get(times[k]);
          if(bass?.length===1 && !left.has(dest) && Math.abs(bass[0].tick-dest)<=4 && !trip.L.has(Math.floor(dest/TPB))){
            const q=bass[0];q.start=dest;q.keyUp=q.end=dest+T8;
          }
        }
      }
      i=j;
    }
    // Phrase endings: a paired chord and its final resolving tone share a
    // beat when there is a full beat of space before the end of the bar.
    const M=BPMEAS[S.ts]*TPB;
    for(const h of ['L','R']){
      const line=qs.filter(q=>q.h===h).sort((a,b)=>a.start-b.start);
      const last=line.at(-1), prev=line.at(-2);
      if(!prev || prev.start%TPB || last.start-prev.start!==T16 ||
         last.start%M>M-TPB || last.n.d<.15 || !line.some(q=>q.start===prev.start && q.n.d>=.2) ||
         trip[h].has(prev.start/TPB) || line.filter(q=>q.start===prev.start).length<2)continue;
      last.start=prev.start+T8;last.end=last.keyUp=prev.start+TPB;
      for(const q of line)if(q.start===prev.start)q.end=q.keyUp=last.start;
    }
  }
  jazzPhrasing(qs,trip,six,fast);
  for(const q of qs) if(q.start<leadTicks){ q.start=leadTicks; q.end=Math.max(q.end,leadTicks+T16); }
  // 성부: 같은 손이 음을 누르고 있는 동안 새 음을 치면 두 성부로 나눈다.
  // 누르고 있는 음이 그동안 친 음들보다 위에 있으면 위 성부(멜로디를 누른 채 아래가 움직임),
  // 아래에 있으면 아래 성부(베이스를 누른 채 위가 움직임). 위아래로 섞이면 오른손은 맨 위 음, 왼손은 맨 아래 음 기준.
  // 누르고 있는 음: 새 음보다 반 박 넘게 더, 전체로 한 박 이상 누른 음 (빠른 런에서 손가락을 살짝 늦게 떼는 것은 제외).
  // 같이 치고 같이 뗀 음은 한 화음으로 둔다 (그래야 성부가 엇갈리지 않는다).
  for (const h of ['R','L']){
    const mine = qs.filter(q => q.h===h);
    const over = q => q.keyUp - q.start >= (S.readable ? TPB+T8 : TPB) ? mine.filter(o => o.start > q.start && o.start <= q.keyUp - T8) : [];
    const side = new Map(), ovOf = new Map();
    mine.forEach(q => {
      q.v = 1;
      const ov = over(q); if (!ov.length) return;
      const ps = ov.map(o => o.n.p);
      ovOf.set(q, ov);
      side.set(q, q.n.p > Math.max(...ps) ? 'above' : q.n.p < Math.min(...ps) ? 'below' : 'mixed');
    });
    const lower = new Set();
    side.forEach((sd, q) => {
      const mates = mine.filter(o => o.start===q.start && o!==q);
      if (sd==='above'){
        ovOf.get(q).forEach(o => lower.add(o));
        mates.forEach(o => { if (o.n.p < q.n.p && side.get(o)!=='above') lower.add(o); });   // 같이 쳤지만 일찍 뗀 아래 음
      } else if (sd==='below') lower.add(q);
      else if (h==='R' ? mates.some(o => o.n.p > q.n.p) : !mates.some(o => o.n.p < q.n.p)) lower.add(q);
    });
    lower.forEach(q => q.v = 2);
    // 같은 순간 친 음 중 아래 성부 음보다 낮은 음은 아래 성부로 (성부가 위아래로 엇갈리지 않게)
    lower.forEach(q => mine.forEach(o => { if (o.start===q.start && o.n.p < q.n.p) o.v = 2; }));
    // 런 이어 붙이기: 아래 성부만 치던 빠른 런(8분음표 안 간격, 같은 방향, 7반음 이내)이 이어지면 뒤 음도 아래 성부로.
    // 위 음을 떼기 직전에 친 런 끝부분이 위 성부로 가서 런이 두 성부로 갈라지는 것을 막는다
    const groups = [...new Set(mine.map(q => q.start))].sort((a,b) => a-b).map(st => mine.filter(q => q.start===st));
    const low = g => Math.min(...g.map(q => q.n.p)), only2 = g => g.every(q => q.v===2);
    for (let k=2; k<groups.length; k++){
      const [a, b, c] = [groups[k-2], groups[k-1], groups[k]];
      if (!only2(a) || !only2(b) || only2(c) || c.length > 2) continue;
      if (c[0].start - b[0].start > T8 || b[0].start - a[0].start > T8) continue;
      const d1 = low(b)-low(a), d2 = low(c)-low(b);
      if (d1*d2 <= 0 || Math.abs(d2) > 7 || c.some(q => side.get(q)==='above')) continue;
      c.forEach(q => q.v = 2);
    }
  }
  const chordsOf = list => {
    const m = new Map();
    list.forEach(q => { let c=m.get(q.start);
      if (!c){ c={start:q.start, end:q.end, keyUp:q.keyUp, byP:new Map(), roll:0}; m.set(q.start,c); }
      if(q.releaseAt)c.releaseAt=q.releaseAt;
      if(q.shortMark)c.shortMark=true;
      c.byP.set(q.n.p, q.n.id); c.end=Math.max(c.end,q.end); c.keyUp=Math.max(c.keyUp,q.keyUp); if (q.roll) c.roll = q.roll; });
    return [...m.values()].sort((a,b) => a.start-b.start);
  };
  const ch = {};
  for (const h of ['R','L']){
    const mine = qs.filter(q => q.h===h);
    ch[h] = {all:chordsOf(mine), v1:chordsOf(mine.filter(q => q.v===1)), v2:chordsOf(mine.filter(q => q.v===2))};
  }
  const M = BPMEAS[S.ts]*TPB;
  const lastTick = Math.max(M, ...qs.map(q => q.end)), nMeas = Math.ceil(lastTick/M);
  if(S.readable && keyLen() && compingPulse(ch.L.all)){
    const runs=new Map();
    for(const c of ch.R.all){
      const b=Math.floor(c.start/TPB);
      if(c.byP.size===1 && c.start%T16===0)runs.set(b,(runs.get(b)||0)+1);
    }
    for(const list of Object.values(ch.L)) for(const [idx,c] of list.entries()){
      const b=c.start/TPB;
      const before=list[idx-1],after=list[idx+1];
      const changing=after && before && [...after.byP.keys()].some(k=>!before.byP.has(k));
      c.runningAbove=runs.get(b)>=3 && runs.get(b-1)>=3 && runs.get(b-2)>=3;
      c.detached=b%4===2 && c.byP.size===1 && before?.start===c.start-TPB &&
        before.byP.size>=3 && after?.start===c.start+TPB &&
        (changing || after.byP.size>=3) && runs.get(b)>=3 &&
        runs.get(b-1)>=3 && runs.get(b+1)>=3 && !six.R.has(b);
    }
  }
  const ends = {}, fill = (+S.fill || 6)*TPB/12;           // 이 길이(틱) 이하의 빈틈은 앞 음을 늘려 채운다 (쉼표 채우기 설정)
  for (const h of ['R','L']) ends[h] = {all:chordEnds(ch[h].all, trip[h], six[h], M, nMeas*M, fill), v1:chordEnds(ch[h].v1, trip[h], six[h], M, nMeas*M, fill), v2:chordEnds(ch[h].v2, trip[h], six[h], M, nMeas*M, fill)};
  const k = detectKey(-S.shift), orig = S.key==='auto' ? k.key : KEYS.find(x => x.id===S.key), key = S.shift ? keyOfPc(orig.pc + S.shift) : orig;
  const measures = [], clefNow = {R:'treble', L:'bass'};
  for (let i=0; i<nMeas; i++){
    const m0=i*M, m1=m0+M, meas = {index:i};
    for (const h of ['R','L']){
      // 두 성부: 이 마디에 멜로디와, 그 밑에서 누르고 있는 음이 둘 다 있을 때만 (앞 마디에서 이어지는 음도 친다)
      const active = (list, E) => list.some(c => c.start<m1 && E.get(c)>m0);
      const two = S.voices && active(ch[h].v1, ends[h].v1) && active(ch[h].v2, ends[h].v2);
      // 음자리표: 덧줄이 확실히 적어지는 쪽으로만 바꾸고, 필요하면 마디 중간(박 경계)에서 한 번 바꾼다
      // 앞 마디에서 붙임줄로 이어져 들어오는 음도 센다 (그 음도 이 마디에 그려진다)
      const inMeasure = qs.filter(q => q.h===h && q.start<m1 && Math.max(q.end, q.start+1)>m0).map(q => ({p:q.n.p, tick:Math.max(q.start, m0), end:q.end}));
      const clefs = inMeasure.length ? chooseClefs(inMeasure, clefNow[h], key.flats, m0, BPMEAS[S.ts])
                                     : {start:clefNow[h], change:null};
      clefNow[h] = clefs.change ? clefs.change.clef : clefs.start;
      let voices;
      if (two){
        const v1 = buildItems(ch[h].v1, ends[h].v1, trip[h], m0, m1), v2 = buildItems(ch[h].v2, ends[h].v2, trip[h], m0, m1);
        voices = [{items:upperRests(v1, v2), stem:1}, {items:v2, stem:-1, ghost:true}];
      } else voices = [{items:buildItems(ch[h].all, ends[h].all, trip[h], m0, m1), stem:0}];
      meas[h] = {clef:clefs.start, change:clefs.change, endClef:clefNow[h], voices};
    }
    measures.push(meas);
  }
  const result = [];
  if(S.readable){
    for(const n of vis) result.push({t:n.t,d:pedalEnd(n)-n.t,p:n.p,v:n.v,h:handOf(n)});
  } else qs.forEach(q => {
    const t0=timeAt(q.start/TPB), t=ROLLS.has(q.n.id) ? t0 + q.n.t - ROLLS.get(q.n.id).t : t0;   // 재생은 페달로 울리는 길이까지, 긁은 화음은 실제로 긁은 대로
    result.push({t, d:Math.max(0.05, timeAt(Math.max(q.end, q.playTick)/TPB)-t), p:q.n.p, v:q.n.v, h:q.h});
    (GRACE.main.get(q.n.id) || []).forEach(g => result.push({t:Math.max(0,t-(q.n.t-g.t)), d:g.d, p:g.p, v:g.v, h:q.h}));
  });
  A = {trip, fast, six, chords: S.chords ? detectChords(vis, key) : [], measures, M, crowd, auto:k, orig, key, result: result.sort((a,b) => a.t-b.t)};
}

/* 음을 오선 위치(온음 단위, C0 = 0)로 */
const LETTER = {c:0, d:1, e:2, f:3, g:4, a:5, b:6};
const STAFF_LINES = {treble:{top:38, bottom:30}, bass:{top:26, bottom:18}};
const staffStep = (p, flats) => (Math.floor(p/12)-1)*7 + LETTER[(flats?VFL:VSH)[p%12][0]];
/* 이 음자리표로 쓸 때의 부담: 음높이마다 필요한 덧줄 수의 합(같은 음의 반복은 한 번만) + 가장 많은 덧줄 × 2 */
function clefCost(ps, clef, flats){
  const L = STAFF_LINES[clef]; let sum = 0, max = 0;
  for (const p of new Set(ps)){
    const s = staffStep(p, flats);
    const n = s > L.top+1 ? Math.floor((s-L.top)/2) : s < L.bottom-1 ? Math.floor((L.bottom-s)/2) : 0;
    sum += n; max = Math.max(max, n);
  }
  return sum + 2*max;
}
/* 한 마디의 음자리표: 그대로 / 마디 처음부터 바꾸기 / 마디 중간 박 경계에서 한 번 바꾸기 중 부담이 가장 적은 것.
 * 바꾸는 데도 부담을 매겨 마디마다 오가지 않게 한다. notes: [{p, tick, end}] */
const CLEF_SWITCH_COST = 7, CLEF_MID_COST = 14;
function chooseClefs(notes, prev, flats, m0, beats){
  const other = c => c==='treble' ? 'bass' : 'treble';
  const cost = (arr, c) => clefCost(arr.map(x => x.p), c, flats);
  let best = {start:prev, change:null, cost:cost(notes, prev)};
  const whole = cost(notes, other(prev)) + CLEF_SWITCH_COST;
  if (whole < best.cost) best = {start:other(prev), change:null, cost:whole};
  for (const c0 of ['treble','bass']) for (let k=1; k<beats; k++){
    const t = m0 + k*TPB, a = notes.filter(x => x.tick < t), b = notes.filter(x => x.tick >= t);
    if (!a.length || !b.length) continue;
    if (notes.some(x => x.tick < t && x.end > t)) continue;   // 붙임줄로 이어지는 음이 걸친 자리에서는 바꾸지 않는다 (음자리표를 넘는 붙임줄은 사선이 된다)
    const c = cost(a,c0) + cost(b,other(c0)) + CLEF_MID_COST + (c0!==prev ? CLEF_SWITCH_COST : 0);
    if (c < best.cost) best = {start:c0, change:{tick:t, clef:other(c0)}, cost:c};
  }
  return best;
}
const clefAt = (staff, tick) => staff.change && tick >= staff.change.tick ? staff.change.clef : staff.clef;

/* 화음에 딸린 꾸밈음들 (그 화음의 첫 조각에만 붙인다) */
function gracesOf(c){
  const out = [];
  for (const id of c.byP.values()) (GRACE.main.get(id) || []).forEach(g => { if (!out.includes(g)) out.push(g); });
  return out.sort((a,b) => a.t-b.t || a.p-b.p);
}
function graceGroups(gs){
  const groups=[];
  for (const g of gs){
    const last=groups[groups.length-1];
    if (last && g.t-last[0].t<.024 && last.every(n=>n.p!==g.p)) last.push(g);
    else groups.push([g]);
  }
  return groups.map(a=>a.sort((x,y)=>x.p-y.p));
}
function graceAccidental(p, key){
  const scale = [0,2,4,5,7,9,11].map(x => (x+key.pc)%12);
  if (scale.includes(p%12)) return null;
  const name = (key.flats?VFL:VSH)[p%12];
  return name.includes('#') ? '#' : name.includes('b') ? 'b' : 'n';
}

/* 한 성부의 화음마다 악보에 쓸 끝 틱. 마디선을 넘으면 다음 마디로 붙임줄로 이어진다 (Map: 화음 → 끝 틱) */
// Learn the short off-beat chord pattern from the written part. Do not
// apply these shorthand durations to sustained parts or pedal notation.
function compingPulse(chs){
  if(!S.readable || !keyLen() || S.ts!=='4/4' || gridTicks()!==T16)return false;
  const clipped=chs.filter(c=>c.start%TPB===TPB-T16 && c.keyUp-c.start<=T8);
  return clipped.length>=3 && clipped.length>=chs.length*.07;
}
function chordEnds(chs, trip, six, M, endTick, fill){
  const comp=compingPulse(chs);
  const tg = b => six.has(b) ? T6 : TR;
  const snapEnd = e => { const b = Math.floor(e/TPB); return trip.has(b) && e%TPB ? Math.round(e/tg(b))*tg(b) : e; };
  const ends = new Map();
  chs.forEach((c,i) => {
    const nxt = i+1<chs.length ? chs[i+1].start : endTick, bar = Math.min(nxt, (Math.floor(c.start/M)+1)*M);
    let e = Math.min(c.end, nxt);
    if (nxt-e <= fill) e = nxt;                  // 조금 일찍 뗀 음은 다음 음까지 이어 붙임
    else if (e < bar && bar-e <= fill) e = bar;  // 다음 음이 멀면 마디선까지만
    // 셋잇단 박 안에서 실제로 뗀 음은 페달·빈틈 채우기로 박을 넘겨 늘리지 않는다 (붙임줄 + 같은 음 재타건이 생긴다)
    const b0 = Math.floor(c.start/TPB);
    if (trip.has(b0) && c.keyUp <= (b0+1)*TPB + TPB/6) e = Math.min(e, (b0+1)*TPB);
    if(S.readable && !trip.has(b0)){
      // Keep regular comping pulses; avoid filling a short chord across a beat.
      const beatEnd=(b0+1)*TPB;
      const stab=c.start%TPB===T8+T16 && chs[i-1]?.start===beatEnd-TPB &&
        c.byP.size>=2 && nxt-beatEnd>=T16 && c.keyUp<=beatEnd+T16;
      if(stab) e=beatEnd;
      else if(c.start%TPB===0 && nxt-c.start===TPB && c.keyUp<=c.start+T8 && fill>=T8)
        e=Math.min(bar,c.start+TPB);
      else if(c.start%T8===0 && e>beatEnd && e-beatEnd<=T16 && c.keyUp<=beatEnd+T32)
        e=beatEnd;
      else if(c.start%TPB===0 && nxt-c.start===T8+T16 && c.byP.size>1 && fill>=T8)
        e=nxt;
    }
    if(S.readable && keyLen() && !trip.has(b0)){
      const down=(b0+1)*TPB, barEnd=(Math.floor(c.start/M)+1)*M;
      // Avoid implicit ties created solely by filling a gap.
      if(e>barEnd && c.keyUp<=barEnd+T16)e=barEnd;
      if(e>down && c.start%TPB!==0 && c.keyUp<=down+T32 && nxt>=down+T16)e=down;

      if(c.start%TPB===0 && nxt===down-T16 && fill>=T8)e=nxt;
      if(e-c.start===TPB+T16 && c.keyUp<=c.start+TPB)e=c.start+TPB;
      // Use a beat boundary when quantizing the release would otherwise require a tie.
      if(c.start%TPB===0 && e-c.start>TPB && e%TPB && e-c.keyUp>0 && c.keyUp<=Math.floor(e/TPB)*TPB+T32)
        e=Math.floor(e/TPB)*TPB;
      if(c.start%TPB===TPB-T16 && c.byP.size>1 && e>down && e<down+TPB && c.keyUp<=down+T16)e=down;
      if(c.start%TPB===0 && nxt-c.start>=2*TPB && c.keyUp-c.start<=T8 && c.byP.size>1 && fill>=T8)e=down;

      if(c.start%TPB===0 && e-c.start>TPB && e%TPB && c.keyUp<=Math.floor(e/TPB)*TPB+T8)
        e=Math.floor(e/TPB)*TPB;

      if(c.start%TPB===0 && c.byP.size>=2 && e-c.start===T16 && nxt>=down && fill>=T8)e=down;
      if(c.start%TPB===TPB-T16 && e>down && nxt>=down+T16 &&
         (c.keyUp<=c.start+T8 || (c.byP.size>1 && c.keyUp<=down+T8))) e=down;
    }
    if(comp && !trip.has(b0)){
      const down=(b0+1)*TPB, off=c.start%TPB, span=nxt-c.start;
      // In repeated syncopations a final sixteenth releases on the pulse.
      // Never cut a deliberate long sustain, or a non-chord melodic tie.
      if(off===TPB-T16 && span>=TPB-T16 && e>down &&
          (c.byP.size>=2 || chs[i-1]?.start===down-TPB) &&
          c.keyUp<=c.start+TPB*2+T16)e=down;
      if(off===0 && c.byP.size>=3 && span>TPB*2 && span<M &&
         chs[i+1]?.start%TPB===TPB-T16 && e-c.start<=TPB*2 && c.keyUp<=c.start+TPB*2+T16)
        e=down;
      if(off===0 && span===TPB && e<down && fill>=T8 && c.byP.size>=2)e=down;
      // During a continuous scalar run, release a detached supporting hit
      // instead of filling the entire following beat.
      if(c.detached && span>=TPB && off===0 && c.keyUp-c.start<=T16)e=Math.min(e,c.start+T16);
      if(off===0 && c.byP.size>1 && c.keyUp-c.start<=T16 && span>=TPB &&
          down%M===0 && chs[i-1]?.start===c.start-TPB && chs[i-1].byP.size===1 &&
          c.runningAbove && Math.max(...c.byP.keys())-Math.min(...c.byP.keys())<=2)e=Math.min(e,c.start+T16);
      if(off===T16 && span>=TPB && c.keyUp>=down-T16 && c.keyUp<=down && e<down && fill>=T8)e=down;
    }
    if(c.releaseAt)e=Math.min(nxt,c.releaseAt);
    e = snapEnd(e);
    if (e <= c.start) e = Math.min(nxt, c.start + (trip.has(b0) ? tg(b0) : T16));
    ends.set(c, Math.min(e, endTick));
  });
  return ends;
}

function buildItems(chs, ends, trip, m0, m1){
  const cuts = [m0,m1];
  trip.forEach(b => { const s=b*TPB; if (s>=m0 && s<m1) cuts.push(s, s+TPB); });
  const cutArr = [...new Set(cuts)].sort((a,b) => a-b);
  const items = [];
  // last: 마디선을 넘어서까지 포함한 진짜 끝. 거기에 못 미쳐 끊긴 조각은 붙임줄로 잇는다
  const push = (s,e,c,last=e) => { while (s<e){ const cut=Math.min(e, cutArr.find(x => x>s)); items.push({s, e:cut, c, tie:!!c && cut<last}); s=cut; } };
  let pos = m0;
  const carry = chs.find(c => c.start < m0 && ends.get(c) > m0);   // 앞 마디에서 이어지는 음
  if (carry){
    const e = Math.min(ends.get(carry), m1), k = items.length;
    push(m0, e, carry, ends.get(carry)); items[k].cont = true; pos = e;
  }
  chs.filter(c => c.start>=m0 && c.start<m1).forEach(c => {
    if (c.start > pos) push(pos, c.start, null);
    const e = Math.min(ends.get(c), m1);
    push(c.start, e, c, ends.get(c));
    pos = e;
  });
  if (pos < m1) push(pos, m1, null);
  return items;
}

/* 두 성부일 때 위 성부의 쉼표: 아래 성부가 소리 내는 동안만 숨기고(음표와 겹치지 않게), 두 성부가 함께 쉬는 곳은 보이게 한다.
 * 아래 성부 음의 시작·끝에서 쉼표를 나눈다 (아래 성부의 쉼표는 늘 숨기므로, 함께 쉬는 곳에 쉼표가 하나는 보여야 박이 맞아 보인다) */
function upperRests(v1, v2){
  const notes = v2.filter(o => o.c);
  return v1.flatMap(it => {
    if (it.c) return [it];
    const pts = [...new Set([it.s, it.e, ...notes.flatMap(o => [o.s, o.e]).filter(t => t > it.s && t < it.e)])].sort((a,b) => a-b), out = [];
    for (let k=0; k+1<pts.length; k++){
      const s = pts[k], e = pts[k+1], ghost = e-s < T32 || notes.some(o => o.s < e && o.e > s);   // 32분음표보다 짧은 조각은 쓸 수 없어 숨긴다
      const last = out[out.length-1];
      if (last && last.ghost === ghost) last.e = e; else out.push({s, e, c:null, tie:false, ghost});
    }
    return out;
  });
}

/* 한 항목을 그릴 음표 길이들로 쪼갠다: [{d:'qd', ticks, trip}] */
const STRAIGHT = [[96,'w'],[72,'hd'],[48,'h'],[36,'qd'],[24,'q'],[18,'8d'],[12,'8'],[9,'16d'],[6,'16'],[3,'32']];
function pieces(it, trip){
  const L = it.e-it.s, inTrip = trip.has(Math.floor(it.s/TPB)) && L<TPB && L%T6===0, out=[];
  if (inTrip){ let r=L; for (const [t,d] of [[2*TR,'q'],[TR,'8'],[T6,'16']]) while (r>=t){ out.push({d, ticks:t, trip:true}); r-=t; } }
  else {
    const fill = r => { for (const [t,d] of STRAIGHT) while (r>=t){ out.push({d, ticks:t, trip:false}); r-=t; } };
    // 한 음표로 못 쓰는 길이면 박 경계에서 끊는다 (붙임줄이 박 경계에 오게)
    const restBreak=S.readable && !it.c && it.s%TPB && L>TPB-it.s%TPB;
    const head = it.s%TPB && (restBreak || !STRAIGHT.some(([t]) => t===L)) ? Math.min(L, TPB - it.s%TPB) : 0;
    fill(head); fill(L-head);
  }
  return out;
}

/* ---------- 악보 그리기 (VexFlow) ---------- */
const ink = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let PLAIN = false;                                 // PDF용: 색 표시 없이
let layout = [], hitboxes = [], chordHits = [], chordRows = [];

// 쉼표 높이: 위 성부는 위쪽, 아래 성부는 아래쪽에 둔다
const REST_KEY = {treble:{0:'b/4', 1:'e/5', '-1':'f/4'}, bass:{0:'d/3', 1:'g/3', '-1':'a/2'}};

function makeNote(c, d, clef, key, stem=0, ghost=false){
  const rest = !c;
  if (rest && ghost){ const g = new VF.GhostNote({duration:d}); g.__ghost = true; return g; }   // 아래 성부의 쉼표는 숨긴다
  const ps = rest ? null : [...c.byP.keys()].sort((a,b) => a-b);
  const keys = rest ? [REST_KEY[clef][stem]] : ps.map(p => vfKey(p, key.flats));
  const opts = {keys, duration:d+(rest?'r':''), clef};
  if (!rest){ if (stem) opts.stem_direction = stem; else opts.auto_stem = true; }
  const sn = new VF.StaveNote(opts);
  if (d.indexOf('d') > 0){ if (VF.Dot.buildAndAttach) VF.Dot.buildAndAttach([sn],{all:true}); else if (sn.addDotToAll) sn.addDotToAll(); }
  if (!rest && !PLAIN) ps.forEach((p,i) => {
    const n = byId(c.byP.get(p)); let col = null;
    if (n && n.id===S.sel) col = ink('--paper-sel'); else if (n && needsReview(n)) col = ink('--paper-warn');
    if (col) sn.setKeyStyle(i, {fillStyle:col, strokeStyle:col});
  });
  return sn;
}

/* 마디 중간 음자리표가 들어가는 자리(그 뒤 첫 음표·쉼표의 틱). 바뀌지 않으면 null */
const clefTickOf = st => { if (!st.change) return null; const it = st.voices[0].items.find(x => x.s >= st.change.tick); return it ? it.s : null; };
/* 보이지 않는 음자리표: 다른 보표·성부에 음자리표가 들어가는 박에서 같은 폭을 비워, 같은 박의 음표가 세로로 맞게 한다
 * (음자리표는 그 박의 음표를 오른쪽으로 미는데, 음자리표가 없는 쪽 음표는 그대로라 어긋난다) */
let CLEF_SPACERS = true;   // 점검용 (__dev.clefAlign(false)로 끄고 비교)
// 성부의 음표들을 보표에 붙인다 (Voice.setStave는 음표까지 내려가지 않는다). 물결선(Stroke)이 같은 박의 다른 보표 음 높이까지 읽기 때문에 그리기 전에 양손 모두 붙여 둔다
const onStave = (vs, stave) => vs.forEach(v => v.voice.getTickables().forEach(t => t.setStave(stave)));
function clefSpacer(clef){ const n = new VF.ClefNote(clef, 'small'); n.draw = function(){ this.setRendered(); }; return n; }

/* staff: {clef, change} — 마디 중간에 음자리표가 바뀌면 그 뒤 음표는 새 음자리표로 그린다.
 * showClef: 이 성부에 바뀌는 자리의 작은 음자리표를 넣을지 (보표당 한 성부만)
 * spacers: 보이지 않는 음자리표를 넣을 틱들, 오름차순 (다른 성부에 음자리표가 들어가는 자리) */
function buildVoice(items, staff, trip, key, ts, stem=0, ghost=false, showClef=false, spacers=[]){
  const notes=[], tiePairs=[], groups=[], runs=[[]], hits=[], at=[];
  let curTrip=-1, tieFrom=null, tieIn=null, clefShown=false;
  for (const it of items){
    const b = Math.floor(it.s/TPB), ps = pieces(it, trip), clef = clefAt(staff, it.s);
    if (showClef && staff.change && !clefShown && it.s >= staff.change.tick){
      notes.push(new VF.ClefNote(staff.change.clef, 'small'));
      clefShown = true; curTrip = -1; runs.push([]);
    }
    let tk = it.s;
    ps.forEach((pc,k) => {
      // 음자리표가 들어간 박 이후 첫 조각 앞에 (그 박에 걸쳐 이어지는 음이면 다음 조각 앞에). 음자리표 뒤로는 그 보표가 계속 밀리기 때문
      while (spacers.length && tk >= spacers[0]){ notes.push(clefSpacer(clef)); spacers = spacers.slice(1); }
      const sn = makeNote(it.c, pc.d, clef, key, stem, (ghost || it.ghost) && !pc.trip);
      const t0 = tk; at.push({tick:tk, sn}); tk += pc.ticks;
      if (k===0 && it.c && it.s===it.c.start){
        // 긁은 화음: 이 보표에 두 음 넘게 있으면 물결선
        if (it.c.roll && it.c.byP.size > 1) sn.addStroke(0, new VF.Stroke(VF.Stroke.Type.ARPEGGIO_DIRECTIONLESS));
        const gs = gracesOf(it.c);
        if (gs.length){
          const clusters=graceGroups(gs);
          const gn = clusters.map(notes => {
            const n = new VF.GraceNote({keys:notes.map(g=>vfKey(g.p,key.flats)), duration:clusters.length>1?'16':'8', slash:clusters.length===1, clef});
            notes.forEach((g,i)=>{ const acc=graceAccidental(g.p,key); if (acc) n.addModifier(new VF.Accidental(acc),i); });
            return n;
          });
          const group = new VF.GraceNoteGroup(gn, true);
          if (gn.length>1) group.beamNotes();
          sn.addModifier(group, 0);
        }
      }
      if (tieFrom && it.c) tiePairs.push([tieFrom, sn]);
      if (k===0 && it.cont) tieIn = sn;
      tieFrom = it.c && (k<ps.length-1 || it.tie) ? sn : null;
      notes.push(sn);
      if (it.c) hits.push({sn, c:it.c, t0, t1:tk});   // t0~t1: 이 조각이 소리 나는 틱 (재생 중 색칠)
      if (pc.trip){ if (curTrip!==b){ curTrip=b; groups.push([]); runs.push([]); } groups[groups.length-1].push(sn); }
      else if (sn.__ghost){ curTrip=-1; runs.push([]); }   // 숨긴 쉼표는 빔을 끊는다
      else { if (curTrip!==-1){ curTrip=-1; runs.push([]); } runs[runs.length-1].push(sn); }
    });
  }
  const tuplets = groups.filter(g => g.length).map(g => { const sx = g.some(n => n.getDuration()==='16');   // 6잇단은 '6'으로 표시
    return new VF.Tuplet(g, {num_notes:sx ? 6 : 3, notes_occupied:sx ? 4 : 2, ratioed:false, location: stem<0 ? -1 : 1}); });
  const beamGroups = ts==='6/8' ? [new VF.Fraction(3,8)] : [new VF.Fraction(2,8)];
  const beamOpts = stem ? {groups:beamGroups, stem_direction:stem} : {groups:beamGroups};
  const beams = [];
  runs.forEach(r => { if (r.length>1) beams.push(...VF.Beam.generateBeams(r, beamOpts)); });
  groups.forEach(g => { if (g.length>1 && g.every(n => !n.isRest() && (n.getDuration()==='8' || n.getDuration()==='16'))) beams.push(new VF.Beam(g)); });
  const [num,den] = ts.split('/').map(Number);
  const voice = new VF.Voice({num_beats:num, beat_value:den});
  voice.setMode(VF.Voice.Mode.SOFT);
  voice.addTickables(notes);
  const ties = tiePairs.map(([a,b]) => new VF.StaveTie({first_note:a, last_note:b,
    first_indices:a.getKeys().map((_,i)=>i), last_indices:b.getKeys().map((_,i)=>i)}));
  // tieIn: 앞 마디에서 이어 온 첫 음표, tieOut: 다음 마디로 이어지는 마지막 음표 (마디를 넘는 붙임줄은 drawScore가 긋는다)
  return {voice, beams, tuplets, ties, hits, at, tieIn, tieOut:tieFrom};
}

/* 음이 오선 밖으로 얼마나 나가는지(px): 위쪽, 아래쪽(음표 머리). 음자리표마다 오선의 맨 위·아래 줄 위치가 다르다.
 * stemAbove·stemBelow: 기둥 끝과 셋잇단 괄호까지 (아래 성부의 아래로 뻗은 기둥이 다음 줄 코드 이름과 겹치지 않게) */
const STEM_STEPS = 7, TUPLET_PX = 20;   // 기둥 길이 3.5칸(오선 한 칸 = 2스텝), 셋잇단 괄호와 숫자 자리
function staffReach(m, h, flats){
  let above = 0, below = 0, stemAbove = 0, stemBelow = 0;
  for (const v of m[h].voices) for (const it of v.items){
    if (!it.c) continue;
    const lines = STAFF_LINES[clefAt(m[h], it.s)];
    const steps = [...it.c.byP.keys()].map(p => staffStep(p, flats));
    for (const p of [...it.c.byP.keys(), ...gracesOf(it.c).map(g => g.p)]){
      const step = staffStep(p, flats);
      above = Math.max(above, (step-lines.top)*5); below = Math.max(below, (lines.bottom-step)*5);
    }
    // 기둥 방향: 성부가 정한 쪽, 아니면 VexFlow처럼 음들의 가운데가 셋째 줄 아래면 위로
    const lo = Math.min(...steps), hi = Math.max(...steps), up = v.stem ? v.stem > 0 : (lo+hi)/2 < lines.bottom+4;
    const tup = A.trip[h].has(Math.floor(it.s/TPB)) ? TUPLET_PX : 0;   // 괄호는 기둥 쪽 (아래 성부면 아래)
    if (up) stemAbove = Math.max(stemAbove, (hi+STEM_STEPS-lines.top)*5 + (v.stem >= 0 ? tup : 0));
    else stemBelow = Math.max(stemBelow, (lines.bottom-(lo-STEM_STEPS))*5 + (v.stem < 0 ? tup : 0));
  }
  return {above, below, stemAbove, stemBelow};
}

/* 줄마다 보표 위치를 정한다. 음이 오선 밖으로 많이 나가는 줄은 그만큼 위·사이·아래를 넓혀 겹치지 않게 한다.
 * lines: [[마디, …], …] */
const CHORD_ROOM = 28;
function systemLayout(lines, flats){
  const out = []; let cursor = 6;
  for (const ms of lines){
    const r = ms.map(m => staffReach(m,'R',flats)), l = ms.map(m => staffReach(m,'L',flats));
    // 음표 머리 기준에 더해, 기둥·괄호가 그보다 더 나가면 그만큼 (사이 간격은 여유가 있어 일부만 더한다)
    const aboveR = Math.max(0, ...r.map(x => x.above)), belowR = Math.max(0, ...r.map(x => Math.max(x.below, x.stemBelow - 20)));
    const aboveL = Math.max(0, ...l.map(x => Math.max(x.above, x.stemAbove - 20))), belowL = Math.max(0, ...l.map(x => Math.max(x.below, x.stemBelow - 12)));
    const room = A.chords.length ? CHORD_ROOM : 0;              // 줄 맨 위 코드 이름 자리
    const yT = cursor + room + Math.max(0, aboveR + 34 - 40);  // 오선 맨 윗줄은 yT+40에 그려진다. 34는 기둥·빔·셋잇단 자리
    const gap = belowR + aboveL + (S.readable ? 36 : 56);              // 오른손 맨 아랫줄 ~ 왼손 맨 윗줄
    const yB = yT + 40 + gap;
    out.push({yT, yB, yC: cursor + 16});
    cursor = yB + 80 + belowL + (S.readable ? 20 : 30);
  }
  return {systems: out, height: cursor + 6};
}

/* 한 마디의 성부들을 만든다 (그리기 전에 폭을 재는 데도 쓴다) */
function buildMeasure(m, key, ts){
  const clefTicks = CLEF_SPACERS ? ['R','L'].map(h => clefTickOf(m[h])).filter(t => t!==null) : [];
  const staffVoices = h => m[h].voices.map((v,idx) => {
    const own = idx===0 ? clefTickOf(m[h]) : null;   // 진짜 음자리표를 넣는 성부는 그 자리에 빈칸이 필요 없다
    return buildVoice(v.items, m[h], A.trip[h], key, ts, v.stem, v.ghost, idx===0, clefTicks.filter(t => t!==own).sort((a,b) => a-b));
  });
  const vR = staffVoices('R'), vL = staffVoices('L');
  VF.Accidental.applyAccidentals(vR.map(v => v.voice), key.id);   // 같은 보표의 두 성부는 임시표를 함께 따진다
  VF.Accidental.applyAccidentals(vL.map(v => v.voice), key.id);
  const fmt = new VF.Formatter(); fmt.joinVoices(vR.map(v => v.voice)); fmt.joinVoices(vL.map(v => v.voice));
  return {vR, vL, fmt};
}

/* 마디마다 음표가 겹치지 않는 최소 폭을 재고, 그 폭으로 한 줄에 들어가는 만큼 마디를 담는다 */
const LINE_HEAD = 74, TIME_SIG_W = 28, CLEF_CHANGE_W = 24, MIN_MEASURE_W = 110;
function measureNeeds(meas, key, ts){
  return meas.map(m => {
    const b = buildMeasure(m, key, ts);
    // VexFlow의 최소 폭은 넉넉하게 잡힌 값이라 7할이면 음표가 겹치지 않는다. 꾸밈음 폭은 덜 들어가 따로 더한다
    const min = b.fmt.preCalculateMinTotalWidth([...b.vR, ...b.vL].map(v => v.voice));
    let graces = 0;
    for (const h of ['R','L']) for (const v of m[h].voices) for (const it of v.items) if (it.c && it.s===it.c.start) graces += gracesOf(it.c).length;
    return Math.max(MIN_MEASURE_W, min*0.7 + 32 + 18*graces);
  });
}
function headOf(m, lineStart){
  const prev = A.measures[m.index-1];
  if (lineStart) return LINE_HEAD + (m.index===0 ? TIME_SIG_W : 0);
  return (prev && (prev.R.endClef!==m.R.clef || prev.L.endClef!==m.L.clef) ? CLEF_CHANGE_W : 0)
       + (m.R.change || m.L.change ? CLEF_CHANGE_W : 0);   // 마디 중간 음자리표 자리
}
function breakLines(meas, needs, usable, maxPer){
  const lines = []; let cur = [], used = 0;
  meas.forEach((m,k) => {
    if (cur.length &&(used + needs[k] + headOf(m, false) > usable || cur.length >= maxPer || (S.readable && cur.length>=3 && used>usable*.66))){ lines.push(cur); cur = []; used = 0; }
    cur.push({m, need:needs[k]}); used += needs[k] + headOf(m, cur.length===1);
  });
  if (cur.length) lines.push(cur);
  return lines;
}

function drawScore(box, W, meas, maxPer){
  const key = A.key, ts = S.ts, total = A.measures.length;
  const left=34, right=6, usable=W-left-right;
  maxPer = maxPer || clamp(Math.floor(usable/150), 1, 6);
  const lines = breakLines(meas, measureNeeds(meas, key, ts), usable, maxPer);
  const L = systemLayout(lines.map(line => line.map(e => e.m)), key.flats);
  const r = new VF.Renderer(box, VF.Renderer.Backends.SVG); r.resize(W, L.height);
  const ctx = r.getContext();
  const lay = [], hits = [], chordHits = [], chordRows = [];   // chordHits: 코드 이름 자리, chordRows: 줄마다 코드 줄의 박 위치 (코드 고치기)
  let carry = null;                                // 앞 마디에서 다음 마디로 이어지는 음표들 {i, R:[], L:[]}
  let chordEndX = -1e9, lineChords = [], lineTop = Infinity, lineBeats = [];   // 같은 줄의 코드 이름들: 줄을 다 그린 뒤 가장 높은 음표 바로 위에 한 줄로 쓴다
  lines.forEach((line, sys) => {
    const heads = line.map((e,k) => headOf(e.m, k===0));
    const sumNeed = line.reduce((s,e) => s+e.need, 0), free = usable - heads.reduce((s,h) => s+h, 0);
    let stretch = free/sumNeed;
    if (sys===lines.length-1 && (!S.readable || line.length<3)) stretch = Math.min(stretch, 1.4);  // 마디가 적은 마지막 줄은 너무 늘이지 않는다
    let x = left;
    line.forEach((e,col) => {
      const w = heads[col] + e.need*stretch;
      drawMeasure(e.m, x, w, col, col===line.length-1, L.systems[sys]);
      x += w;
    });
  });
  return {lay, hits, chordHits, chordRows};

  // 마디를 넘는 붙임줄: 같은 줄이면 두 음표를 잇고, 줄이 바뀌면 줄 끝·줄 처음에 반쪽씩 긋는다
  function crossTies(i, vR, vL, col, lineEnd){
    const tie = (a, b, ia, ib) => new VF.StaveTie({first_note:a, last_note:b, first_indices:ia, last_indices:ib}).setContext(ctx).draw();
    const all = sn => sn.getKeys().map((_,k) => k);
    const outs = {R:vR.map(v => v.tieOut).filter(Boolean), L:vL.map(v => v.tieOut).filter(Boolean)};
    for (const [h, vs] of [['R',vR], ['L',vL]]) for (const b of vs.map(v => v.tieIn).filter(Boolean)){
      if (col===0 || !carry || carry.i!==i-1){ tie(null, b, all(b), all(b)); continue; }
      const kb = b.getKeys();
      for (const a of carry[h]){
        const ia = [], ib = [];
        a.getKeys().forEach((key,k) => { const j = kb.indexOf(key); if (j>=0){ ia.push(k); ib.push(j); } });
        if (ia.length) tie(a, b, ia, ib);
      }
    }
    if (lineEnd){ for (const a of [...outs.R, ...outs.L]) tie(a, null, all(a), all(a)); carry = null; }
    else carry = {i, ...outs};
  }

  // 코드 이름: 그 박에 시작하는 음표 위치에, 음표가 없으면 앞뒤 음표 사이를 박자 비례로 나눈 위치에
  function chordMarks(i, vR, vL, sT, yC, col, lineEnd){
    if (col===0){ chordEndX = -1e9; lineChords = []; lineTop = Infinity; lineBeats = []; }
    // 이 마디에서 가장 높이 올라간 것 (음표·기둥·셋잇단 괄호, 오선 맨 윗줄)
    let top = sT.getYForLine(0) - 6;
    for (const v of vR){
      for (const a of v.at){ try { top = Math.min(top, a.sn.getBoundingBox().getY()); } catch(e){} }
      if (v.tuplets.length) top -= 22;
    }
    lineTop = Math.min(lineTop, top);
    const m0 = i*A.M, m1 = m0+A.M, cs = A.chords.filter(c => c.tick>=m0 && c.tick<m1);
    const pts = [...vR, ...vL].flatMap(v => v.at).map(a => ({tick:a.tick, x:a.sn.getAbsoluteX()})).sort((a,b) => a.tick-b.tick);
    pts.push({tick:m1, x:sT.getNoteEndX()});
    const xAt = t => { const k = pts.findIndex(p => p.tick >= t), b = pts[k], a = k>0 ? pts[k-1] : {tick:m0, x:sT.getNoteStartX()};
      return b.tick===t || b.tick===a.tick ? b.x : a.x + (b.x-a.x)*(t-a.tick)/(b.tick-a.tick); };
    lineBeats.push({i, x0:sT.getX(), x1:sT.getX()+sT.getWidth(), xs:Array.from({length:A.M/TPB}, (_,b) => xAt(m0 + b*TPB))});
    for (const c of cs){ const label = chordName(c, A.key); const px = Math.max(xAt(c.tick) - 2, chordEndX + (S.readable?14:8));
      lineChords.push({label, px, c}); chordEndX = px + label.length*10.5; }   // 15px 글꼴 기준 글자 폭 어림 (PDF에서 더 넓게 찍혀 넉넉히)
    if (!lineEnd || !A.chords.length) return;
    const y = Math.max(yC, lineTop - 12);    // 줄 위 코드 자리보다 위로는 올리지 않는다
    chordRows.push({y0:y-18, y1:y+5, ms:lineBeats});
    ctx.save(); ctx.setFont(CHORD_FONT, 15);
    lineChords.forEach(l => {   // 화면에서는 직접 고친 코드를 강조색으로
      ctx.setFillStyle(PLAIN ? '#000000' : l.c.fix && ink('--accent') || ink('--paper-ink') || '#000000');
      ctx.fillText(l.label, l.px, y);
      chordHits.push({x:l.px, y:y-15, w:l.label.length*9, h:19, tick:l.c.tick});
    });
    ctx.restore();
  }

  function drawMeasure(m, x, w, col, lineEnd, {yT, yB, yC}){
    const i = m.index;
    const sT = new VF.Stave(x,yT,w), sB = new VF.Stave(x,yB,w), prev = A.measures[i-1];
    if (col===0){ sT.addClef(m.R.clef).addKeySignature(key.id); sB.addClef(m.L.clef).addKeySignature(key.id);
      if (i===0){ sT.addTimeSignature(ts); sB.addTimeSignature(ts); } }
    else {   // 줄 중간에서 음자리표가 바뀌면 마디 앞에 작게 쓴다
      if (prev && prev.R.endClef!==m.R.clef) sT.addClef(m.R.clef, 'small');
      if (prev && prev.L.endClef!==m.L.clef) sB.addClef(m.L.clef, 'small');
    }
    if (i===total-1){ try { const BT = VF.BarlineType || VF.Barline.type; sT.setEndBarType(BT.END); sB.setEndBarType(BT.END); } catch(e){} }
    const sx = Math.max(sT.getNoteStartX(), sB.getNoteStartX()); sT.setNoteStartX(sx); sB.setNoteStartX(sx);
    sT.setContext(ctx).draw(); sB.setContext(ctx).draw();
    if (col===0){ new VF.StaveConnector(sT,sB).setType('brace').setContext(ctx).draw(); new VF.StaveConnector(sT,sB).setType('singleLeft').setContext(ctx).draw(); }
    new VF.StaveConnector(sT,sB).setType(i===total-1 ? 'boldDoubleRight' : 'singleRight').setContext(ctx).draw();
    if (PLAIN && col===0 && i>0){ ctx.save(); ctx.setFont('Arial', 10); ctx.setFillStyle('#777777'); ctx.fillText(String(i+1), x, yT+28); ctx.restore(); }
    const {vR, vL, fmt} = buildMeasure(m, key, ts);   // 폭을 잴 때 쓴 것과 별개로 새로 만든다 (VexFlow 객체는 한 번만 배치할 수 있다)
    onStave(vR, sT); onStave(vL, sB);
    fmt.format([...vR, ...vL].map(v => v.voice), Math.max(40, sT.getNoteEndX()-sx-14));
    vR.forEach(v => v.voice.draw(ctx,sT)); vL.forEach(v => v.voice.draw(ctx,sB));
    [...vR, ...vL].forEach(v => {
      v.beams.forEach(b => b.setContext(ctx).draw());
      v.tuplets.forEach(t => t.setContext(ctx).draw());
      v.ties.forEach(t => t.setContext(ctx).draw());
      v.hits.forEach(({sn,c,t0,t1}) => { try { const bb=sn.getBoundingBox(); hits.push({x:bb.getX(), y:bb.getY(), w:bb.getW(), h:bb.getH(), c, t0, t1, id:sn.getAttribute('id')}); } catch(e){} });
    });
    crossTies(i, vR, vL, col, lineEnd);
    try { chordMarks(i, vR, vL, sT, yC, col, lineEnd); } catch(e){ console.error(e); }
    lay.push({i, x, y:yT+26, w, h:(yB+86)-(yT+26)});
  }
}

function scoreScale(){ return S.readable ? 1.08 : 1; }
function renderScore(){
  if(S.engrave && window.SMEngraver?.ready() && S.notes.some(visible)){
    try{
      const view=window.SMEngraver.draw($('#score'),musicXml(),A,byId,beatPos,TPB);
      layout=view.layout;hitboxes=view.hits;chordHits=[];chordRows=[];lit=[];lastMeasure=-1;
      return;
    }catch(err){ console.warn(err);toast('Verovio 조판 실패 · 기본 악보로 표시합니다.'); }
  }
  const host = $('#score');
  if (!VF){ host.innerHTML = '<p class="score-fail">악보 엔진(VexFlow)을 불러오지 못했습니다.</p>'; return; }
  host.innerHTML = ''; host.classList.remove('vrscore');
  const box = document.createElement('div'); host.appendChild(box);
  const scale=scoreScale();
  const out = drawScore(box, Math.max(300, Math.floor(host.clientWidth/scale)), A.measures,S.readable?4:undefined);
  box.style.position='relative'; box.style.zoom=scale;
  layout = out.lay; hitboxes = out.hits; chordHits = out.chordHits; chordRows = out.chordRows;
  hitboxes.forEach(h => { h.el = h.id && box.querySelector('#vf-' + CSS.escape(h.id)); });
  lit = [];
  layout.forEach(L => {
    const d = document.createElement('div'); d.className='mbox';
    d.style.cssText = `left:${L.x}px;top:${L.y}px;width:${L.w}px;height:${L.h}px`;
    d.innerHTML = `<span class="mnum">${L.i+1}</span>`; box.appendChild(d); L.el = d;
  });
  lastMeasure = -1;
}
let scoreTimer = 0;
if(window.SMEngraver)window.SMEngraver.onReady=()=>{if(A && S.engrave)scheduleScore();};
function scheduleScore(){
  clearTimeout(scoreTimer);
  scoreTimer = setTimeout(() => { try { renderScore(); } catch(e){ console.error(e); } }, A && A.measures.length>40 ? 150 : 50);
}

/* ---------- 내보내기 ---------- */
// A4에 폭 760px로 그리면 한 쪽에 약 1100px, 제목이 있는 첫 쪽은 약 1040px가 들어간다
const CHORD_FONT = 'Segoe UI Symbol';               // ♭·♯가 모두 들어 있는 글꼴 (PDF에서도 같은 글꼴을 쓴다)
const PAGE_H = 1100, FIRST_PAGE_H = 1040;
function printPages(){
  const host=$('#printHost'), W=S.readable?1100:760, maxPer=S.readable?3:4, all=A.measures, pages=[];
  PLAIN = true;
  try {
    // 줄 나누기를 먼저 정하고, 줄을 하나씩 더해 가며 쪽에 들어가는 만큼만 담는다
    const lines = breakLines(all, measureNeeds(all, A.key, S.ts), W-40, maxPer).map(line => line.map(e => e.m));
    let start = 0;
    while (start < lines.length){
      const limit = (pages.length ? PAGE_H : FIRST_PAGE_H)*W/760;
      let n = 1;
      while ((!S.readable || n<5) && start+n < lines.length && systemLayout(lines.slice(start, start+n+1), A.key.flats).height <= limit) n++;
      host.innerHTML=''; const box=document.createElement('div'); host.appendChild(box);
      drawScore(box, W, lines.slice(start, start+n).flat(), maxPer);
      pages.push(new XMLSerializer().serializeToString(box.querySelector('svg')));
      start += n;
    }
  } finally { PLAIN = false; host.innerHTML=''; }
  return pages;
}
const xmlEsc = s => String(s).replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
const XTYPE = {w:'whole',h:'half',q:'quarter','8':'eighth','16':'16th','32':'32nd'};
function xmlPitch(p, flats){
  const name=(flats?VFL:VSH)[p%12], alter = name.length>1 ? (name[1]==='#'?1:-1) : 0;
  return `<pitch><step>${name[0].toUpperCase()}</step>${alter?`<alter>${alter}</alter>`:''}<octave>${Math.floor(p/12)-1}</octave></pitch>`;
}
// MusicXML pitch/alter encodes sound. Verovio also needs the written accidental.
// Merge voices chronologically within each staff, resetting at every barline.
// In a neutral key use flat sevenths/thirds; keep raised fourths sharp.
function flatFor(p,flats,chord){
  if(!S.readable || S.key!=='auto')return flats;
  const pc=p%12;
  if(![1,3,6,8,10].includes(pc))return flats;
  // Spell a chromatic third from the other keys in the same voicing.
  const pcs=new Set(Array.from(chord.byP.keys(),k=>k%12));
  if(pcs.has((pc+8)%12) && pcs.has((pc+3)%12) && ![1,3,6,8,10].includes((pc+8)%12))return false;
  if(pcs.has((pc+9)%12) && pcs.has((pc+4)%12) && ![1,3,6,8,10].includes((pc+9)%12))return true;
  if(A.key.id==='C')return pc!==6;
  return flats;
}
function writtenSigns(staff,flats,fifths){
  const order=(fifths<0?'BEADGCF':'FCGDAEB').slice(0,Math.abs(fifths));
  const state=new Map(), signs=new Map(), events=[];
  for(const v of staff.voices) for(const it of v.items){
    if(!it.c || it.cont || it.s!==it.c.start)continue;
    for(const g of gracesOf(it.c))
      events.push({tick:it.s,order:g.t,id:g.id,p:g.p,flat:flatFor(g.p,flats,it.c)||graceRaises(g.p,it.c)});
    for(const [p,id] of it.c.byP)
      events.push({tick:it.s,order:Infinity,id,p,flat:flatFor(p,flats,it.c)});
  }
  events.sort((a,b)=>a.tick-b.tick || a.order-b.order);
  for(const n of events){
    const name=(n.flat?VFL:VSH)[n.p%12], letter=name[0].toUpperCase();
    const key=letter+Math.floor(n.p/12);
    const alter=name.length===1?0:name[1]==='#'?1:-1;
    const before=state.get(key)??(order.includes(letter)?Math.sign(fifths):0);
    if(before!==alter) signs.set(n.id,'<accidental>'+['flat','natural','sharp'][alter+1]+'</accidental>');
    state.set(key,alter);
  }
  return signs;
}
function graceRaises(p,c){return !(S.readable && S.key==='auto' && A.key.id==="C" && p%12===6) && c.byP.has(p+1) && [1,3,6,8,10].includes(p%12);}
function partXml(items, trip, staff, voice, flats, signs, ghost=false, change=null){
  let out='', tieOpen=false, clefDone=false;
  const parts=items.flatMap(it=>{
    let tick=it.s;
    return pieces(it,trip).map(pc=>{
      const depth=it.c?({'8':1,'16':2,'32':3}[pc.d.replace('d','')]||0):0;
      const a={tick,depth,trip:pc.trip};tick+=pc.ticks;return a;
    });
  });
  let index=0;
  function beamAt(i){
    const p=parts[i], neighbor=j=>parts[j] && Math.floor(parts[j].tick/TPB)===Math.floor(p.tick/TPB)?parts[j].depth:0;
    const l=neighbor(i-1),r=neighbor(i+1);
    if(!l && !r)return '';
    let beams='';
    for(let b=1;b<=p.depth;b++){
      const v=l>=b?(r>=b?'continue':'end'):(r>=b?'begin':l?'backward hook':'forward hook');
      beams+='<beam number="'+b+'">'+v+'</beam>';
    }
    return beams;
  }
  for (const it of items){
    if (change && !clefDone && it.s >= change.tick){ out += `<attributes>${clefXml(staff, change.clef)}</attributes>`; clefDone = true; }
    const ps = pieces(it, trip);
    ps.forEach((pc,k) => {
      const ix=index++,beams=beamAt(ix);
      const same=j=>parts[j]?.trip && Math.floor(parts[j].tick/TPB)===Math.floor(parts[ix].tick/TPB);
      const tuplet=pc.trip?((same(ix-1)?'':'<tuplet type="start" bracket="yes"/>')+(same(ix+1)?'':'<tuplet type="stop"/>')):'';
      const tupleMarks=tuplet?'<notations>'+tuplet+'</notations>':'';
      const base = pc.d.replace('d',''), dot = pc.d.includes('d') ? '<dot/>' : '';
      const tm = pc.trip ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
      const tail = `<voice>${voice}</voice><type>${XTYPE[base]}</type>${dot}`;
      if (!it.c){ out += `<note${ghost||it.ghost?' print-object="no"':''}><rest/><duration>${pc.ticks}</duration>${tail}${tm}<staff>${staff}</staff>${tupleMarks}</note>`; tieOpen=false; return; }
      const gs=k===0 && it.s===it.c.start?gracesOf(it.c):[];
      const raises=p=>graceRaises(p,it.c);
      if (gs.length){
        const clusters=graceGroups(gs);
        for (const [gi,notes] of clusters.entries()) notes.forEach((g,i)=>{
          out += `<note id="smn${g.id}g"><grace${clusters.length===1?' slash="yes"':''}/>${i?'<chord/>':''}${xmlPitch(g.p,raises(g.p)||flatFor(g.p,flats,it.c))}<voice>${voice}</voice><type>${clusters.length===1?'eighth':'16th'}</type>${signs.get(g.id)||''}<staff>${staff}</staff>${!gi&&!i?'<notations><slur type="start" number="'+voice+'"/></notations>':''}</note>`;
        });
      }
      const stop = tieOpen || (k===0 && !!it.cont), start = k<ps.length-1 || it.tie;
      const ties = (stop?'<tie type="stop"/>':'') + (start?'<tie type="start"/>':'');
      const arp = k===0 && it.s===it.c.start && it.c.roll ? '<arpeggiate/>' : '';
      const articulation=it.c.shortMark && !stop?'<articulations><staccatissimo/></articulations>':'';
      const tied = (stop||start||arp||articulation) ? `<notations>${stop?'<tied type="stop"/>':''}${start?'<tied type="start"/>':''}${arp}${articulation}</notations>` : '';
      [...it.c.byP.keys()].sort((a,b)=>a-b).forEach((p,i) => {
        const acc=stop?'':signs.get(it.c.byP.get(p))||'';
        const slur='<slur type="stop" number="'+voice+'"/>';
        const marks=gs.length&&!i?(tied?tied.replace('</notations>',slur+'</notations>'):'<notations>'+slur+'</notations>'):tied;
        out += `<note id="smn${it.c.byP.get(p)}t${it.s}p${k}">${i?'<chord/>':''}${xmlPitch(p,flatFor(p,flats,it.c))}<duration>${pc.ticks}</duration>${ties}${tail}${acc}${tm}<staff>${staff}</staff>${i?'':beams}${i||!tuplet?marks:marks?marks.replace('</notations>',tuplet+'</notations>'):tupleMarks}</note>`;
      });
      tieOpen = start;
    });
  }
  return out;
}
/* 코드 이름: 마디 처음 기준 offset으로 둔다 */
const XKIND = {'':'major', m:'minor', '7':'dominant', M7:'major-seventh', m7:'minor-seventh', 'm7♭5':'half-diminished', dim7:'diminished-seventh',
  dim:'diminished', aug:'augmented', sus4:'suspended-fourth', '7sus4':'suspended-fourth', '6':'major-sixth', m6:'minor-sixth'};
function harmonyXml(i, key){
  const m0 = i*A.M+(i===0?leadTicks:0), N = chordSpell(key);
  const step = (name, tag) => `<${tag}-step>${name[0]}</${tag}-step>${name.length>1 ? `<${tag}-alter>${name[1]==='♯'?1:-1}</${tag}-alter>` : ''}`;
  return A.chords.filter(c => c.tick>=m0 && c.tick<(i+1)*A.M && c.root!==null).map(c => {
    const lab = c.label && c.label.match(/^([A-G][♭♯]?)(.*?)(?:\/([A-G][♭♯]?))?$/);   // 사용자가 적은 이름은 적은 철자 그대로
    const raised=c.kind.startsWith('dim') && A.chords.some(d=>d.tick>c.tick && d.tick<=c.tick+TPB*2 && d.root===(c.root+1)%12);
    const rootN = lab ? lab[1] : raised?SH[c.root]:N[c.root], bassN = lab ? lab[3] : c.bass!==null && c.bass!==c.root ? bassSpell(c.root, c.bass, N) : null;
    const deg = c.kind==='7sus4' ? '<degree><degree-value>7</degree-value><degree-alter>-1</degree-alter><degree-type>add</degree-type></degree>' : '';
    return `<harmony id="smh${c.tick}"><root>${step(rootN,'root')}</root><kind text="${xmlEsc(lab ? lab[2] : c.kind==='7sus4'?'sus4':c.kind)}">${XKIND[c.kind]}</kind>${bassN ? `<bass>${step(bassN,'bass')}</bass>` : ''}${deg}${c.tick>m0 ? `<offset>${c.tick-m0}</offset>` : ''}</harmony>`;
  }).join('');
}
const clefXml = (num, clef) => clef==='treble' ? `<clef number="${num}"><sign>G</sign><line>2</line></clef>` : `<clef number="${num}"><sign>F</sign><line>4</line></clef>`;
/* 한 보표의 성부들 (오른손 1·2, 왼손 5·6번 성부) */
function staffXml(m, h, staff, flats){
  const signs=writtenSigns(m[h],flats,FIFTHS[A.key.id]);
  const cut=m.index===0?leadTicks:0;
  const trimmed=items=>cut?items.filter(it=>it.e>cut).map(it=>({...it,s:Math.max(it.s,cut)})):items;
  return m[h].voices.map((v,idx) => (idx ? `<backup><duration>${A.M-cut}</duration></backup>` : '')
    + partXml(trimmed(v.items), A.trip[h], staff, (staff===1 ? 1 : 5)+idx, flats, signs, v.ghost, idx===0 ? m[h].change : null)).join('');
}
function musicXml(){
  const [beats, type] = S.ts.split('/'), key = A.key, last = A.measures.length-1;
  const measures = A.measures.map((m,i) => {
    const prev = A.measures[i-1];
    let attrs = i ? '' : `<attributes><divisions>${TPB}</divisions><key><fifths>${FIFTHS[key.id]}</fifths></key><time><beats>${beats}</beats><beat-type>${type}</beat-type></time><staves>2</staves>${clefXml(1,m.R.clef)}${clefXml(2,m.L.clef)}</attributes>`
      + `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${avgTempo()}</per-minute></metronome></direction-type><sound tempo="${avgTempo()}"/></direction>`;
    if (prev && (prev.R.endClef!==m.R.clef || prev.L.endClef!==m.L.clef))
      attrs += `<attributes>${prev.R.endClef!==m.R.clef ? clefXml(1,m.R.clef) : ''}${prev.L.endClef!==m.L.clef ? clefXml(2,m.L.clef) : ''}</attributes>`;
    const end = i===last ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '';
    const cut=i===0?leadTicks:0;
    return `<measure id="smbar${i}" number="${i+(leadTicks?0:1)}"${cut?' implicit="yes"':''}>${i && S.engrave && i%3===0?'<print new-system="yes"/>':''}${attrs}${harmonyXml(i, key)}${staffXml(m,'R',1,key.flats)}<backup><duration>${A.M-cut}</duration></backup>${staffXml(m,'L',2,key.flats)}${end}</measure>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${xmlEsc(baseName())}</work-title></work><identification><encoding><software>ScoreMake</software></encoding></identification>
<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
${measures}
</part></score-partwise>`;
}
const baseName = () => S.name.replace(/\.[^.]+$/, '');

/* ---------- 캔버스 공통 ---------- */
function fit(cv, w, h){
  const dpr = window.devicePixelRatio || 1;
  if (cv.width!==Math.round(w*dpr) || cv.height!==Math.round(h*dpr)){ cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr); }
  cv.style.width = w+'px'; cv.style.height = h+'px';
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); return ctx;
}
function colors(){ const s=getComputedStyle(document.documentElement), g=n=>s.getPropertyValue(n).trim();
  return {roll:g('--roll'), rollDark:g('--roll-dark'), grid:g('--grid'), gridStrong:g('--grid-strong'), fg:g('--fg'), muted:g('--muted'),
    accent:g('--accent'), rh:g('--rh'), lh:g('--lh'), warn:g('--warn'), panel:g('--panel'), line:g('--line'), raise:g('--raise'),
    keyW:g('--key-white'), keyB:g('--key-black'), pedal:g('--pedal')}; }
const BLACK = new Set([1,3,6,8,10]);
const ROLL = {ruler:26, row:7, minP:36, maxP:88, pedal:10};
const rollH = () => ROLL.ruler + (ROLL.maxP-ROLL.minP+1)*ROLL.row + ROLL.pedal;
const yOf = p => ROLL.ruler + (ROLL.maxP-p)*ROLL.row;
const pOfY = y => ROLL.maxP - Math.floor((y-ROLL.ruler)/ROLL.row);
const splitY = () => yOf(S.split) + ROLL.row;
const lastNoteEnd = () => S.notes.length ? Math.max(...S.notes.map(n => n.t+n.d)) : 0;
const totalSec = () => Math.max(S.duration, lastNoteEnd()) + 0.5;
const fmtT = t => { const m=Math.floor(t/60), s=t-m*60; return `${m}:${s.toFixed(1).padStart(4,'0')}`; };
function sounding(){ const t=now(), m=new Map(); for (const n of S.notes) if (t>=n.t && t<n.t+n.d) m.set(n.p, handOf(n)); return m; }

/* ---------- 피아노롤 (화면 폭만큼만 그리고, 가로 스크롤 위치에 맞춰 옮겨 그림) ---------- */
function drawRoll(){
  const cv=$('#roll'), sc=$('#rollScroll'), inner=$('#rollInner'), pps=S.zoom, H=rollH();
  const total = Math.ceil(totalSec()*pps);
  inner.style.width = Math.max(total, sc.clientWidth)+'px'; inner.style.height = H+'px';
  const W = sc.clientWidth, X = sc.scrollLeft, t0 = X/pps, t1 = (X+W)/pps;
  const ctx = fit(cv, W, H), C = colors();
  ctx.translate(-X, 0);
  ctx.fillStyle=C.roll; ctx.fillRect(X,0,W,H);
  for (let p=ROLL.minP; p<=ROLL.maxP; p++){
    if (BLACK.has(p%12)){ ctx.fillStyle=C.rollDark; ctx.fillRect(X,yOf(p),W,ROLL.row); }
    if (p%12===0){ ctx.fillStyle=C.grid; ctx.fillRect(X,yOf(p)+ROLL.row-1,W,1); }
  }
  ctx.fillStyle=C.panel; ctx.fillRect(X,0,W,ROLL.ruler); ctx.fillStyle=C.line; ctx.fillRect(X,ROLL.ruler-1,W,1);
  ctx.fillStyle=C.panel; ctx.fillRect(X,H-ROLL.pedal,W,ROLL.pedal);
  // 박 / 마디
  const bm = BPMEAS[S.ts];
  ctx.font='500 10px "Cascadia Mono", Consolas, monospace';
  for (let k=0; k<BEATS.length; k++){
    const t=BEATS[k]; if (t < t0-1) continue; if (t > t1+1) break;
    const x=t*pps, bar=k%bm===0;
    if (k>0){ ctx.fillStyle = bar ? C.gridStrong : C.grid; ctx.fillRect(Math.round(x), ROLL.ruler, 1, H-ROLL.ruler-ROLL.pedal); }
    if (bar && t>=0){ ctx.fillStyle=C.muted; ctx.fillText(String(k/bm+(leadTicks?0:1)), x+4, ROLL.ruler-6); ctx.fillStyle=C.gridStrong; ctx.fillRect(Math.round(x), ROLL.ruler-8, 1, 8); }
  }
  // 첫 박 깃발
  const ox = S.offset*pps;
  ctx.fillStyle=C.accent; ctx.fillRect(Math.round(ox)-0.5, 2, 1.5, H-2-ROLL.pedal);
  ctx.beginPath(); ctx.moveTo(ox,2); ctx.lineTo(ox+11,6.5); ctx.lineTo(ox,11); ctx.closePath(); ctx.fill();
  ctx.font='600 9px "Malgun Gothic", sans-serif'; ctx.fillText('첫 박', ox+14, 10);
  // 페달
  ctx.fillStyle=C.pedal;
  for (const e of S.pedals){ if (e.type!=='sustain' || e.t+e.d < t0 || e.t > t1) continue; ctx.fillRect(e.t*pps, H-ROLL.pedal+3, Math.max(2,e.d*pps), 4); }
  // 음표
  for (const n of S.notes){
    if (n.t+n.d < t0-0.1 || n.t > t1+0.1) continue;
    const x=n.t*pps, w=Math.max(3,n.d*pps), y=yOf(n.p)+0.5, h=ROLL.row-1;
    if (!visible(n)){
      ctx.setLineDash([2,2]); ctx.strokeStyle=C.muted; ctx.lineWidth=1; ctx.globalAlpha=.7; ctx.strokeRect(x+.5,y+.5,w-1,h-1); ctx.setLineDash([]); ctx.globalAlpha=1;
    } else {
      ctx.globalAlpha = 0.5 + 0.5*Math.min(1, n.v/85);
      ctx.fillStyle = handOf(n)==='R' ? C.rh : C.lh;
      if (GRACE.ids.has(n.id)) ctx.fillRect(x, y+h*0.3, w, h*0.4);   // 꾸밈음은 가늘게
      else ctx.fillRect(x,y,w,h);
      ctx.globalAlpha=1;
      if (n.hand){ ctx.fillStyle=C.fg; ctx.fillRect(x+1,y+h/2-1,2,2); }
      if (needsReview(n)){ ctx.strokeStyle=C.warn; ctx.lineWidth=2; ctx.strokeRect(x-1,y-1,w+2,h+2); }
    }
    if (n.id===S.sel){ ctx.strokeStyle=C.fg; ctx.lineWidth=1.5; ctx.strokeRect(x-3,y-3,w+6,h+6); }
  }
  // 양손 기준선 (자동 방식에서는 참고 기준, 경계선 방식에서는 그대로 경계)
  {
    const sy = splitY();
    ctx.setLineDash([6,4]); ctx.strokeStyle=C.fg; ctx.globalAlpha=.55; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(X,sy); ctx.lineTo(X+W,sy); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha=1;
    const label = S.handMode==='auto'
      ? `양손 기준선 ${pitchName(S.split, A.key.flats)} · 손이 닿지 않는 화음은 자동으로 나눔`
      : `▲ 오른손 · ▼ 왼손   경계 ${pitchName(S.split, A.key.flats)}`;
    ctx.font='500 10.5px "Malgun Gothic", sans-serif';
    const lw = ctx.measureText(label).width+14, lx = X+8;
    ctx.fillStyle=C.raise; ctx.strokeStyle=C.line; ctx.lineWidth=1;
    ctx.fillRect(lx, sy-9, lw, 18); ctx.strokeRect(lx+.5, sy-8.5, lw-1, 17);
    ctx.fillStyle=C.fg; ctx.textBaseline='middle'; ctx.fillText(label, lx+7, sy+.5); ctx.textBaseline='alphabetic';
  }
  // 재생 위치
  const px = now()*pps;
  ctx.fillStyle=C.fg; ctx.fillRect(Math.round(px)-1, 0, 2, H);
  ctx.beginPath(); ctx.moveTo(px-5,0); ctx.lineTo(px+5,0); ctx.lineTo(px,7); ctx.closePath(); ctx.fill();
  if (playing && (px < X+20 || px > X+W-60)) sc.scrollLeft = px-80;
}

function drawKeys(){
  const cv=$('#keys'), H=rollH(), W=46, ctx=fit(cv,W,H), C=colors(), on=sounding();
  ctx.fillStyle=C.panel; ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.line; ctx.fillRect(0,ROLL.ruler-1,W,1); ctx.fillRect(W-1,0,1,H);
  for (let p=ROLL.minP; p<=ROLL.maxP; p++){
    const y=yOf(p), blk=BLACK.has(p%12), hnd=on.get(p);
    ctx.fillStyle = hnd ? (hnd==='R'?C.rh:C.lh) : (blk ? C.keyB : C.keyW);
    ctx.fillRect(0, y, blk ? 28 : W-1, ROLL.row);
    if (!blk && (p%12===4 || p%12===11)){ ctx.fillStyle=C.line; ctx.fillRect(0,y,W-1,1); }
    if (p%12===0){ ctx.fillStyle=C.muted; ctx.font='500 8.5px Consolas, monospace'; ctx.textBaseline='middle'; ctx.fillText('C'+(p/12-1), 30, y+ROLL.row/2); ctx.fillStyle=C.line; ctx.fillRect(0,y+ROLL.row-1,W-1,1); }
  }
  ctx.fillStyle=C.muted; ctx.font='500 8.5px "Malgun Gothic", sans-serif'; ctx.textBaseline='middle'; ctx.fillText('페달', 6, H-ROLL.pedal/2); ctx.textBaseline='alphabetic';
}

/* 소리 파일일 때 영상 자리에 건반을 그린다 */
function drawKbd(){
  const cv=$('#kbd'); if (cv.hidden) return;
  const W=cv.parentElement.clientWidth, H=Math.round(W*9/16), ctx=fit(cv,W,H), C=colors(), on=sounding();
  ctx.fillStyle='#14171D'; ctx.fillRect(0,0,W,H);
  const lo=21, hi=108, whites=[]; for (let p=lo;p<=hi;p++) if (!BLACK.has(p%12)) whites.push(p);
  const kTop=H*0.45, kH=H*0.45, ww=W/whites.length, wx={};
  ctx.fillStyle='#7C1F2C'; ctx.fillRect(0,kTop-3,W,3);
  whites.forEach((p,i) => { wx[p]=i*ww; const h=on.get(p); ctx.fillStyle = h ? (h==='R'?C.rh:C.lh) : '#ECE9E2'; ctx.fillRect(wx[p]+.5,kTop,ww-1,kH); });
  for (let p=lo;p<=hi;p++) if (BLACK.has(p%12)){ const h=on.get(p), x=wx[p-1]+ww*0.66; ctx.fillStyle = h ? (h==='R'?C.rh:C.lh) : '#121418'; ctx.fillRect(x,kTop,ww*0.68,kH*0.62); }
  ctx.fillStyle='rgba(255,255,255,.75)'; ctx.font='500 11px Consolas, monospace';
  ctx.fillText(S.name, 10, 18); const tc=fmtT(now()); ctx.fillText(tc, W-10-ctx.measureText(tc).width, H-10);
}

/* ---------- 재생: 원본은 영상 소리, 인식 결과는 합성음 ---------- */
const media = () => $('#media');
const now = () => media().currentTime || 0;
let playing=false, actx=null, master=null, out=null, bus=null, synthOn=false, schedTo=0;
let volume = 1;                                    // 0~2. 원본 소리는 1까지, 인식 결과는 2배까지 키울 수 있다
function audioCtx(){
  if (!actx){
    actx=new (window.AudioContext||window.webkitAudioContext)();
    master=actx.createGain(); master.gain.value=1.4;
    const comp=actx.createDynamicsCompressor();   // 화음이 겹쳐도 소리가 찢어지지 않게
    comp.threshold.value=-14; comp.knee.value=10; comp.ratio.value=4; comp.attack.value=0.003; comp.release.value=0.25;
    out=actx.createGain(); out.gain.value=volume;
    master.connect(comp); comp.connect(out); out.connect(actx.destination);
  }
  return actx;
}
let volTimer=0;
function setVolume(v, save=true){
  volume = clamp(v, 0, 2);
  media().volume = Math.min(1, volume); $('#shiftAudio').volume = Math.min(1, volume);
  if (out) out.gain.setTargetAtTime(volume, actx.currentTime, 0.02);
  $('#vol').value = Math.round(volume*100); $('#volVal').textContent = Math.round(volume*100)+'%';
  if (save && API && API.set_pref){ clearTimeout(volTimer); volTimer=setTimeout(() => API.set_pref('volume', volume), 400); }
}
function ensureAudio(){ audioCtx(); if (actx.state==='suspended') actx.resume(); }

/* 재생 음색: 샘플 묶음에서 가장 가까운 음을 음높이만큼 늘이거나 줄여 쓴다. 세기 층이 둘이면 센 음은 센 샘플로.
 * bright: 세기에 따라 밝기를 바꾸는 필터 (세기 층이 있는 로즈는 층이 음색을 바꾸므로 약하게) */
const range = (a, b, step=1) => Array.from({length:Math.floor((b-a)/step)+1}, (_,i) => a+i*step);
const TONES = {
  grand: {label:'그랜드', bright:true, files: range(21,108).map(m => [m, 's', `vendor/tones/grand/${m}.mp3`])},
  rhodes: {label:'로즈 (EP)', bright:false, hardFrom:72,
    files: [29,35,40,45,50,55,59,62,65,71,76,81,86,91,96].flatMap(m => [[m,'s',`vendor/tones/rhodes/${m}_s.mp3`], [m,'h',`vendor/tones/rhodes/${m}_h.mp3`]])},
  salamander: {label:'그랜드 2 (Salamander)', bright:true,
    files: range(21,108,3).map(m => [m, 's', `vendor/piano/${({0:'C',3:'Ds',6:'Fs',9:'A'})[m%12]}${Math.floor(m/12)-1}.mp3`])},
};
let TONE = 'grand', BANK = {keys:[], s:new Map(), h:new Map()};
const BANKS = {};                                  // 한 번 불러온 음색은 다시 받지 않는다
function loadTone(name){
  if (!TONES[name]) name = 'grand';
  TONE = name; if ($('#tone')) $('#tone').value = name;
  if (BANKS[name]){ BANK = BANKS[name]; return Promise.resolve(); }
  const ctx = audioCtx(), b = {keys:[], s:new Map(), h:new Map()};
  const jobs = TONES[name].files.map(([m, layer, file]) =>
    fetch(file).then(r => r.arrayBuffer()).then(x => ctx.decodeAudioData(x)).then(buf => b[layer].set(m, buf)).catch(() => {}));
  return Promise.all(jobs).then(() => { b.keys = [...b.s.keys()].sort((x,y) => x-y); BANKS[name] = b; if (TONE===name) BANK = b; });
}
function tone(dest, when, dur, p, v){
  const K = BANK.keys; if (!K.length) return synthTone(dest, when, dur, p, v);
  let base = K[0]; for (const k of K) if (Math.abs(k-p) < Math.abs(base-p)) base = k;
  const T = TONES[TONE], hard = T.hardFrom && v >= T.hardFrom && BANK.h.get(base);
  const vel = v/127, src = actx.createBufferSource(), g = actx.createGain(), lp = actx.createBiquadFilter();
  src.buffer = hard || BANK.s.get(base); src.playbackRate.value = Math.pow(2, (p-base)/12);
  lp.type = 'lowpass'; lp.frequency.value = T.bright ? 1800 + 14000*vel*vel : 9000 + 9000*vel;   // 세게 칠수록 밝은 소리
  const amp = 0.25 + 0.75*vel, off = when + Math.max(0.05, dur);            // 약하게 친 음도 들리게
  g.gain.setValueAtTime(amp, when); g.gain.setValueAtTime(amp, off);
  g.gain.setTargetAtTime(0, off, 0.12);                                      // 건반을 떼면 댐퍼가 소리를 멈춘다
  src.connect(lp); lp.connect(g); g.connect(dest);
  src.start(when); src.stop(off + 1.2);
}
function synthTone(dest, when, dur, p, v){
  const f=440*Math.pow(2,(p-69)/12), g=actx.createGain(), lp=actx.createBiquadFilter();
  lp.type='lowpass'; lp.frequency.value=2600;
  const o1=actx.createOscillator(); o1.type='triangle'; o1.frequency.value=f;
  const o2=actx.createOscillator(); o2.type='sine'; o2.frequency.value=f*2;
  const g2=actx.createGain(); g2.gain.value=0.16;
  o1.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp); lp.connect(dest);
  const pk=0.12+0.88*(v/127), off=when+Math.max(0.08,dur);
  g.gain.setValueAtTime(0,when); g.gain.linearRampToValueAtTime(pk,when+0.006);
  g.gain.setTargetAtTime(pk*0.3,when+0.01,0.4); g.gain.setTargetAtTime(0,off,0.06);
  o1.start(when); o2.start(when); o1.stop(off+0.4); o2.stop(off+0.4);
}
function audition(p){ try { ensureAudio(); tone(master, actx.currentTime+0.01, 0.35, p, 80); } catch(e){} }
function startSynth(){ ensureAudio(); bus=actx.createGain(); bus.connect(master); schedTo=now(); synthOn=true; }
function stopSynth(){ synthOn=false; if (bus){ const b=bus; b.gain.setTargetAtTime(0,actx.currentTime,0.02); setTimeout(() => b.disconnect(),300); bus=null; } }
/* 박 소리: 재생 중 박마다 딸깍 소리를 내서 박 추적이 맞는지 귀로 확인한다 (마디 첫 박은 높은 소리) */
let clickOn=false, clickBus=null, clickTo=0;
function click(when, down){
  const o=actx.createOscillator(), g=actx.createGain();
  o.type='square'; o.frequency.value = down ? 1760 : 1175;
  g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(down ? 0.3 : 0.18, when+0.001);
  g.gain.exponentialRampToValueAtTime(0.001, when+0.04);
  o.connect(g); g.connect(clickBus); o.start(when); o.stop(when+0.05);
}
function startClicks(){ ensureAudio(); clickBus=actx.createGain(); clickBus.connect(master); clickTo=now(); }
function stopClicks(){ if (clickBus){ const b=clickBus; b.gain.setTargetAtTime(0,actx.currentTime,0.01); setTimeout(() => b.disconnect(),200); clickBus=null; } }
function advanceClicks(){
  if (!clickBus) return;
  const t=now(), hz=t+0.25, bm=BPMEAS[S.ts];
  for (let k=0; k<BEATS.length; k++){ const b=BEATS[k]; if (b < clickTo || b<0) continue; if (b >= hz) break; click(actx.currentTime+Math.max(0,b-t)/rate, k%bm===0); }
  clickTo = hz;
}
function setClick(on){
  clickOn=on; $('#clickBtn').setAttribute('aria-pressed', on);
  if (playing){ on ? startClicks() : stopClicks(); }
}
function play(){ const m=media(); m.muted = S.source==='res'; const pr=m.play(); if (pr) pr.catch(()=>{}); playing=true; syncShift(true); if (S.source==='res') startSynth(); if (clickOn) startClicks(); setPlayIcon(); }
function pause(){ media().pause(); playing=false; syncShift(); stopSynth(); stopClicks(); setPlayIcon(); dirty=true; }
function togglePlay(){ playing ? pause() : play(); }
function seek(t){ media().currentTime = clamp(t, 0, totalSec()); syncShift(true); if (synthOn){ stopSynth(); startSynth(); } if (clickBus){ stopClicks(); startClicks(); } dirty=true; }
function advanceSynth(){
  if (!synthOn) return;
  const t=now(), hz=t+0.25;
  for (const n of A.result){ if (n.t < schedTo) continue; if (n.t >= hz) break; if (hearHand==='both' || n.h===hearHand) tone(bus, actx.currentTime+Math.max(0,n.t-t)/rate, n.d/rate, n.p, n.v); }
  schedTo = hz;
}
function setSource(s){
  const was=S.source; S.source=s; $('#srcRaw').setAttribute('aria-pressed', s==='raw'); $('#srcRes').setAttribute('aria-pressed', s==='res');
  if (s==='raw') setHearHand('both');   // 원본 소리는 손을 나눌 수 없다
  if (playing && s!==was){ media().muted = s==='res'; s==='res' ? startSynth() : stopSynth(); }
  syncShift(true);
}
/* 재생 속도: 영상(원본 소리, 음높이는 그대로)을 느리게 하고, 인식 결과·박 소리는 영상 시간 간격을 속도로 나눠 예약한다 */
let rate=1;
function setRate(r){
  rate=r; const m=media(); m.defaultPlaybackRate=r; m.playbackRate=r; m.preservesPitch=true;   // default도 바꿔 두면 영상을 바꿔도 유지된다
  const a=$('#shiftAudio'); a.defaultPlaybackRate=r; a.playbackRate=r; a.preservesPitch=true; syncShift(true);
  $('#rate').value=String(r);
  if (synthOn){ stopSynth(); startSynth(); } if (clickBus){ stopClicks(); startClicks(); }   // 이미 예약한 소리를 새 속도로 다시
}
/* 조옮김한 원본 소리: 영상 소리를 끄고, 옮긴 소리 파일(#shiftAudio)을 영상 시간에 맞춰 함께 재생한다 */
let shiftReady=false, shiftJob=0;
function syncShift(force=false){
  const m=media(), a=$('#shiftAudio'), on = shiftReady && !!S.shift && S.source==='raw';
  m.muted = S.source==='res' || (shiftReady && !!S.shift);
  if (!on || !playing || m.paused){ if (!a.paused) a.pause(); if (on && force) a.currentTime = m.currentTime; return; }
  if (force || Math.abs(a.currentTime - m.currentTime) > 0.12) a.currentTime = m.currentTime;   // 조금씩 어긋나면 맞춘다
  if (a.paused){ const pr=a.play(); if (pr) pr.catch(()=>{}); }
}
async function updateShiftAudio(){
  const a=$('#shiftAudio'), want=S.shift|0, tag=`${S.path}|${want}`, job=++shiftJob;
  if (a.dataset.tag===tag && (shiftReady || !want)){ syncShift(true); return; }
  shiftReady=false; a.pause(); a.removeAttribute('src'); a.load(); a.dataset.tag=tag; syncShift();
  if (!want || !S.path) return;
  toast('원본 소리도 바꾼 조로 옮기는 중입니다… (곡 길이에 따라 몇 초~수십 초)');
  let r=null; try { r = await API.pitch_shift(S.path, want); } catch(e){}
  if (job!==shiftJob) return;   // 그사이 조를 다시 바꿨다
  if (!r || !r.media){ a.dataset.tag=''; toast('원본 소리의 음높이를 바꾸지 못했습니다. 원본 소리는 원래 높이로 들립니다.'); return; }
  a.src=r.media; a.defaultPlaybackRate=rate; a.playbackRate=rate; a.preservesPitch=true; a.volume=Math.min(1, volume);
  shiftReady=true; syncShift(true); toast('이제 원본 소리도 바꾼 조로 들립니다.');
}
function transposeTo(shift){
  const d = shift - S.shift; if (!d) return;
  pushHist();
  const key = keyOfPc(A.orig.pc + shift), N = chordSpell(key);
  S.notes.forEach(n => n.p += d); S.split += d;
  S.chordFix = (S.chordFix || []).map(f => ({...f, name: transposeChord(f.name, d, N)}));
  S.shift = shift; fitRoll(); update(); updateShiftAudio();
  toast(`${majorName(key)}로 옮겼습니다 (${shift>0?'+':''}${shift}반음). Ctrl+Z로 되돌릴 수 있습니다.`);
}
// 사용자가 적은 코드 이름을 d반음 옮긴다 (근음·베이스 철자는 바뀐 조에 맞추고, 나머지는 적은 그대로)
function transposeChord(name, d, N){
  const c = name ? parseChord(name) : null; if (!c) return name;
  const m = String(name).trim().match(/^([A-Ga-g])([b♭#♯]?)([^/]*?)\s*(?:\/\s*([A-Ga-g])([b♭#♯]?))?$/);
  const root = (c.root + d + 120) % 12;
  return N[root] + m[3].trim() + (c.bass!==null ? '/' + bassSpell(root, (c.bass + d + 120) % 12, N) : '');
}

/* 인식 결과를 한 손만 들어 보기 ('both' | 'R' | 'L'). 한 손을 고르면 인식 결과 재생으로 바꾼다 */
let hearHand='both';
function setHearHand(h){
  hearHand=h; ['both','R','L'].forEach(x => $('#hear'+x).setAttribute('aria-pressed', x===h));
  if (h!=='both' && S.source!=='res') setSource('res');
  else if (synthOn){ stopSynth(); startSynth(); }   // 이미 예약해 둔 음을 지우고 바로 반영
}
function setPlayIcon(){ $('#playIcon').innerHTML = playing ? '<path d="M3.5 2.5h3.2v11H3.5zM9.3 2.5h3.2v11H9.3z"/>' : '<path d="M4 2.5v11l9.5-5.5z"/>';
  $('#play').setAttribute('aria-label', playing ? '일시정지' : '재생'); }

/* ---------- 되돌리기, 자동 저장 ---------- */
const hist = [];
function pushHist(){ hist.push(JSON.stringify({notes:S.notes, split:S.split, barAnchor:S.barAnchor, offset:S.offset, chordFix:S.chordFix, shift:S.shift})); if (hist.length>100) hist.shift(); $('#undo').disabled=false; }
function undo(){ const s=hist.pop(); if (!s) return; const o=JSON.parse(s);
  S.notes=o.notes; S.split=o.split; S.offset=o.offset; S.barAnchor=o.barAnchor??null; S.chordFix=o.chordFix || []; S.shift=o.shift || 0; if (!byId(S.sel)) S.sel=null;
  $('#undo').disabled=!hist.length; fitRoll(); update(); updateShiftAudio(); toast('되돌렸습니다'); }
let saveTimer=0;
function saveNow(){
  clearTimeout(saveTimer);
  if (!S.path || !API || !S.result) return;
  const settings = {}; SETTINGS.forEach(k => settings[k]=S[k]);
  API.save_edits(S.path, {notes:S.notes, settings, nid}).catch(()=>{});
}
function saveSoon(){ clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 800); }
// 편집 화면에서 작업 목록(시작 화면)으로. 고친 내용은 바로 저장해 두고 간다
function goHome(){ if (playing) pause(); saveNow(); show('start'); loadRecent(); }

/* ---------- 코드 고치기: 악보의 코드 이름(또는 코드 줄의 빈 박)을 누르면 후보를 고르거나 직접 적는다 ---------- */
// 고친 코드는 박의 시각(초)으로 저장해 템포·첫 박을 바꿔도 같은 자리에 남는다
let CP = null;   // 고치고 있는 박 번호
const fixAt = k => (S.chordFix || []).find(f => Math.round(beatPos(f.t)) === k);
function openChordPop(k, cx, cy){
  CP = k;
  const bm = BPMEAS[S.ts], cur = A.chords.find(c => c.tick === k*TPB), curName = cur ? chordName(cur, A.key) : '';
  $('#cpTitle').textContent = `${Math.floor(k/bm)+(leadTicks?0:1)}마디 ${k%bm+1}박 코드`;
  const cands = chordChoices(k);
  $('#cpCands').innerHTML = cands.length
    ? cands.map(n => `<button type="button" class="btn${n===curName ? ' on' : ''}" data-n="${xmlEsc(n)}">${xmlEsc(n)}</button>`).join('')
    : '<span class="hint">이 박에는 함께 누른 음이 없어 후보가 없습니다. 아래에 직접 적어 주세요.</span>';
  $('#cpInput').value = curName; $('#cpErr').hidden = true;
  $('#cpNone').hidden = !cur; $('#cpAuto').hidden = !fixAt(k);
  const pop = $('#chordPop'); pop.hidden = false;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp(cx - w/2, 8, innerWidth - w - 8) + 'px';
  pop.style.top = (cy + 16 + h > innerHeight - 8 ? Math.max(8, cy - h - 16) : cy + 16) + 'px';
  $('#cpInput').focus(); $('#cpInput').select();
}
function closeChordPop(){ $('#chordPop').hidden = true; CP = null; }
function setChordFix(k, name){   // name: 코드 이름, '' = 코드 없음, null = 자동 판정으로 되돌리기
  pushHist();
  S.chordFix = (S.chordFix || []).filter(f => Math.round(beatPos(f.t)) !== k);
  if (name !== null) S.chordFix.push({t:+timeAt(k).toFixed(3), name});
  closeChordPop(); update();
}
function bindChordPop(){
  $('#cpCands').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (b && CP!==null) setChordFix(CP, b.dataset.n); });
  $('#cpForm').addEventListener('submit', e => {
    e.preventDefault(); if (CP===null) return;
    const v = $('#cpInput').value.trim();
    if (!v){ setChordFix(CP, ''); return; }
    const c = parseChord(v);
    if (!c){ $('#cpErr').hidden = false; return; }
    setChordFix(CP, c.label);
  });
  $('#cpNone').addEventListener('click', () => CP!==null && setChordFix(CP, ''));
  $('#cpAuto').addEventListener('click', () => CP!==null && setChordFix(CP, null));
  $('#cpClose').addEventListener('click', closeChordPop);
  $('#chordPop').addEventListener('keydown', e => { if (e.key==='Escape'){ e.stopPropagation(); closeChordPop(); } });
  document.addEventListener('pointerdown', e => { if (CP!==null && !e.target.closest('#chordPop')) closeChordPop(); });
  window.addEventListener('scroll', e => { if (CP!==null && !(e.target.closest && e.target.closest('#chordPop'))) closeChordPop(); }, true);
}

/* ---------- 선택, 검토 ---------- */
function select(id, o={}){
  S.sel=id; const n=byId(id);
  if (n){ if (o.scroll){ const sc=$('#rollScroll'); sc.scrollLeft = n.t*S.zoom - sc.clientWidth/3; }
    if (o.seek && !playing) seek(Math.max(0,n.t-0.6)); if (o.sound) audition(n.p); }
  renderInspector(); scheduleScore(); dirty=true;
}
const reviewList = () => S.notes.filter(n => visible(n) && needsReview(n)).sort((a,b) => a.t-b.t);
function goReview(dir){
  const L=reviewList(); if (!L.length) return;
  const cur=byId(S.sel); let i=-1;
  if (cur){ if (dir>0) i=L.findIndex(n => n.t>cur.t+1e-6); else for (let k=L.length-1;k>=0;k--) if (L[k].t<cur.t-1e-6){ i=k; break; } }
  if (i<0) i = dir>0 ? 0 : L.length-1;
  select(L[i].id, {scroll:true, seek:true, sound:true});
}
function act(a){
  const n=byId(S.sel); if (!n) return;
  if (a==='up' || a==='down' || a==='oup' || a==='odown'){ pushHist(); const d={up:1,down:-1,oup:12,odown:-12}[a]; n.p=clamp(n.p+d,21,108); audition(n.p); }
  else if (a==='hand'){ pushHist(); const nh = handOf(n)==='R' ? 'L' : 'R'; n.hand = nh===autoHand(n) ? null : nh; }
  else if (a==='nograce'){ pushHist(); n.noGrace = true; toast('보통 음표로 바꿨습니다.'); }
  else if (a==='ok'){ pushHist(); n.ok=true; update(); const nx=reviewList().find(x => x.t>n.t); if (nx) select(nx.id,{scroll:true,seek:true,sound:true}); toast(nx ? '확인했습니다. 다음 음으로 넘어갑니다.' : '확인이 필요한 음을 모두 봤습니다.'); return; }
  else if (a==='del'){ pushHist(); S.notes=S.notes.filter(x => x!==n); S.sel=null; toast('음을 지웠습니다. Ctrl+Z로 되돌릴 수 있습니다.'); }
  else if (a==='listen'){ seek(Math.max(0,n.t-1.5)); if (!playing) play(); return; }
  update();
}

function renderInspector(){
  const el=$('#inspector'), n=byId(S.sel);
  if (!n){ el.innerHTML='<p class="insp-empty">음표를 클릭하면 여기서 음높이, 손, 삭제를 고칠 수 있습니다. 주황 테두리는 AI가 확신하지 못한 음입니다.</p>'; return; }
  const flats=A.key.flats, h=handOf(n), b=beatPos(n.t), bm=BPMEAS[S.ts];
  const where = b<-0.25 ? '첫 박 전' : `${Math.floor(Math.max(0,b)/bm)+(leadTicks?0:1)}마디 ${Math.floor(Math.max(0,b)%bm)+1}박`;
  const conf=Math.round(n.c*100), rev=needsReview(n);
  el.innerHTML = `
    <div class="insp-id">
      <span class="insp-pitch">${pitchName(n.p,flats)}</span>
      <span class="chip ${h==='R'?'chip-r':'chip-l'}">${h==='R'?'오른손':'왼손'} · ${n.hand?'직접 지정':'자동'}</span>
      ${rev ? `<span class="chip chip-warn">확신도 ${conf}%</span>` : `<span class="chip">확신도 ${conf}%${n.ok?' · 확인함':''}</span>`}
      ${!visible(n) ? '<span class="chip">숨김 · 약한 음</span>' : ''}
      ${GRACE.ids.has(n.id) ? '<span class="chip">꾸밈음</span>' : ''}
    </div>
    <dl class="insp-stats">
      <div><dt>위치</dt><dd>${where}</dd></div><div><dt>시작</dt><dd>${fmtT(n.t)}</dd></div>
      <div><dt>길이</dt><dd>${n.d.toFixed(2)}초</dd></div><div><dt>세기</dt><dd>${n.v}</dd></div>
    </dl>
    <div class="insp-actions">
      <button class="btn icon" data-a="up" title="반음 위 (↑)" aria-label="반음 위">▲</button>
      <button class="btn icon" data-a="down" title="반음 아래 (↓)" aria-label="반음 아래">▼</button>
      <button class="btn" data-a="oup" title="한 옥타브 위 (Shift+↑)">+8va</button>
      <button class="btn" data-a="odown" title="한 옥타브 아래 (Shift+↓)">−8va</button>
      <button class="btn" data-a="hand">손 바꾸기<kbd>H</kbd></button>
      ${rev ? '<button class="btn good" data-a="ok">맞음<kbd>Enter</kbd></button>' : ''}
      ${GRACE.ids.has(n.id) ? '<button class="btn" data-a="nograce">꾸밈음 아님</button>' : ''}
      <button class="btn" data-a="listen">이 부분 듣기</button>
      <button class="btn danger" data-a="del">삭제<kbd>Del</kbd></button>
    </div>`;
}

/* ---------- 설정 UI ---------- */
function syncControls(){
  $('#bpm').value=S.bpm; $('#bpmNum').value=S.bpm; $('#ts').value=S.ts; $('#grid').value=String(S.grid);
  $('#trip').checked=S.triplet; $('#trip').disabled=S.grid===12; $('#noteLen').value=S.noteLen; $('#fill').value=S.fill;
  $('#jazzReading').checked=S.jazzReading; $('#readable').checked=S.readable; $('#graces').checked=S.graces; $('#arpeggio').checked=S.arpeggio; $('#voices').checked=S.voices; $('#chords').checked=S.chords; $('#handMode').value=S.handMode; $('#minVel').value=S.minVel; $('#follow').checked=S.follow;
  $('#minConf').value=Math.round(S.minConf*100); $('#bpmAuto').textContent=`자동 추정값 ${S.autoBpm}로`;
}
function renderInfo(){
  $('#jazzReading').disabled=!S.readable || !keyLen() || S.ts!=='4/4' || gridTicks()!==T16;
  $('#offsetVal').textContent = S.offset.toFixed(2)+'초';
  $('#engrave').checked=S.engrave;
  $('#barInfo').textContent=(S.barAnchor==null?'자동':'직접 지정')+' · '+(leadTicks?(BPMEAS[S.ts]-leadTicks/TPB)+'박 못갖춘마디':'정박 시작');
  const sel=$('#key');
  sel.innerHTML=[`<option value="auto">자동 (${A.auto.name})</option>`].concat(KEYS.map(k => `<option value="${k.id}">${keyLabel(k)}</option>`)).join('');
  sel.value=S.key;
  const to=$('#toKey');
  to.innerHTML=KEYS.map(k => { const d=nearShift(k.pc - A.orig.pc);
    return `<option value="${k.id}">${keyLabel(k)}${d ? ` (${d>0?'+':''}${d}반음)` : ' (원래 조)'}</option>`; }).join('');
  to.value=A.key.id;
  $('#minVelInfo').textContent = `세기 ${S.minVel} 미만 ${S.notes.filter(n => !visible(n)).length}개 숨김`;
  $('#minConfInfo').textContent = `${Math.round(S.minConf*100)}% 미만`;
  if (S.handMode==='auto') $('#handHint').textContent =
    '한 손이 닿는 폭(한 옥타브 남짓, 다섯 음)과 손의 움직임을 따져 나눕니다. 오른손 음역이 낮은 곡이면 피아노롤의 점선(기준선)을 내리세요. 틀린 음은 선택하고 H를 누르세요.';
  else {
    const bad = window.ScoreHands ? ScoreHands.unplayable(slots(S.notes.filter(n => visible(n) && !GRACE.ids.has(n.id))), n => handOf(byId(n.id))) : 0;
    $('#handHint').textContent = '점선을 끌어 경계를 옮기세요. 위는 오른손, 아래는 왼손입니다.'
      + (bad ? ` 지금 한 손이 닿지 않는 화음이 ${bad}곳 있습니다. '자동'을 고르면 손이 닿게 나눕니다.` : '');
  }
  const L=reviewList(), pill=$('#reviewCount');
  pill.className = 'pill ' + (L.length ? 'warn' : 'ok'); pill.textContent = L.length ? `확인 필요 ${L.length}개` : '모두 확인함';
  $('#prevRev').disabled = $('#nextRev').disabled = !L.length;
  const keyName = S.key==='auto' ? (A.key.flats?FL:SH)[(A.auto.pc+S.shift+12)%12] + (A.auto.minor?'단조':'장조') : majorName(A.key);
  $('#scoreMeta').textContent = `${A.measures.length}마디 · ${keyName} · ${S.ts} · ♩≈${avgTempo()}${S.follow?' (템포 따라감)':''}`;
}
function update(){ compute(); renderInfo(); renderInspector(); scheduleScore(); saveSoon(); dirty=true; }
function setBpm(v){ S.bpm=clamp(Math.round(v)||S.autoBpm,40,200); syncControls(); update(); }

function bindControls(){
  $('#bpm').addEventListener('input', e => setBpm(+e.target.value));
  $('#bpmNum').addEventListener('change', e => setBpm(+e.target.value));
  $('#bpmAuto').addEventListener('click', () => { setBpm(S.autoBpm); $('#tapInfo').textContent="음악에 맞춰 '탭'을 4번 이상 누르면 템포를 잽니다"; });
  let taps=[];
  $('#tap').addEventListener('click', () => {
    const t=performance.now()/1000; if (taps.length && t-taps[taps.length-1]>2) taps=[];
    taps.push(t); if (taps.length>8) taps.shift();
    if (taps.length>=4){ const iv=(taps[taps.length-1]-taps[0])/(taps.length-1); setBpm(60/iv); $('#tapInfo').textContent=`탭 ${taps.length}번 → ${S.bpm} BPM`; }
    else $('#tapInfo').textContent=`탭 ${taps.length}번… 박자에 맞춰 계속 누르세요`;
  });
  $('#follow').addEventListener('change', e => { S.follow=e.target.checked; update(); });
  $('#engrave').addEventListener('change',e=>{S.engrave=e.target.checked;update();});
  $('#markBar').addEventListener('click',()=>{
    const n=byId(S.sel); if(!n){toast('먼저 첫 박으로 쓸 음을 클릭하세요.');return;}
    pushHist(); S.barAnchor=n.t; update();
  });
  $('#autoBar').addEventListener('click',()=>{pushHist();S.barAnchor=null;update();});
  $('#ts').addEventListener('change', e => { S.ts=e.target.value; update(); });
  $('#key').addEventListener('change', e => { S.key=e.target.value; update(); });
  $('#toKey').addEventListener('change', e => { const k=KEYS.find(x => x.id===e.target.value); if (k) transposeTo(nearShift(k.pc - A.orig.pc)); });
  $('#grid').addEventListener('change', e => { S.grid=+e.target.value; syncControls(); update(); });
  $('#trip').addEventListener('change', e => { S.triplet=e.target.checked; update(); });
  $('#noteLen').addEventListener('change', e => { S.noteLen=e.target.value; update(); });
  $('#fill').addEventListener('change', e => { S.fill=+e.target.value; update(); });
  $('#graces').addEventListener('change', e => { S.graces=e.target.checked; update(); });
  $('#arpeggio').addEventListener('change', e => { S.arpeggio=e.target.checked; update(); });
  $('#chords').addEventListener('change', e => { S.chords=e.target.checked; update(); });
  $('#jazzReading').addEventListener('change',e=>{S.jazzReading=e.target.checked;update();});
  $('#readable').addEventListener('change', e => { S.readable=e.target.checked; update(); });
  $('#voices').addEventListener('change', e => { S.voices=e.target.checked; update(); });
  $('#handMode').addEventListener('change', e => { S.handMode=e.target.value; syncControls(); update(); });
  $('#minVel').addEventListener('input', e => { S.minVel=+e.target.value; update(); });
  $('#minConf').addEventListener('input', e => { S.minConf=+e.target.value/100; update(); });
  $('#prevRev').addEventListener('click', () => goReview(-1));
  $('#nextRev').addEventListener('click', () => goReview(1));
  $('#inspector').addEventListener('click', e => { const b=e.target.closest('button[data-a]'); if (b) act(b.dataset.a); });
  $('#undo').addEventListener('click', undo);
  $('#zoomIn').addEventListener('click', () => { S.zoom=clamp(S.zoom*1.25,20,300); saveSoon(); dirty=true; });
  $('#zoomOut').addEventListener('click', () => { S.zoom=clamp(S.zoom/1.25,20,300); saveSoon(); dirty=true; });
  $('#play').addEventListener('click', togglePlay);
  $('#seek').addEventListener('input', e => seek(+e.target.value/1000*totalSec()));
  $('#vol').addEventListener('input', e => setVolume(+e.target.value/100));
  $('#srcRaw').addEventListener('click', () => setSource('raw'));
  $('#srcRes').addEventListener('click', () => setSource('res'));
  ['both','R','L'].forEach(h => $('#hear'+h).addEventListener('click', () => setHearHand(h)));
  $('#rate').addEventListener('change', e => setRate(+e.target.value));
  $('#clickBtn').addEventListener('click', () => setClick(!clickOn));
  $('#otherBtn').addEventListener('click', chooseAndOpen);
  $('#homeBtn').addEventListener('click', goHome);
  $('#rerunBtn').addEventListener('click', rerun);
  $('#sepStart').addEventListener('change', e => setSeparate(e.target.checked));
  $('#sepYt').addEventListener('change', e => setSeparate(e.target.checked));
  $('#resetBtn').addEventListener('click', resetEdits);
  $('#exportXml').addEventListener('click', async () => {
    const path = await API.save_musicxml(musicXml(), baseName()+'.musicxml');
    if (path) toast('MusicXML로 저장했습니다: '+path);
  });
  $('#exportPdf').addEventListener('click', async () => {
    toast('PDF를 만드는 중입니다…');
    let pages;try{ pages=S.engrave && window.SMEngraver?.ready()?await window.SMEngraver.pdf(musicXml()):printPages();
    }catch(e){console.error(e);toast('Verovio PDF 실패 · 기본 조판을 사용합니다.');pages=printPages();}
    const path = await API.save_pdf(pages, baseName(), baseName()+'.pdf');
    if (path){ toast('PDF로 저장했습니다: '+path); API.reveal(path); }
  });
  const m = media();
  m.addEventListener('pause', () => { if (playing){ playing=false; stopSynth(); setPlayIcon(); } syncShift(); dirty=true; });
  m.addEventListener('seeked', () => { if (synthOn){ schedTo=now(); } syncShift(true); dirty=true; });
  m.addEventListener('playing', () => syncShift(true));   // 버퍼링 뒤 다시 시작할 때
  m.addEventListener('error', async () => {
    if (!S.isVideo || m.dataset.proxy) return;
    m.dataset.proxy='1'; toast('이 영상 형식은 바로 재생되지 않아 재생용으로 변환하고 있습니다…');
    const r = await API.make_proxy(S.path);
    if (r && r.media){ m.src=r.media; toast('변환을 마쳤습니다.'); } else toast('영상을 재생할 수 없습니다. 악보 작업은 그대로 할 수 있습니다.');
  });
}

let toastTimer=0;
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.hidden=false; clearTimeout(toastTimer); toastTimer=setTimeout(() => t.hidden=true, 3200); }

/* ---------- 피아노롤 조작 ---------- */
function bindRoll(){
  const roll=$('#roll'), sc=$('#rollScroll'); let drag=null;
  const local = e => { const r=roll.getBoundingClientRect(); return {x:e.clientX-r.left+sc.scrollLeft, y:e.clientY-r.top}; };
  const hitNote = (x,y) => { for (let i=S.notes.length-1;i>=0;i--){ const n=S.notes[i], nx=n.t*S.zoom, w=Math.max(3,n.d*S.zoom), ny=yOf(n.p);
    if (x>=nx-2 && x<=nx+w+2 && y>=ny-1 && y<=ny+ROLL.row+1) return n; } return null; };
  roll.addEventListener('pointerdown', e => {
    const {x,y}=local(e);
    if (y < ROLL.ruler){ drag = Math.abs(x-S.offset*S.zoom)<9 ? {type:'offset'} : {type:'seek'}; if (drag.type==='seek') seek(x/S.zoom); roll.setPointerCapture(e.pointerId); return; }
    const n=hitNote(x,y);
    if (n){ select(n.id,{sound:true}); drag={type:'note', n, x0:x, y0:y, t0:n.t, p0:n.p}; roll.setPointerCapture(e.pointerId); roll.style.cursor='grabbing'; return; }
    if (Math.abs(y-splitY())<6){ drag={type:'split'}; roll.setPointerCapture(e.pointerId); return; }
    select(null);
  });
  roll.addEventListener('pointermove', e => {
    const {x,y}=local(e);
    if (!drag){ roll.style.cursor = y<ROLL.ruler ? (Math.abs(x-S.offset*S.zoom)<9 ? 'ew-resize' : 'pointer') : hitNote(x,y) ? 'grab' : Math.abs(y-splitY())<6 ? 'ns-resize' : 'default'; return; }
    if (drag.type==='seek'){ seek(Math.max(0,x/S.zoom)); return; }
    if (!drag.pushed){ if (drag.type==='note' && Math.hypot(x-drag.x0,y-drag.y0)<3) return; pushHist(); drag.pushed=true; }
    if (drag.type==='offset') S.offset=+clamp(x/S.zoom,0,totalSec()).toFixed(3);
    else if (drag.type==='split') S.split=clamp(ROLL.maxP-Math.round((y-ROLL.ruler)/ROLL.row)+1, ROLL.minP+1, ROLL.maxP);
    else { const n=drag.n, np=clamp(drag.p0-Math.round((y-drag.y0)/ROLL.row),ROLL.minP,ROLL.maxP);
      if (np!==n.p) audition(np); n.p=np; n.t=+Math.max(0,drag.t0+(x-drag.x0)/S.zoom).toFixed(3); }
    update();
  });
  const endDrag = () => { drag=null; roll.style.cursor='default'; };
  roll.addEventListener('pointerup', endDrag); roll.addEventListener('pointercancel', endDrag);
  roll.addEventListener('dblclick', e => {
    const {x,y}=local(e); if (y<ROLL.ruler || y>rollH()-ROLL.pedal || hitNote(x,y)) return;
    const bp = beatPos(x/S.zoom), step = gridTicks()/TPB, q = Math.round(bp/step)*step;
    const t = Math.max(0, timeAt(q)), d = Math.max(0.1, timeAt(q+1)-timeAt(q))*0.95;
    pushHist();
    const n={id:nid++, p:clamp(pOfY(y),ROLL.minP,ROLL.maxP), t:+t.toFixed(3), d:+d.toFixed(3), v:64, c:1, hand:null, ok:true};
    S.notes.push(n); S.notes.sort((a,b) => a.t-b.t); update(); select(n.id,{sound:true});
  });
  sc.addEventListener('scroll', () => dirty=true);

  $('#score').addEventListener('click', e => {
    if($('#score').classList.contains('vrscore')){
      const item=e.target.closest('[id^="smn"],[data-chordtick],.measure');
      if(!item)return;
      if(item.id.startsWith('smn')) select(+item.id.match(/^smn(\d+)/)[1],{scroll:true,seek:true,sound:true});
      else if(item.dataset.chordtick!=null) openChordPop(+item.dataset.chordtick/TPB,e.clientX,e.clientY);
      else if(item.dataset.index!=null){
        const i=+item.dataset.index;
        if(S.chords && e.shiftKey){
          const r=item.getBoundingClientRect(),bm=BPMEAS[S.ts];
          openChordPop(i*bm+clamp(Math.floor((e.clientX-r.left)*bm/r.width),0,bm-1),e.clientX,e.clientY);
        }else seek(Math.max(0,timeAt(i*BPMEAS[S.ts])));
      }
      return;
    }
    const r=$('#score').getBoundingClientRect(), x=(e.clientX-r.left)/scoreScale(), y=(e.clientY-r.top)/scoreScale();
    if (S.chords){   // 코드 이름이나 코드 줄의 빈 박을 누르면 코드 고치기
      const ch=chordHits.find(b => x>=b.x-3 && x<=b.x+b.w+3 && y>=b.y-3 && y<=b.y+b.h+3);
      if (ch){ openChordPop(ch.tick/TPB, e.clientX, e.clientY); return; }
      const row=chordRows.find(R => y>=R.y0 && y<=R.y1), ms=row && row.ms.find(M => x>=M.x0 && x<=M.x1);
      if (ms){ let b=0; ms.xs.forEach((bx,j) => { if (Math.abs(bx-x) < Math.abs(ms.xs[b]-x)) b=j; }); openChordPop(ms.i*BPMEAS[S.ts]+b, e.clientX, e.clientY); return; }
    }
    const hb=hitboxes.find(b => x>=b.x-3 && x<=b.x+b.w+3 && y>=b.y-3 && y<=b.y+b.h+3);
    if (hb){ const ids=[...hb.c.byP.values()]; const pick=ids.find(id => needsReview(byId(id))) || ids[0]; select(pick,{scroll:true,seek:true,sound:true}); return; }
    const L=layout.find(L => x>=L.x && x<=L.x+L.w && y>=L.y && y<=L.y+L.h);
    if (L) seek(timeAt(L.i*BPMEAS[S.ts]));
  });

  document.addEventListener('keydown', e => {
    if ($('#editor').hidden) return;
    if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){ e.preventDefault(); undo(); return; }
    if (e.target.closest('input,select,textarea,button')) return;
    if (e.key===' '){ e.preventDefault(); togglePlay(); return; }
    if (e.key.toLowerCase()==='m' && !e.ctrlKey && !e.altKey){ setClick(!clickOn); return; }
    if (!byId(S.sel)) return;
    if (e.key==='Delete' || e.key==='Backspace'){ e.preventDefault(); act('del'); }
    else if (e.key==='ArrowUp'){ e.preventDefault(); act(e.shiftKey?'oup':'up'); }
    else if (e.key==='ArrowDown'){ e.preventDefault(); act(e.shiftKey?'odown':'down'); }
    else if (e.key.toLowerCase()==='h') act('hand');
    else if (e.key==='Enter' && needsReview(byId(S.sel))) act('ok');
    else if (e.key==='Escape') select(null);
  });
}

/* ---------- 유튜브·인스타그램: 링크 → 구간 고르기 → 받기 → 바로 인식 ---------- */
// 미리보기는 유튜브 플레이어(player)로 하고, 퍼가기가 막혀 있거나 유튜브가 아니면 받아 둔 저화질 영상(video)으로 한다
const YTS = {info:null, player:null, video:null, ready:false, fallback:false, start:0, end:0, previewing:false, timer:0, waitTimer:0, busy:false};
const parseTime = s => { s=String(s).trim(); if (!s) return NaN; const p=s.split(':').map(Number); return p.some(isNaN) ? NaN : p.reduce((a,b) => a*60+b, 0); };
const fmtHMS = t => { t=Math.max(0,Math.round(t)); const h=Math.floor(t/3600), m=Math.floor(t%3600/60), s=t%60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`; };

function loadYTApi(){
  return new Promise(res => {
    if (window.YT && window.YT.Player) return res(true);
    const t = setTimeout(() => res(false), 10000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); res(true); };
    if (!document.getElementById('ytApi')){
      const s=document.createElement('script'); s.id='ytApi'; s.src='https://www.youtube.com/iframe_api';
      s.onerror = () => { clearTimeout(t); res(false); }; document.head.appendChild(s);
    }
  });
}
const isYT = () => YTS.info.youtube !== false;
const pvMsg = f => (isYT() ? '이 영상은 유튜브 밖에서 재생이 막혀 있어, 구간을 고를 수 있게 미리보기용 저화질 영상을 받고 있습니다… '
  : `구간을 고를 수 있게 ${YTS.info.site || ''} 영상을 받고 있습니다… `) + Math.round(f*100) + '%';
function ytNoPlay(msg){ $('#ytNoPlay').textContent=msg; $('#ytNoPlay').hidden=!msg; }
function ytDestroyPlayer(){ if (YTS.player){ try { YTS.player.destroy(); } catch(e){} YTS.player=null; } }
function ytStopPlayer(){
  clearInterval(YTS.timer); clearTimeout(YTS.waitTimer); ytDestroyPlayer();
  if (YTS.video){ YTS.video.pause(); YTS.video.removeAttribute('src'); YTS.video.load(); YTS.video=null; }
  if (YTS.fallback) API.yt_preview_cancel();
  YTS.fallback=false; $('#ytPlayerBox').innerHTML='';
}
const ytNow = () => {
  if (YTS.video) return YTS.video.currentTime;
  try { return YTS.ready ? YTS.player.getCurrentTime() : NaN; } catch(e){ return NaN; }
};
function pvSeek(t){ if (YTS.video) YTS.video.currentTime=t; else if (YTS.ready) try { YTS.player.seekTo(t, true); } catch(e){} }
function pvPlay(){ if (YTS.video){ const p=YTS.video.play(); if (p) p.catch(()=>{}); } else if (YTS.ready) try { YTS.player.playVideo(); } catch(e){} }
function pvPause(){ if (YTS.video) YTS.video.pause(); else if (YTS.ready) try { YTS.player.pauseVideo(); } catch(e){} }
const pvReady = () => !!YTS.video || YTS.ready;

/* 유튜브 플레이어를 못 쓰면 저화질 영상을 받아 프로그램 안에서 재생한다 */
function ytFallback(){
  if (YTS.fallback || !YTS.info) return;
  YTS.fallback=true; clearTimeout(YTS.waitTimer); ytDestroyPlayer(); YTS.ready=false;
  $('#ytPlayerBox').innerHTML='';
  ytNoPlay(pvMsg(0));
  API.yt_preview(YTS.info.url, YTS.info.id);
}

async function ytLoad(e){
  e.preventDefault();
  const url=$('#ytUrl').value.trim(), btn=$('#ytGo'), err=$('#ytErr');
  if (!url){ $('#ytUrl').focus(); return; }
  err.hidden=true; btn.disabled=true; btn.textContent='불러오는 중…';
  try {
    const info = await API.yt_info(url);
    if (info.error){ err.textContent=info.error; err.hidden=false; return; }
    ytEnter(info);
  } finally { btn.disabled=false; btn.textContent='불러오기'; }
}

async function ytEnter(info){
  YTS.info=info; ytSetDuration(info.duration);
  $('#ytTitle').textContent=info.title;
  $('#ytProg').hidden=true; $('#ytActions').hidden=false; $('#ytErr2').hidden=true; $('#ytNoPlay').hidden=true;
  show('yt');
  ytStopPlayer(); YTS.ready=false;
  YTS.timer = setInterval(() => {
    const t=ytNow(); if (isNaN(t) || !YTS.info.duration) return;
    $('#rangeNow').style.left = (t/YTS.info.duration*100)+'%';
    if (YTS.previewing && t >= YTS.end){ YTS.previewing=false; pvPause(); }
  }, 200);
  if (!isYT()){ ytFallback(); return; }   // 인스타그램 등은 유튜브 플레이어가 없으니 바로 영상을 받는다
  $('#ytPlayerBox').innerHTML='<div id="ytPlayer"></div>';
  if (!await loadYTApi()){ ytFallback(); return; }
  if (YTS.info!==info) return;
  YTS.player = new YT.Player('ytPlayer', {videoId:info.id, playerVars:{rel:0, playsinline:1},
    events:{onReady: () => { YTS.ready=true; clearTimeout(YTS.waitTimer); }, onError: ytFallback}});
  YTS.waitTimer = setTimeout(() => { if (!YTS.ready) ytFallback(); }, 10000);
}

// 길이를 모르면(인스타그램) 미리보기 영상을 받아 길이를 읽을 때까지 구간 고르기와 받기를 막는다
function ytSetDuration(d){
  const info=YTS.info; info.duration=d; YTS.start=0; YTS.end = d<=600 ? d : Math.min(d, 180);
  $('#ytMeta').textContent=[isYT() ? '' : info.site, info.uploader, d ? fmtHMS(d) : ''].filter(Boolean).join(' · ');
  $('#ytDownload').disabled=!d; document.querySelector('#yt .range').classList.toggle('off', !d);
  ytRender();
}
function ytRender(){
  if (!YTS.info.duration){ $('#selLen').textContent='영상을 받으면 구간을 고를 수 있습니다.'; return; }
  const d=YTS.info.duration, a=YTS.start/d*100, b=YTS.end/d*100, len=YTS.end-YTS.start;
  $('#rangeSel').style.left=a+'%'; $('#rangeSel').style.width=(b-a)+'%';
  $('#knobA').style.left=a+'%'; $('#knobB').style.left=b+'%';
  $('#knobA').setAttribute('aria-valuetext', fmtHMS(YTS.start)); $('#knobB').setAttribute('aria-valuetext', fmtHMS(YTS.end));
  if (document.activeElement!==$('#ytStart')) $('#ytStart').value=fmtHMS(YTS.start);
  if (document.activeElement!==$('#ytEnd')) $('#ytEnd').value=fmtHMS(YTS.end);
  const est = Math.max(1, Math.round(len*0.75/60));
  $('#selLen').textContent = `고른 길이 ${fmtHMS(len)} · 인식에 약 ${est}분`;
}
function ytSet(which, v){
  const d=YTS.info.duration; if (!d) return;
  if (which==='start') YTS.start = clamp(v, 0, YTS.end-1); else YTS.end = clamp(v, YTS.start+1, d);
  ytRender();
}

function bindYouTube(){
  $('#ytForm').addEventListener('submit', ytLoad);
  $('#ytBack').addEventListener('click', () => { if (YTS.busy) API.yt_cancel(); ytStopPlayer(); show('start'); loadRecent(); });
  const track=$('#rangeTrack'); let dragging=null;
  const timeAtX = x => { const r=track.getBoundingClientRect(); return clamp((x-r.left)/r.width, 0, 1)*YTS.info.duration; };
  track.addEventListener('pointerdown', e => {
    const t=timeAtX(e.clientX);
    dragging = Math.abs(t-YTS.start) <= Math.abs(t-YTS.end) ? 'start' : 'end';
    ytSet(dragging, t); track.setPointerCapture(e.pointerId);
  });
  track.addEventListener('pointermove', e => { if (dragging) ytSet(dragging, timeAtX(e.clientX)); });
  const drop = () => { if (!dragging) return; pvSeek(dragging==='start' ? YTS.start : YTS.end); dragging=null; };
  track.addEventListener('pointerup', drop); track.addEventListener('pointercancel', drop);
  [['knobA','start'],['knobB','end']].forEach(([id,which]) => $('#'+id).addEventListener('keydown', e => {
    const step = e.shiftKey ? 10 : 1, cur = which==='start' ? YTS.start : YTS.end;
    if (e.key==='ArrowLeft'){ e.preventDefault(); ytSet(which, cur-step); }
    if (e.key==='ArrowRight'){ e.preventDefault(); ytSet(which, cur+step); }
  }));
  [['ytStart','start'],['ytEnd','end']].forEach(([id,which]) => $('#'+id).addEventListener('change', e => {
    const v=parseTime(e.target.value); if (!isNaN(v)) ytSet(which, v); else ytRender();
  }));
  $('#setStart').addEventListener('click', () => { const t=ytNow(); if (!isNaN(t)) ytSet('start', t); });
  $('#setEnd').addEventListener('click', () => { const t=ytNow(); if (!isNaN(t)) ytSet('end', t); });
  $('#previewSel').addEventListener('click', () => {
    if (!pvReady()){ toast(YTS.fallback ? '미리보기 영상을 받는 중입니다. 잠시 후 다시 눌러 주세요.' : '미리보기를 불러오는 중입니다.'); return; }
    pvSeek(YTS.start); pvPlay(); YTS.previewing=true;
  });
  $('#ytDownload').addEventListener('click', async () => {
    const ok = await API.yt_download(YTS.info.url, YTS.info.id, YTS.start, YTS.end, YTS.info.title);
    if (!ok){ toast('이미 받는 중입니다.'); return; }
    YTS.busy=true; pvPause();
    $('#ytActions').hidden=true; $('#ytErr2').hidden=true; $('#ytProg').hidden=false;
    $('#ytBar').style.width='0%'; $('#ytProgText').textContent='받을 준비 중…';
  });
  $('#ytCancel').addEventListener('click', () => API.yt_cancel());
}
function ytEvent(kind, data){
  if (kind.startsWith('yt_pv_')){
    if (!YTS.info || data.vid!==YTS.info.id || !YTS.fallback) return;
    if (kind==='yt_pv_progress') ytNoPlay(pvMsg(data.f));
    else if (kind==='yt_pv_done'){
      const v=document.createElement('video'); v.controls=true; v.preload='auto'; v.playsInline=true; v.src=data.media;
      if (!YTS.info.duration) v.addEventListener('loadedmetadata', () => { if (!YTS.info.duration && isFinite(v.duration)) ytSetDuration(Math.floor(v.duration*10)/10); }, {once:true});
      $('#ytPlayerBox').innerHTML=''; $('#ytPlayerBox').appendChild(v); YTS.video=v; ytNoPlay('');
    } else ytNoPlay((YTS.info.duration ? '미리보기 영상을 받지 못했습니다. 시간을 직접 적어 구간을 고르세요. 악보용 다운로드는 그대로 됩니다.' : '영상을 받지 못했습니다.')
      + '\n('+data.error+')');
    return;
  }
  if (kind==='yt_progress'){ const p=Math.round(data.f*100); $('#ytBar').style.width=p+'%'; $('#ytProgText').textContent = data.f<0.9 ? `소리 받는 중 ${p}%` : `구간 잘라 내는 중 ${p}%`; }
  else if (kind==='yt_done'){ YTS.busy=false; ytStopPlayer(); openPath(data.path); }
  else if (kind==='yt_error'){ YTS.busy=false; $('#ytProg').hidden=true; $('#ytActions').hidden=false; $('#ytErr2').textContent=data; $('#ytErr2').hidden=false; }
}

/* ---------- 화면 전환과 파일 열기 ---------- */
function show(id){ ['start','yt','working','editor'].forEach(s => $('#'+s).hidden = s!==id); }

async function loadRecent(){
  const items = await API.recent();
  $('#recent').hidden = !items.length;
  $('#recent h2').textContent = `작업 목록 (${items.length})`;
  $('#recentList').innerHTML = items.map((it,i) => `<li><button data-i="${i}"><span title="${xmlEsc(it.name)}">${xmlEsc(it.name)}</span><span class="when">${new Date(it.when*1000).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span></button></li>`).join('');
  $('#recentList').onclick = e => { const b=e.target.closest('button[data-i]'); if (b) openPath(items[+b.dataset.i].path); };
}
async function chooseAndOpen(){ const p = await API.choose_file(); if (p) openPath(p); }

async function openPath(path){
  if (playing) pause();
  const info = await API.open(path);
  if (info.error){ toast(info.error); return; }
  S.path=info.path; S.name=info.name; S.isVideo=info.isVideo;
  const m=media(); delete m.dataset.proxy; m.src=info.media;
  m.hidden=!info.isVideo; $('#kbd').hidden=info.isVideo;
  if (info.result){ startEditor(info.result, info.edits); return; }
  startWork(info.name, SEPARATE);
  API.transcribe(path, SEPARATE);
}
window.openPath = openPath;

/* 음원 분리: 사용자가 고를 때만. 시작·유튜브 화면의 선택 칸은 같은 값이고 기억해 둔다 */
let SEPARATE = false, WORK_SEP = false, RERUN = null;
function setSeparate(on, save=true){
  SEPARATE = !!on; $('#sepStart').checked = SEPARATE; $('#sepYt').checked = SEPARATE;
  if (save && API && API.set_pref) API.set_pref('separate', SEPARATE);
}
function startWork(name, separate){
  WORK_SEP = separate;
  show('working'); $('#workName').textContent=name; $('#stSep').hidden=!separate;
  $('#workHint').textContent = separate ? '그래픽카드 없이 CPU로 처리합니다. 걸러 내기와 인식에 각각 곡 길이 정도 걸립니다. 처음 한 번은 분리 모델(약 80MB)을 받습니다.'
                                        : '그래픽카드 없이 CPU로 인식합니다. 3분짜리 곡이면 2분 정도 걸립니다.';
  $('#workErr').hidden=true; $('#backBtn').hidden=true; setStep('model'); $('#barFill').style.width='0%'; $('#pct').textContent=''; $('#sepPct').textContent='';
}
// 편집 화면에서 분리를 바꿔 다시 인식한다. 악보 설정(박, 첫 박, 조표 등)은 그대로 둔다
function rerun(){
  if (!S.path || !S.result) return;
  if (playing) pause();
  RERUN = Object.fromEntries(SETTINGS.map(k => [k, S[k]]));
  const sep = !S.result.separated;
  startWork(S.name, sep);
  API.transcribe(S.path, sep);
}

function setStep(stage){
  const order=['model','separate','notes','score'], ids={model:'stModel', separate:'stSep', notes:'stNotes', score:'stScore'}, k=order.indexOf(stage);
  order.forEach((s,i) => { const el=$('#'+ids[s]); el.className = i<k ? 'ok' : i===k ? 'now' : ''; });
}
window.onEngine = (kind, data) => {
  if (kind.startsWith('yt_')){ ytEvent(kind, data); return; }
  if (kind==='progress'){
    setStep(data.stage);
    if (data.stage==='separate'){ $('#sepPct').textContent=Math.round(data.f*100)+'%'; $('#barFill').style.width=(5+data.f*45)+'%'; }
    if (data.stage==='notes'){ $('#pct').textContent=Math.round(data.f*100)+'%'; $('#barFill').style.width=(WORK_SEP ? 50+data.f*45 : 5+data.f*90)+'%'; }
  } else if (kind==='done'){
    setStep('score'); $('#barFill').style.width='100%';
    setTimeout(() => {
      startEditor(data, null);
      if (RERUN){ Object.assign(S, RERUN); RERUN = null; if (S.shift){ S.notes.forEach(n => n.p += S.shift); fitRoll(); } syncControls(); update(); updateShiftAudio(); }
    }, 30);
  } else if (kind==='error'){
    $('#workErr').textContent='인식하지 못했습니다.\n'+data; $('#workErr').hidden=false; $('#backBtn').hidden=false;
  }
};

function startEditor(result, edits){
  S.result=result; S.duration=result.duration||0; S.pedals=result.pedals||[]; S.sel=null; hist.length=0; $('#undo').disabled=true;
  if (edits && edits.notes){
    S.notes=edits.notes; Object.assign(S, DEFAULTS, edits.settings||{}); nid=edits.nid || (Math.max(0,...S.notes.map(n=>n.id))+1);
  } else freshFromResult();
  fitRoll();
  $('#fileName').textContent=S.name; $('#fileLen').textContent=fmtT(S.duration);
  $('#fileInfo').textContent = `음 ${result.notes.length}개 인식` + (result.separated ? ' · 노래·드럼·베이스 걸러 냄' : '') + (result.seconds ? ` · ${result.seconds}초 걸림` : '');
  $('#rerunBtn').textContent = result.separated ? '걸러 내지 않고 다시 인식' : '노래·드럼 걸러 내고 다시 인식';
  show('editor'); syncControls(); update();
  if (!result.notes.length) toast('피아노 음을 찾지 못했습니다. 피아노 소리가 있는 구간인지 확인하세요.');
  try { renderScore(); } catch(e){ console.error(e); }
  requestAnimationFrame(() => { $('#rollScroll').scrollLeft = Math.max(0, S.offset*S.zoom-60); dirty=true; });
  updateShiftAudio();
}
function fitRoll(){
  const ps=S.notes.map(n=>n.p);
  ROLL.minP = clamp(Math.min(48, ...ps)-3, 21, 60); ROLL.maxP = clamp(Math.max(84, ...ps)+3, 72, 108);
}
function freshFromResult(){
  nid=1;
  S.notes = S.result.notes.map(n => ({id:nid++, p:n.p, t:n.t, d:n.d, v:n.v, c:n.c, hand:null, ok:false}));
  Object.assign(S, DEFAULTS);
  ENV = onsetEnvelope();
  S.bpm = S.autoBpm = estimateTempo(ENV);
  const firstLoud = S.notes.find(n => n.v >= 30) || S.notes[0];
  S.offset = firstLoud ? +firstLoud.t.toFixed(3) : 0;
}
async function resetEdits(){
  if (!S.result) return;
  pushHist(); freshFromResult(); S.sel=null; fitRoll(); syncControls(); update(); updateShiftAudio();
  toast('처음 인식 결과로 돌아갔습니다. Ctrl+Z로 되돌릴 수 있습니다.');
}

/* ---------- 루프 ---------- */
let dirty=true, lastMeasure=-1;
/* 재생 중 지금 소리 나는 음표(붙임줄로 이어지는 동안 포함)를 악보에서 색칠한다. tick<0이면 모두 끈다 */
let lit = [];
function lightNotes(tick){
  const on = tick < 0 ? [] : hitboxes.filter(h => h.el && tick >= h.t0 && tick < h.t1);
  if (on.length===lit.length && on.every((h,i) => h===lit[i])) return;
  lit.forEach(h => h.el.classList.remove('sounding')); on.forEach(h => h.el.classList.add('sounding')); lit = on;
}
function frame(){
  if (!$('#editor').hidden && A){
    if (playing){ advanceSynth(); advanceClicks(); syncShift(); dirty=true; }
    if (dirty){
      drawRoll(); drawKeys(); drawKbd();
      const tot=totalSec(), t=now(); $('#timeNow').textContent=`${fmtT(t)} / ${fmtT(tot)}`;
      if (document.activeElement!==$('#seek')) $('#seek').value=Math.round(t/tot*1000);
      const mi=Math.floor(beatPos(t)/BPMEAS[S.ts]);
      if (mi!==lastMeasure){ layout.forEach(L => L.el && L.el.classList.toggle('now', L.i===mi)); lastMeasure=mi; }
      lightNotes(playing ? beatPos(t)*TPB : -1);
      dirty=false;
    }
  }
  requestAnimationFrame(frame);
}

window.__dev = {printPages, musicXml, ytRange:(a,b) => { ytSet('end',b); ytSet('start',a); },
  ytPlayer:() => { try { return YTS.player && YTS.player.getDuration ? YTS.player.getDuration() : 0; } catch(e){ return -1; } },
  ytFallback, ytVideo:() => YTS.video && YTS.video.duration || 0,
  measure:i => { const m=A.measures[i]; const f=h => ({clef:m[h].clef, change:m[h].change && {beat:(m[h].change.tick-i*A.M)/TPB, clef:m[h].change.clef}, voices:m[h].voices.map(v => ({stem:v.stem,
    items:v.items.map(it => it.c ? `${it.s-i*A.M}-${it.e-i*A.M}:${[...it.c.byP.keys()].join('/')}` : `${it.s-i*A.M}-${it.e-i*A.M}:rest${it.ghost?'(숨김)':''}`)}))});
    return JSON.stringify({R:f('R'), L:f('L')}); },
  // 함께 친 화음 중, 음을 하나씩 따로 박자 칸에 맞췄다면 쪼개졌을 화음 수
  wouldSplit:() => { const ns = S.notes.filter(visible).sort((a,b) => a.t-b.t); let n = 0;
    for (let i=0; i<ns.length;){ let j=i+1; while (j<ns.length && ns[j].t-ns[i].t < CHORD_TOGETHER) j++;
      const pos = new Set(ns.slice(i,j).map(x => Math.round(beatPos(x.t)*TPB/gridTicks()))); if (pos.size>1) n++; i=j; } return n; },
  // 입력(인식된 음)과 악보를 음 하나하나 대조해 이상한 곳을 센다 (점검용, 고치지 않음)
  audit:(nEx=5) => {
    const bm = BPMEAS[S.ts], mOf = t => Math.floor(beatPos(t)/bm)+1, nm = p => pitchName(p, A.key.flats);
    const vis = S.notes.filter(visible), ins = vis.filter(n => !GRACE.ids.has(n.id));
    const rec = new Map(), slots = new Map(), ties = {n:0, bar:0};
    A.measures.forEach((m,i) => ['R','L'].forEach(h => m[h].voices.forEach((v,vi) => {
      const its = v.items;
      for (let k=0; k<its.length; k++){
        const it = its[k]; if (!it.c) continue;
        if (pieces(it, A.trip[h]).length > 1) ties.n++;
        if (it.s !== it.c.start && !it.cont) continue;
        let e = it.e, j = k; while (its[j].tie && j+1<its.length && its[j+1].c===it.c){ j++; e = its[j].e; }
        if (it.cont){   // 앞 마디에서 붙임줄로 이어진 부분까지 쓴 길이에 더한다
          ties.bar++;
          for (const id of it.c.byP.values()){ const r = rec.get(id); if (r) r.e = Math.max(r.e, e); }
          continue;
        }
        for (const [p,id] of it.c.byP) rec.set(id, {m:i+1, s:it.s, e, h, vi, bar:(i+1)*A.M});
        const key = `${i}|${it.s}`; if (!slots.has(key)) slots.set(key, {R:[[],[]], L:[[],[]], m:i+1});
        slots.get(key)[h][vi].push(...it.c.byP.keys());
      }
    })));
    const R = {}, ex = (arr, f, n=nEx) => arr.slice(0,n).map(f);
    R['입력 음(보이는 음)'] = vis.length; R['꾸밈음으로 처리'] = GRACE.ids.size;
    const lost = ins.filter(n => !rec.has(n.id));
    R['악보에서 빠진 음'] = {개수:lost.length, 예:ex(lost, n => `${mOf(n.t)}마디 ${nm(n.p)}`)};
    const shifted = ins.filter(n => rec.has(n.id)).map(n => ({n, d:rec.get(n.id).s/TPB - beatPos(n.t)})).filter(x => Math.abs(x.d) > 0.2)
      .sort((a,b) => Math.abs(b.d)-Math.abs(a.d));
    R['시작이 0.2박 넘게 밀린 음'] = {개수:shifted.length, 예:ex(shifted, x => `${mOf(x.n.t)}마디 ${nm(x.n.p)} ${x.d>0?'+':''}${x.d.toFixed(2)}박`)};
    const short = [], barCut = [], long = [];
    ins.forEach(n => {
      const r = rec.get(n.id); if (!r) return;
      const held = beatPos(n.t+n.d) - beatPos(n.t), wrote = (r.e-r.s)/TPB, sound = beatPos(pedalEnd(n)) - beatPos(n.t);
      if (held >= 1 && wrote < held*0.5) (r.e===r.bar && r.s/TPB+held > r.bar/TPB ? barCut : short).push({n, held, wrote});
      if (wrote >= 1 && wrote > Math.max(held, sound)*2) long.push({n, held, wrote});
    });
    const fmtD = x => `${mOf(x.n.t)}마디 ${nm(x.n.p)} 누름 ${x.held.toFixed(1)}박→악보 ${x.wrote.toFixed(2)}박`;
    R['누른 것보다 절반 넘게 짧게 쓴 음 (다음 음 때문)'] = {개수:short.length, 예:ex(short, fmtD)};
    R['마디선에서 잘린 음 (다음 마디로 안 이어짐)'] = {개수:barCut.length, 예:ex(barCut, fmtD)};
    R['소리보다 두 배 넘게 길게 쓴 음'] = {개수:long.length, 예:ex(long, fmtD)};
    const pickup = ins.filter(n => beatPos(n.t) < -0.25);
    R['첫 박보다 앞에 있어 맨 앞에 뭉친 음'] = {개수:pickup.length, 예:ex(pickup, n => `${nm(n.p)} ${beatPos(n.t).toFixed(2)}박`)};
    let handCross = [], voiceCross = [];
    slots.forEach((s,key) => {
      const r = [...s.R[0], ...s.R[1]], l = [...s.L[0], ...s.L[1]];
      if (r.length && l.length && Math.max(...l) > Math.min(...r)) handCross.push(`${s.m}마디 왼손 ${nm(Math.max(...l))} > 오른손 ${nm(Math.min(...r))}`);
      if (s.R[1].length && s.R[0].length && Math.max(...s.R[1]) > Math.min(...s.R[0])) voiceCross.push(`${s.m}마디 오른손`);
      if (s.L[1].length && s.L[0].length && Math.max(...s.L[1]) > Math.min(...s.L[0])) voiceCross.push(`${s.m}마디 왼손`);
    });
    R['같은 순간 왼손이 오른손보다 높음'] = {개수:handCross.length, 예:handCross.slice(0,5)};
    R['두 성부가 위아래로 엇갈림'] = {개수:voiceCross.length, 예:voiceCross.slice(0,5)};
    R['같은 칸에 몰린 따로 친 음 (옮김 전 → 남은 것)'] = {개수:`${A.crowd.before} → ${A.crowd.after}`, 예:ex(A.crowd.left, c => `${Math.floor(c.start/A.M)+1}마디 ${c.h==='R'?'오른손':'왼손'} ${(c.start%A.M/TPB+1).toFixed(2)}박 (${Math.round(c.gap*1000)}ms 차)`)};
    R['붙임줄로 쪼갠 음표 묶음'] = ties.n; R['마디를 넘는 붙임줄'] = ties.bar;
    R['보이는 쉼표'] = A.measures.reduce((s,m) => s + ['R','L'].reduce((a,h) => a + m[h].voices.reduce((b,v) =>
      b + v.items.filter(it => !it.c && !it.ghost && !v.ghost).length, 0), 0), 0);
    const hidden = S.notes.filter(n => !visible(n));
    R['약한 음으로 숨긴 음'] = {개수:hidden.length, '그중 확신도 80% 이상':hidden.filter(n => n.c >= 0.8).length,
      예:ex(hidden.filter(n => n.c >= 0.8), n => `${mOf(n.t)}마디 ${nm(n.p)} 세기${n.v} 확신${Math.round(n.c*100)}%`)};
    R['확인 필요(확신도 낮음)'] = reviewList().length;
    const last = beatPos(lastNoteEnd()), iv = [];
    for (let k=0; k+1<BEATS.length && k<last; k++) iv.push(60/(BEATS[k+1]-BEATS[k]));
    R['박 추적 템포 범위(BPM)'] = `${Math.round(Math.min(...iv))} ~ ${Math.round(Math.max(...iv))} (평균 ${avgTempo()})`;
    const errMs = ins.filter(n => rec.has(n.id)).map(n => Math.abs(timeAt(rec.get(n.id).s/TPB) - n.t)*1000);
    R['박자 칸에 맞추며 옮긴 거리(ms)'] = `평균 ${Math.round(errMs.reduce((a,b)=>a+b,0)/errMs.length)}, 100ms 넘음 ${errMs.filter(x => x>100).length}개`;
    R['셋잇단으로 쓴 박'] = {오른손:A.trip.R.size, 왼손:A.trip.L.size};
    R['32분음표로 쓴 박'] = {오른손:A.fast.R.size, 왼손:A.fast.L.size};
    R['6잇단으로 쓴 박'] = {오른손:A.six.R.size, 왼손:A.six.L.size};
    R['두 성부 마디'] = A.measures.filter(m => m.R.voices.length>1 || m.L.voices.length>1).length;
    R['마디 중간 음자리표 변경'] = A.measures.filter(m => m.R.change || m.L.change).length;
    return JSON.stringify(R, null, 1);
  },
  beats:() => JSON.stringify({offset:S.offset, bpm:S.bpm, follow:S.follow, ts:S.ts, beats:BEATS.map(x => +x.toFixed(3))}),
  // 코드 [박, 이름, 직접 고친 것], 코드 고치기 창 열기, 고친 코드 목록, 되돌리기
  chords:(b0=0, b1=1e9) => JSON.stringify(A.chords.filter(c => c.tick>=b0*TPB && c.tick<b1*TPB).map(c => [c.tick/TPB, chordName(c, A.key), !!c.fix])),
  chordPop:k => { openChordPop(k, 400, 300); return `${chordHits.length} hits, ${chordRows.length} rows`; },
  chordFix:() => JSON.stringify(S.chordFix), undo,
  // 마디 중간 음자리표가 있는 마디마다 그려 보고, 같은 박에 시작하는 음표들의 가로 위치 차이(px)가 큰 것
  clefAlign:(spacers=true, only=0) => { const out = [], box = document.createElement('div'); document.body.appendChild(box); CLEF_SPACERS = spacers;
    try { A.measures.forEach((m,i) => { if ((!m.R.change && !m.L.change) || (only && i+1!==only)) return;
      box.innerHTML = ''; const r = new VF.Renderer(box, VF.Renderer.Backends.SVG); r.resize(600, 300); const ctx = r.getContext();
      const sT = new VF.Stave(0,0,500), sB = new VF.Stave(0,120,500); sT.setContext(ctx).draw(); sB.setContext(ctx).draw();
      const {vR, vL, fmt} = buildMeasure(m, A.key, S.ts); onStave(vR, sT); onStave(vL, sB); fmt.format([...vR, ...vL].map(v => v.voice), 400);
      vR.forEach(v => v.voice.draw(ctx,sT)); vL.forEach(v => v.voice.draw(ctx,sB));
      // 보표마다 첫 성부만 비교한다 (같은 보표의 두 성부는 겹치지 않게 일부러 옆으로 비켜 그린다)
      const byTick = new Map(); [vR[0], vL[0]].forEach(v => v.at.forEach(a => { if (!byTick.has(a.tick)) byTick.set(a.tick, []); byTick.get(a.tick).push(a.sn.getAbsoluteX()); }));
      let worst = 0; byTick.forEach(xs => { worst = Math.max(worst, Math.max(...xs) - Math.min(...xs)); });
      out.push(only ? [...byTick].sort((a,b) => a[0]-b[0]).map(([t,xs]) => `${t}:${xs.map(Math.round).join('/')}`).join(' ') : [i+1, Math.round(worst)]); });
    } finally { box.remove(); CLEF_SPACERS = true; }
    return JSON.stringify(out); },
  // 긁어 친 화음으로 묶은 곳: [마디, 박, 방향, 펼친 시간(ms), 음(손)]
  rolls:() => { const by = new Map(); ROLLS.forEach((r, id) => { const n = byId(id); if (!by.has(r.t)) by.set(r.t, {r, ns:[]}); by.get(r.t).ns.push(n); });
    const bm = BPMEAS[S.ts];
    return JSON.stringify([...by.values()].sort((x,y) => x.r.t-y.r.t).map(({r, ns}) => { const b = beatPos(r.t), ts = ns.map(n => n.t);
      return [Math.floor(b/bm)+1, +(b%bm+1).toFixed(2), r.dir > 0 ? '위로' : '아래로', r.mark ? '물결선' : '묶기만', Math.round((Math.max(...ts)-Math.min(...ts))*1000),
        ns.sort((x,y) => x.t-y.t).map(n => pitchName(n.p, A.key.flats)+handOf(n)).join(' ')]; })); },
  // 재생 속도와 영상의 실제 재생 속도
  rate:() => JSON.stringify({rate, playbackRate:media().playbackRate, defaultRate:media().defaultPlaybackRate, preservesPitch:media().preservesPitch, select:$('#rate').value}),
  // 들을 손·소리와 재생할 음의 손 분포
  hear:() => JSON.stringify({hand:hearHand, source:S.source, R:A.result.filter(n => n.h==='R').length, L:A.result.filter(n => n.h==='L').length,
    none:A.result.filter(n => !n.h).length, pressed:['both','R','L'].filter(x => $('#hear'+x).getAttribute('aria-pressed')==='true')}),
  // 코드 판정 입력(음마다 박 위치)과 지금 결과. 밖에서 판정 방식을 시험할 때 쓴다
  chordDump:() => JSON.stringify({bm:BPMEAS[S.ts], key:A.key, nBeats:Math.max(1, Math.ceil(beatPos(lastNoteEnd())) + 1),
    notes:S.notes.filter(visible).filter(n => !GRACE.ids.has(n.id)).map(n => [n.p, n.v, +beatPos(n.t).toFixed(3), +beatPos(n.t+n.d).toFixed(3), +beatPos(pedalEnd(n)).toFixed(3)]),
    chords:A.chords.map(c => [c.tick/TPB, chordName(c, A.key)])}),
  subdiv:() => JSON.stringify(Object.fromEntries(['trip','six','fast'].map(k => [k, {R:[...A[k].R].sort((a,b)=>a-b), L:[...A[k].L].sort((a,b)=>a-b)}]))),
  toneBanks:() => JSON.stringify(Object.fromEntries(Object.entries(BANKS).map(([k,b]) => [k, `약 ${b.s.size} / 센 ${b.h.size}`]))),
  useBeats:arr => { DEV_BEATS = arr; update(); return A.measures.length; },
  measureTime:i => { const bm=BPMEAS[S.ts]; return [+timeAt(i*bm).toFixed(3), +timeAt((i+1)*bm).toFixed(3)]; },
  inputOf:i => { const bm=BPMEAS[S.ts], t0=timeAt(i*bm), t1=timeAt((i+1)*bm);
    return JSON.stringify(S.notes.filter(n => visible(n) && n.t>=t0-0.05 && n.t<t1).sort((a,b) => a.t-b.t)
      .map(n => `${n.p}${handOf(n)} 박${(beatPos(n.t)-i*bm).toFixed(2)} 길이${((beatPos(n.t+n.d)-beatPos(n.t))).toFixed(2)}박${GRACE.ids.has(n.id)?' 꾸밈':''}`)); },
  notesIn:(t0,t1) => JSON.stringify(S.notes.filter(n => n.t>=t0 && n.t<t1).map(n => [n.p, +n.t.toFixed(2), +n.d.toFixed(2), handOf(n)])),
  state:() => ({notes:S.notes.length, measures:A && A.measures.length, bpm:S.bpm,
  offset:S.offset, key:A && A.auto.name, shift:S.shift, shiftReady, svg:!!$('#score svg'), piano:BANK.keys.length, tone:TONE, graces:GRACE.ids.size,
  hands:[...AUTOHAND.values()].reduce((o,h) => (o[h]=(o[h]||0)+1, o), {}), errors:window.__errors || []})};

function init(api){
  API = api;
  if (API.log){
    window.__errors = [];
    const report = msg => { window.__errors.push(msg); API.log(msg); };
    window.addEventListener('error', e => report(`${e.message} @${e.lineno}:${e.colno}`));
    window.addEventListener('unhandledrejection', e => report('promise: '+(e.reason && (e.reason.stack || e.reason))));
  }
  bindControls(); bindRoll(); bindYouTube(); bindChordPop();
  loadTone('grand');
  if (API.get_pref) API.get_pref('tone').then(v => { if (v && v!==TONE) loadTone(v); });
  $('#tone').addEventListener('change', e => { loadTone(e.target.value); if (API.set_pref) API.set_pref('tone', TONE); });
  setVolume(1, false);
  if (API.get_pref) API.get_pref('volume').then(v => { if (typeof v === 'number') setVolume(v, false); });
  if (API.get_pref) API.get_pref('separate').then(v => setSeparate(v === true, false));
  $('#openBtn').addEventListener('click', chooseAndOpen);
  $('#backBtn').addEventListener('click', () => { show('start'); loadRecent(); });
  let rw=0; new ResizeObserver(() => { dirty=true; const w=$('#score').clientWidth; if (A && Math.abs(w-rw)>4){ rw=w; scheduleScore(); } }).observe(document.body);
  const mq=window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', () => { dirty=true; scheduleScore(); });
  requestAnimationFrame(frame);
  if (params.has('yt')) API.yt_info().then(ytEnter);
  else if (params.has('demo')) openPath('demo'); else loadRecent();
}
if (params.has('demo')) init(devApi());
else if (window.pywebview && window.pywebview.api) init(window.pywebview.api);
else window.addEventListener('pywebviewready', () => init(window.pywebview.api), {once:true});
})();
