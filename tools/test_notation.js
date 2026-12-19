const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const ui=process.argv[2] || path.resolve(__dirname,'../scoremake/ui');
const ScoreHands=require(path.resolve(ui,'hands.js'));
const ctx={window:{ScoreHands},ScoreHands,location:{search:''},URLSearchParams,console};
const source=fs.readFileSync(path.resolve(ui,'app.js'),'utf8');
const logic=source.slice(0,source.indexOf('/* ---------- 캔버스 공통'));
vm.runInNewContext(logic+`
const lastNoteEnd=()=>Math.max(0,...S.notes.map(n=>n.t+n.d));
window.test=(notes,settings)=>{
 Object.assign(S,DEFAULTS,{duration:0,bpm:120,offset:0,follow:false,pedals:[],notes},settings);
 compute();
 return {score:A,graces:GRACE,xml:musicXml(),hands:notes.map(handOf)};
};})();`,ctx);
function run(entries,settings={}){
 const notes=entries.map(([p,t,d=.11,props],id)=>({p,t,d,id,v:80,c:1,...props}));
 const before=JSON.stringify(notes);
 const result=ctx.window.test(notes,settings);
 assert.equal(JSON.stringify(notes),before);
 assert.equal(result.score.result.length,notes.length);
 for (const m of result.xml.matchAll(/<measure [^>]*>([\s\S]*?)<\/measure>/g)){
  const totals={};
  for (const n of m[1].matchAll(/<note\b[^>]*>([\s\S]*?)<\/note>/g)){
   const body=n[1]; if(body.includes('<chord') || body.includes('<grace'))continue;
   const voice=body.match(/<voice>(\d+)/)[1];
   totals[voice]=(totals[voice]||0)+Number(body.match(/<duration>(\d+)/)[1]);
  }
  for (const total of Object.values(totals))assert.equal(total,result.score.M);
 }
 return result;
}
const slide=[[71,0,.26],[75,.004,.112],[83,.007,.28],[76,.113,.17]];
assert.equal(run(slide).graces.ids.size,1);
assert.equal(run(slide,{graces:false}).graces.ids.size,0);
assert.equal(run([[75,0,.06,{noGrace:true}],[76,.07,.3]]).graces.ids.size,0);
assert.equal(run([[74,0,.08],[75,.07,.08],[76,.15,.35]]).graces.ids.size,2);
for (const ts of ['2/4','3/4','4/4','6/8']){
 const seq=Array.from({length:16},(_,i)=>[60+i,.125*i,.105]);
 const r=run(seq,{ts});
 assert.equal(r.graces.ids.size,0);
 assert.equal(new Set(r.score.result.map(n=>n.t)).size,seq.length);
}
const alt=run(Array.from({length:12},(_,i)=>[76+12*(i%2),i/12,.073]));
assert.equal(alt.graces.ids.size,0);
assert.equal(new Set(alt.score.result.map(n=>n.t)).size,12);
assert.equal(alt.score.six.R.size,2);
assert.equal(run([[60,0],[64,0],[67,0]]).score.trip.R.size,0);
const chord=[[43,0,.034],[55,0,.033],[67,0,.06],[71,0,.17],[75,0,.17],[79,0,.12],[48,.49,.2],[60,.5,.2],[64,.5,.2],[67,.5,.2]];
const first=run(chord).score.chords[0];
assert.equal(first.root,7);assert.equal(first.kind,'aug');
assert.equal(run(chord,{chordFix:[{t:0,name:'Dm7'}]}).score.chords[0].label,'Dm7');
assert.equal(run(chord,{chords:false}).score.chords.length,0);
assert.equal(run([[46,0,.3,{hand:'R'}]]).hands[0],'R');
assert.equal(run([[55,0],[61,.2]],{handMode:'manual',split:60}).hands.join(''),'LR');
const down=run([[36,0,2],[64,0],[62,.125],[60,.25],[59,.375],[57,.5]]);
assert.equal(down.hands.join(''),'LRRRRR');
console.log('ScoreMake notation tests passed');
let seed=123;
function rand(){ seed=seed*16807%2147483647; return seed/2147483647; }
// 일반·셋잇단·6잇단·32분음표가 맞닿을 때의 박 길이와 타건 수.
for(let test=0;test<60;test++){
  const entries=[];
  for(let i=0;i<16;i++){
    const count=[2,3,4,6,8][Math.floor(rand()*5)];
    for(let j=0;j<count;j++)entries.push([60+(j+2*i)%12,Math.max(0,.5*(i+j/count)+.03*(rand()-.5)),.05+rand()*.11]);
  }
  const {xml}=run(entries,{graces:false});
  const attacks=[...xml.matchAll(/<note\b[^>]*>([\s\S]*?)<\/note>/g)].filter(m=>m[1].includes('<pitch>')&&!m[1].includes('<tie type="stop"'));
  assert.equal(attacks.length,entries.length);
}
console.log('60 mixed-grid cases passed');
const performed=[[60,.017,.113],[64,.333,.105],[60,.515,.122],[64,.832,.117]];
const readable=run(performed,{triplet:false,graces:false,readable:true});
assert.deepEqual(Array.from(readable.score.result,n=>n.t),performed.map(e=>e[1]));
assert.deepEqual(Array.from(readable.score.result,n=>n.p),performed.map(e=>e[0]));
const starts=r=>Array.from(r.score.measures[0].R.voices[0].items.filter(i=>i.c),i=>i.s);
assert.deepEqual(starts(readable),[0,12,24,36]);
assert.deepEqual(starts(run(performed,{triplet:false,graces:false,readable:false})),[0,18,24,42]);
assert.deepEqual(starts(run([[70,0],[72,.375],[70,.5],[72,.875]],{triplet:false,graces:false})),[0,18,24,42]);
assert.equal(run([[70,0,.1]],{pedals:[{type:'sustain',t:0,d:.8}]}).score.result[0].d,.8);
console.log('Reading and performance tests passed');
const pickup=ctx.window.test(chord.map(([p,t,d],id)=>({p,t,d,id,v:80,c:1})),{barAnchor:.49});
assert.match(pickup.xml,/<measure id="smbar0" number="0" implicit="yes">/);
assert.match(pickup.xml,/<backup><duration>24<\/duration><\/backup>/);
assert.equal(pickup.score.result[0].t,0);
assert.equal(pickup.score.result.length,chord.length);
const groove=[...chord,...Array.from({length:12},(_,i)=>[i%2?36:43,1+.5*i,.1])];
const pickupAuto=ctx.window.test(groove.map(([p,t,d],id)=>({p,t,d,id,v:80,c:1})),{});
assert.match(pickupAuto.xml,/number="0" implicit="yes"/);
const dotted=run([0,.375,.625].flatMap(t=>[60,64,67].map(p=>[p,t,.105])),{triplet:false,graces:false});
assert.match(dotted.xml,/<beam number="1">begin/);
assert.match(dotted.xml,/<rest\/><duration>6<\/duration>/);
console.log("Downbeat, pickup and chord rhythm tests passed");
const signs=(pitches,key)=>Array.from(run(pitches.map((p,i)=>[p,i*.5,.3]),{key,graces:false,barAnchor:0}).xml.matchAll(/<accidental>(.*?)<\/accidental>/g),m=>m[1]);
assert.deepEqual(signs([66,66,65,66,66],'C'),['sharp','natural','sharp','sharp']);
assert.deepEqual(signs([70,71,70],'F'),['natural','flat']);
assert.deepEqual(signs([66,65,66],'G'),['natural','sharp']);
assert.deepEqual(signs([63,75,63,62],'C'),['sharp','sharp','natural']);
console.log('Accidental tests passed');



// Non-uniform octave exchanges stay evenly spaced, without changing playback.
const tremolo=Array.from({length:12},(_,i)=>[72+12*(i%2),i/12+(i%3===1?.013:0),.05]);
const trem=run(tremolo,{barAnchor:0});
assert.deepEqual(starts(trem),Array.from({length:12},(_,i)=>i*4));
assert.deepEqual(Array.from(trem.score.result,n=>n.t),tremolo.map(n=>n[1]));
const line=run(Array.from({length:13},(_,i)=>[65+i,.17+i*.125+.03*Math.sin(i*.27),.08]),{graces:false,barAnchor:0});
assert.equal(starts(line)[0],6);
const attack=run([[48,0],[60,0],[52,1.89],[57,1.89],[72,1.89],[76,1.89],[77,2,.23]],{barAnchor:0,graces:false});
assert.ok(attack.score.measures[1].R.voices[0].items[0].c);
console.log('Phrase and boundary tests passed');
// A syncopated accompaniment should leave the intervening pulse visible.
const hits=[];
for(let m=0;m<4;m++){
  for(const p of [64,67,72])hits.push([p,m*2+.375,m===2?.48:.07,{hand:'R'}]);
  hits.push([76,m*2+.875,.12,{hand:'R'}]);
}
const short=run(hits,{barAnchor:0,graces:false});
const written=short.score.measures[2].R.voices[0].items;
assert.ok(written.some(a=>a.c && a.s===210 && a.e===216));
assert.ok(written.some(a=>!a.c && a.s===216 && a.e===234));
assert.equal(short.score.result.filter(n=>n.d>.45).length,3);
const held=run([[60,0,1.5],[64,0,1.5],[67,0,1.5]],{barAnchor:0,graces:false});
assert.equal(held.score.measures[0].R.voices[0].items[0].e,72);
const crossing=run([[55,0,.11,{hand:'R'}],[52,.125,.04],[53,.125,.1],[52,.25,.24]],{graces:false});
assert.equal(crossing.hands.join(''),'RLRR');
const manual=run([[55,0,.11,{hand:'R'}],[52,.125,.04],[53,.125,.1,{hand:'L'}],[52,.25,.24]],{graces:false});
assert.equal(manual.hands[2],'L');
console.log('Rest placement, sustain and inner voice tests passed');
const swingCase=[];
for(let m=0;m<4;m++)for(const hand of ['L','R'])swingCase.push([hand==='L'?43:70,m*2+.375,.07,{hand}]);
for(const [p,t,d] of [[65,8,.17],[69,8.19,.12],[71,8.33,.06],[74,8.5,.2],[77,8.5,.2]])swingCase.push([p,t,d,{hand:'R'}]);
for(const jazzReading of [false,true]){
 const swing=run(swingCase,{barAnchor:0,graces:false,jazzReading});
 assert.deepEqual(Array.from(swing.score.measures[4].R.voices[0].items,a=>a.s).slice(0,3),jazzReading?[384,396,402]:[384,392,400]);
}

