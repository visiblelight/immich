import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createCountryLocator,type BoundaryData} from './countries.server.ts';
import type {Place} from './places.server.ts';

/** Convert a transient WGS84 lookup point to the boundary dataset's GCJ-02 coordinates. */
export function wgs84ToGcj02(lng:number,lat:number):[number,number] {
  const x=lng-105,y=lat-35,pi=Math.PI;
  let dlat=-100+2*x+3*y+0.2*y*y+0.1*x*y+0.2*Math.sqrt(Math.abs(x));
  dlat+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
  dlat+=(20*Math.sin(y*pi)+40*Math.sin(y*pi/3))*2/3;
  dlat+=(160*Math.sin(y*pi/12)+320*Math.sin(y*pi/30))*2/3;
  let dlng=300+x+2*y+0.1*x*x+0.1*x*y+0.1*Math.sqrt(Math.abs(x));
  dlng+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
  dlng+=(20*Math.sin(x*pi)+40*Math.sin(x*pi/3))*2/3;
  dlng+=(150*Math.sin(x*pi/12)+300*Math.sin(x*pi/30))*2/3;
  const rad=lat*pi/180,magic=1-0.006693421622965943*Math.sin(rad)**2,sqrt=Math.sqrt(magic);
  return [lng+dlng*180/(6378245/sqrt*Math.cos(rad)*pi),lat+dlat*180/(6378245*(1-0.006693421622965943)/(magic*sqrt)*pi)];
}
let cached:Promise<{places:Place[];locate:(lng:number,lat:number,province:string)=>string|null}>|undefined;
export const chinaDivisions=()=>cached??=(async()=>{
  const raw=JSON.parse(await readFile(new URL('../data/china-divisions/index.json',import.meta.url),'utf8')) as {places:Place[];sha256:Record<string,string>};
  const cache=new Map<string,ReturnType<typeof createCountryLocator>>();
  return {places:raw.places.map(p=>({...p,english:p.name,aliases:[]})),locate:(lng:number,lat:number,province:string)=>{
    if(!Number.isFinite(lng)||!Number.isFinite(lat)||lng<73||lng>135||lat<18||lat>54)return null;
    const code=province.replace(/^CN-/, '');
    if(!Object.hasOwn(raw.sha256,code))return null;
    let lookup=cache.get(code);
    if(!lookup){
      const bytes=readFileSync(new URL('../data/china-divisions/'+code+'.json.gz',import.meta.url));
      if(createHash('sha256').update(bytes).digest('hex')!==raw.sha256[code])throw new Error('Administrative boundaries checksum mismatch');
      lookup=createCountryLocator(JSON.parse(gunzipSync(bytes).toString()) as BoundaryData);
      if(cache.size>=3)cache.delete(cache.keys().next().value!);
      cache.set(code,lookup);
    }
    const [x,y]=wgs84ToGcj02(lng,lat),id=lookup(x,y);
    if(!id)return null;
    // A narrow uncertain strip absorbs simplification and coordinate-transform error.
    for(const dx of [-0.0003,0.0003])for(const dy of [-0.0003,0.0003])if(lookup(x+dx,y+dy)!==id)return null;
    return id;
  }};
})();
