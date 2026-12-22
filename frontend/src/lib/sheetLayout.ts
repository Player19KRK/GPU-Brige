export type Box = { x: number; y: number; w: number; h: number };
export type Geometry = { box: Box; ratio: number };
export type SheetPlan = ReturnType<typeof planSheet>;

export function planSheet(tiles: Geometry[]) {
  const {width,height,rects} = layout(tiles.map(({ratio})=>Math.max(.25,Math.min(4,ratio))));
  return {width,height,tiles:tiles.map(({box},i)=>({crop:box,frame:rects[i]}))};
}

// 枚举保持顺序的分行方式，优先让各视角大小相近，避免过长的拼图。
function layout(ratios: number[]) {
  let best: number[][] = [], cost = Infinity;
  for (let split = 0; split < 1 << (ratios.length-1); split++) {
    const lines: number[][] = [[]];
    ratios.forEach((ratio,i) => {
      if (i && (split & (1 << (i-1)))) lines.push([]);
      lines[lines.length-1].push(ratio);
    });
    const heights = lines.map(line => 1 / line.reduce((a,b)=>a+b,0));
    const aspect = 1 / heights.reduce((a,b)=>a+b,0);
    const score = Math.abs(Math.log(aspect / 1.5)) + 1.4*Math.log(Math.max(...heights)/Math.min(...heights))
      + (ratios.length <= 3 && lines.length > 1 ? .48 : 0);
    if (score < cost) { best = lines; cost = score; }
  }
  const heights = best.map(line => 1 / line.reduce((a,b)=>a+b,0));
  const height = heights.reduce((a,b)=>a+b,0);
  const gap = 6;
  const width = Math.floor(Math.min(1920,(1080-gap*(best.length-1))/height));
  const rects: Box[] = [];
  let y = 0;
  best.forEach((line, row) => {
    const h = Math.floor((width - gap*(line.length-1))*heights[row]);
    let x = 0;
    line.forEach((ratio,i) => {
      const w = i === line.length-1 ? width-x : Math.round(h*ratio);
      rects.push({x,y,w,h});
      x += w+gap;
    });
    y += h+gap;
  });
  return {width, height:y-gap, rects};
}
