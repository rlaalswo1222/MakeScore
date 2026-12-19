(()=>{
'use strict';
let engine,cache;
const api=window.SMEngraver={ready:()=>!!engine,draw,pdf};
if(!window.verovio)return;
function boot(){
  if(engine)return;
  engine=new verovio.toolkit();
  api.onReady?.();
}
verovio.module.onRuntimeInitialized=boot;
if(verovio.module.calledRun)boot();
function pages(xml){
  if(cache?.xml===xml)return cache.svgs;
  engine.setOptions({pageWidth:1900,pageHeight:2550,scale:50,header:'none',footer:'none',
    breaks:'auto',adjustPageHeight:true,svgViewBox:true,spacingStaff:10,spacingSystem:9});
  if(!engine.loadData(xml))throw Error('MusicXML import failed');
  const count=engine.getPageCount();
  if(!count)throw Error('Empty score');
  const svgs=Array.from({length:count},(_,i)=>engine.renderToSVG(i+1));
  cache={xml,svgs};return svgs;
}
function draw(host,xml,A,byId,beatPos,tpb){
  const frag=document.createDocumentFragment(),hits=[],layout=[];
  const chords=A.chords.filter(c=>c.root!==null);
  let ci=0;
  for(const svg of pages(xml)){
    const sheet=document.createElement('div');
    const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
    if(doc.documentElement.localName!=='svg')throw Error('SVG');
    sheet.append(document.importNode(doc.documentElement,true));
    sheet.style.cssText='width:100%;min-width:740px;margin-bottom:12px';
    const root=sheet.firstChild;
    root.style.cssText='display:block;width:100%;height:auto;color:var(--paper-ink,#111)';
    for(const el of root.querySelectorAll('.harm')){
      if(chords[ci])el.dataset.chordtick=chords[ci++].tick;
    }
    for(const el of root.querySelectorAll('.measure')){
      const i=layout.length;el.dataset.index=i;layout.push({i,el});
    }
    for(const el of root.querySelectorAll('[id^="smn"]')){
      const n=byId(+el.id.match(/^smn(\d+)/)[1]);
      if(n)hits.push({el,t0:beatPos(n.t)*tpb,t1:beatPos(n.t+Math.max(.08,n.d))*tpb});
    }
    frag.append(sheet);
  }
  if(!layout.length)throw Error('No measures');
  host.replaceChildren(frag);host.classList.add('vrscore');
  // 지금 마디 강조용 배경: SVG 묶음(g)에는 배경이 없어 마디마다 맨 뒤에 사각형을 깐다 (화면에 붙인 뒤라야 크기를 잴 수 있다)
  for(const {el} of layout){
    try{
      const m=el.getBBox(),st=[...el.querySelectorAll(':scope > .staff')].map(g=>g.getBBox());
      const y0=st.length?Math.min(...st.map(b=>b.y)):m.y,y1=st.length?Math.max(...st.map(b=>b.y+b.height)):m.y+m.height;
      const r=document.createElementNS('http://www.w3.org/2000/svg','rect');
      r.setAttribute('class','mbg');r.setAttribute('x',m.x);r.setAttribute('y',y0);r.setAttribute('width',m.width);r.setAttribute('height',y1-y0);
      el.prepend(r);
    }catch(e){}
  }
  return {layout,hits};
}
async function pdf(xml){
  const images=[];
  for(const svg of pages(xml)){
    const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    try{
      const image=new Image();image.src=url;await image.decode();
      const canvas=document.createElement('canvas');
      const box=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement.viewBox.baseVal;
      canvas.width=2800;canvas.height=Math.ceil(canvas.width*box.height/box.width);
      const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);images.push(canvas.toDataURL());
    }finally{URL.revokeObjectURL(url);}
  }
  return images;
}
})();
