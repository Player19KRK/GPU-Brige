import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';

export function useMarquee(selected:string[], setSelected:(v:string[])=>void, setMode:(v:boolean)=>void) {
  const [rect,setRect]=useState<DOMRect>();
  const gesture=useRef<{x:number;y:number;top:number;keep:string[];moved:boolean;before:string[]}>();
  const [menu,setMenu]=useState<{x:number;y:number}>();
  const clear=()=>{setSelected([]);setMode(false)};
  useEffect(()=>{
    const close=()=>setMenu(undefined);
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape' && !document.querySelector('dialog[open],.zoom-area')){
        if(menu)close();
        else clear();
      }
    };
    window.addEventListener('click',close);
    window.addEventListener('keydown',key);
    return ()=>{window.removeEventListener('click',close);window.removeEventListener('keydown',key)};
  },[menu]);
  const blank=(target:EventTarget)=>!(target as Element).closest('button,input,form,[data-asset],[data-folder]');
  const down=(e:PointerEvent<HTMLDivElement>)=>{
    if(e.button!==0 || e.pointerType!=='mouse' || !blank(e.target))return;
    const el=e.currentTarget;
    if(e.clientX>=el.getBoundingClientRect().left+el.clientWidth)return;
    el.setPointerCapture(e.pointerId);
    gesture.current={x:e.clientX,y:e.clientY,top:el.scrollTop,keep:e.ctrlKey||e.metaKey||e.shiftKey?selected:[],moved:false,before:selected};
  };
  const move=(e:PointerEvent<HTMLDivElement>)=>{
    const g=gesture.current;
    if(!g)return;
    if(!g.moved && Math.hypot(e.clientX-g.x,e.clientY-g.y)<5)return;
    g.moved=true;
    const el=e.currentTarget, box=el.getBoundingClientRect();
    if(e.clientY<box.top+20)el.scrollTop-=15;
    if(e.clientY>box.bottom-20)el.scrollTop+=15;
    const y=g.y+g.top-el.scrollTop;
    const area=new DOMRect(Math.min(g.x,e.clientX),Math.min(y,e.clientY),Math.abs(e.clientX-g.x),Math.abs(e.clientY-y));
    const left=Math.max(box.left,area.left), top=Math.max(box.top,area.top);
    setRect(new DOMRect(left,top,Math.min(box.right,area.right)-left,Math.min(box.bottom,area.bottom)-top));
    const hits=new Set(g.keep);
    for(const card of el.querySelectorAll<HTMLElement>('[data-asset]')){
      const b=card.getBoundingClientRect();
      if(b.left<area.right && b.right>area.left && b.top<area.bottom && b.bottom>area.top)hits.add(card.dataset.asset!);
    }
    setSelected([...hits]);
  };
  const up=()=>{
    if(!gesture.current)return;
    if(gesture.current.moved)setMode(selected.length>0);
    else clear();
    gesture.current=undefined;
    setRect(undefined);
  };
  const cancel=()=>{
    if(gesture.current)setSelected(gesture.current.before);
    gesture.current=undefined;
    setRect(undefined);
  };
  const context=(e:React.MouseEvent)=>{
    if(e.defaultPrevented || !blank(e.target))return;
    e.preventDefault();
    setMenu({x:Math.min(e.clientX,innerWidth-205),y:Math.min(e.clientY,innerHeight-148)});
  };
  return {rect,menu,clear,events:{onPointerDown:down,onPointerMove:move,onPointerUp:up,
    onPointerCancel:cancel,onLostPointerCapture:cancel,onContextMenu:context}};
}
