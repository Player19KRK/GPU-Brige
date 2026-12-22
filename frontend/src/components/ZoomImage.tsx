import { useEffect, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';

const initial = {scale:1, x:0, y:0};
export function ZoomImage({src, alt,compare}:{src:string;alt:string;compare?:{url:string;alt:string;leftInfo:string;rightInfo:string}}) {
  const [split,setSplit]=useState(50);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{x:number;y:number} | null>(null);
  const [view,setView] = useState(initial);
  const zoom = (factor:number,x=0,y=0) => setView(prev=>{
    const scale = Math.min(10,Math.max(.5,prev.scale*factor));
    const k = scale/prev.scale;
    return {scale, x:x+(prev.x-x)*k, y:y+(prev.y-y)*k};
  });
  useEffect(()=>{
    setView(initial);
    const el=area.current!;
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();
      const rect=el.getBoundingClientRect();
      zoom(Math.exp(-Math.sign(e.deltaY)*.17),e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2);
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[src]);
  return <div ref={area} className="zoom-area relative w-full h-full overflow-hidden select-none touch-none cursor-grab active:cursor-grabbing"
    onDoubleClick={()=>setView(initial)}
    onPointerDown={e=>{
      if(e.button!==0 || (e.target as Element).closest('button,input'))return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={x:e.clientX-view.x,y:e.clientY-view.y};
    }}
    onPointerMove={e=>{
      const start=drag.current;
      if(!start)return;
      const rect=e.currentTarget.getBoundingClientRect();
      const bound=(d:number,n:number)=>Math.max(-n,Math.min(n,d));
      setView({scale:view.scale,x:bound(e.clientX-start.x,rect.width*view.scale*.85),
        y:bound(e.clientY-start.y,rect.height*view.scale*.85)});
    }}
    onLostPointerCapture={()=>{drag.current=null}}>
    <img src={src} alt={alt} draggable={false} className="w-full h-full object-contain pointer-events-none"
      style={{transform:`translate(${view.x}px,${view.y}px) scale(${view.scale})`}} />
    {compare && <>
      <div className="absolute inset-0 pointer-events-none dup-right" style={{clipPath:`inset(0 0 0 ${split}%)`}}>
        <img key={compare.url} src={compare.url} alt={compare.alt} draggable={false} className="w-full h-full object-contain"
          style={{transform:`translate(${view.x}px,${view.y}px) scale(${view.scale})`}}/>
      </div>
      <span className="dup-cut" style={{left:split+'%'}}/>
      <input className="dup-slider" type="range" aria-label="滑动对比" value={split}
        onChange={e=>setSplit(Number(e.target.value))}/>
      <span className="dup-side left-3"><b>{compare.leftInfo}</b><span>{alt}</span></span>
      <span className="dup-side right-3"><b>{compare.rightInfo}</b><span>{compare.alt}</span></span>
    </>}
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center rounded-full p-1 bg-black/65 text-white shadow-lg backdrop-blur-md text-xs tabular-nums">
      <button type="button" aria-label="缩小" className="p-2" onClick={()=>zoom(.8)}><Minus size={15}/></button>
      <button type="button" title="双击图片也可复位" aria-label="复位" className="flex gap-2 items-center px-1" onClick={()=>setView(initial)}>
        {Math.round(view.scale*100)}% <Maximize size={13}/>
      </button>
      <button type="button" aria-label="放大" className="p-2" onClick={()=>zoom(1.25)}><Plus size={15}/></button>
    </div>
  </div>;
}
