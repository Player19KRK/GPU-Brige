import type { Photo, Analysis, SheetRequest, Sheet } from './sheets';

import { planSheet } from './sheetLayout';

// 纯色背景看色差，渐变背景看相邻像素的轮廓。外接框留出阴影和细边空间。
function measure(image: ImageBitmap, trim: boolean) {
  const scale = Math.min(1, 360 / Math.max(image.width, image.height));
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const ctx = new OffscreenCanvas(w, h).getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
  const background = [0,1,2].map(c => edge.map(i => pixels[i*4+c]).sort((a,b) => a-b)[edge.length >> 1]);
  const distance = (i: number) => Math.max(Math.abs(pixels[i*4]-background[0]),
    Math.abs(pixels[i*4+1]-background[1]), Math.abs(pixels[i*4+2]-background[2]));
  const noise = edge.map(distance).sort((a,b) => a-b)[Math.floor(edge.length * .86)];
  const tolerance = Math.max(9, noise + 5);
  const contrast = (p: number, q: number) => Math.max(
    Math.abs(pixels[p*4]-pixels[q*4]), Math.abs(pixels[p*4+1]-pixels[q*4+1]),
    Math.abs(pixels[p*4+2]-pixels[q*4+2]));
  const gradient = noise >= 12;
  const rows = new Uint16Array(h), cols = new Uint16Array(w);
  const colors = Array<number>(216).fill(0);
  let total = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y*w + x;
      if (gradient) {
        const dx = contrast(i-Math.min(x,2), i+Math.min(w-1-x,2));
        const dy = contrast(i-w*Math.min(y,2), i+w*Math.min(h-1-y,2));
        if (Math.max(dx,dy) < 14) continue;
      } else if (distance(i) <= tolerance) continue;
      rows[y]++;
      cols[x]++;
      colors[Math.floor(pixels[i*4]/43)*36 + Math.floor(pixels[i*4+1]/43)*6 + Math.floor(pixels[i*4+2]/43)]++;
      total++;
    }
  }
  const span = (line: Uint16Array, limit: number) => {
    const start = line.findIndex(n => n >= limit);
    let end = line.length;
    while (end && line[end-1] < limit) end--;
    const pad = Math.ceil((end-start)*.04) + 2;
    if (start < 0 || end-start < 6) return [0, line.length];
    return [Math.max(0,start-pad),Math.min(line.length,end+pad)];
  };
  const [l,r] = span(cols, Math.ceil(h*.006)), [t,b] = span(rows, Math.ceil(w*.006));
  const area = (r-l)*(b-t)/(w*h);
  const crop = trim && total > w*h*.005 && area < .95 && (!gradient || area > .18);
  const box = crop ? { x:l/w, y:t/h, w:(r-l)/w, h:(b-t)/h } : {x:0,y:0,w:1,h:1};
  return { box, colors: colors.map(v => v/Math.max(1,total)) };
}

async function read(photo: Photo, thumbnail = false) {
  const src = thumbnail ? photo.thumb : photo.url;
  if (photo.file) return photo.file;
  const res = await fetch(new URL(src, self.location.origin));
  if (!res.ok) throw new Error(photo.name + ' 读取失败 (' + res.status + ')');
  return res.blob();
}

async function analyse(photos: Photo[]): Promise<Analysis[]> {
  const results: Analysis[] = [];
  for (let i=0;i<photos.length;i+=4) {
    const files=await Promise.all(photos.slice(i,i+4).map(photo=>read(photo,true)));
    for(const file of files){
      const bmp = await createImageBitmap(file);
      const { colors, box } = measure(bmp, true);
      results.push({ colors, box, fullRatio: bmp.width / bmp.height, ratio: bmp.width * box.w / (bmp.height * box.h) });
      bmp.close();
      self.postMessage({ progress: results.length });
    }
  }
  return results;
}

async function compose(photos: Photo[], trim: boolean): Promise<Sheet> {
  const tiles = [];
  for (const photo of photos) {
    const file = await read(photo);
    const bmp = await createImageBitmap(file);
    const { box } = measure(bmp, trim);
    const ratio = bmp.width * box.w / (bmp.height * box.h);
    tiles.push({ file, box, ratio });
    bmp.close();
  }
  const plan = planSheet(tiles);
  const {width,height} = plan;
  const canvas = new OffscreenCanvas(width,height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,width,height);
  ctx.imageSmoothingQuality = 'high';
  for (const [i,tile] of tiles.entries()) {
    const img = await createImageBitmap(tile.file);
    const src = tile.box, dest = plan.tiles[i].frame;
    const w = src.w*img.width, h = src.h*img.height;
    const k = Math.min(dest.w/w,dest.h/h);
    ctx.drawImage(img, src.x*img.width,src.y*img.height,w,h,
      dest.x+(dest.w-w*k)/2,dest.y+(dest.h-h*k)/2,w*k,h*k);
    img.close();
  }
  const blob = await canvas.convertToBlob({type:'image/jpeg', quality:.96});
  return { blob, plan, width, height, cropped:tiles.filter(({box}) => box.w*box.h < 1).length };
}

self.onmessage = ({data}: MessageEvent<SheetRequest>) => {
  const task = data.action === 'analyse' ? analyse(data.photos) : compose(data.photos, data.trim);
  task.then(result => self.postMessage({result}), error => self.postMessage({error:error.message}));
};
