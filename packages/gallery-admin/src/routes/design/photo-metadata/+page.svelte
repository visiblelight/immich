<script lang="ts">
 import {Gallery} from '@gallery/ui';
 import CameraDefaults from '$lib/CameraDefaults.svelte';
 import {analyzeWithCameraDefault} from '../../../../../gallery-core/src/capture-evidence';
 import type {PageData} from './$types';
 let {data}:{data:PageData}=$props();
 let zone=$state<string|null>(null),version=$state(0),editing=$state(false),showPhoto=$state(false);
 const cameras=$derived([{key:data.evidence.cameraKey!,model:data.model,count:1,zone,version:String(version)}]);
 const result=$derived(analyzeWithCameraDefault(data.evidence,[],zone));
 const album=$derived({...data.active,photos:data.active.photos.map(photo=>photo.id!==data.target?photo:{...photo,
   exif:photo.exif?{...photo.exif,lensModel:data.lens?.resolvedModel??photo.exif.lensModel??null}:null,
   takenAt:result.takenAt??photo.takenAt,localTakenAt:result.localTakenAt,timeZone:result.timeZone??data.evidence.destinationZone,captureStatus:result.status})});
 async function send(action:string,input:Record<string,unknown>){
   const nextZone=input.sourceZone as string|null,next=analyzeWithCameraDefault(data.evidence,[],nextZone);
   if(action==='apply'){zone=nextZone;version++;}
   return {token:'local-preview',total:1,changed:zone===nextZone&&action!=='apply'?0:1,protected:0,
     preview:[{assetId:data.target,filename:data.filename,before:result.localTakenAt,after:next.localTakenAt,zone:next.timeZone,status:next.status,reason:next.reason}]};
 }
</script>
<svelte:head><title>东川照片信息 · 本地验收</title></svelte:head>
<main>
 <h1>照片信息 · 本地验收</h1>
 <p>使用真实公开照片与只读 EXIF 数据。下方相机设置只在此预览页演示，刷新即恢复；生产数据没有改变。</p>
 <div class="findings">
  <div><small>镜头</small><strong>{data.lens?.resolvedModel??data.beforeLens}</strong><p>由原片明确镜头名称消除候选歧义。</p></div>
  <div><small>拍摄位置</small><strong>{data.afterPlace}</strong><p>依据市县行政边界，不依赖附近城镇名称。</p></div>
  <div><small>时间</small><strong>{result.localTakenAt?.replace('T',' ').replace('.000Z','')}</strong><p>{zone?'按相机默认时区 '+zone:'拍摄地 Asia/Shanghai 已知，相机时区未确认。'}</p></div>
 </div>
 <CameraDefaults {cameras} bind:editing {send} saved={async()=>{}} />
 <button class="open-photo" onclick={()=>showPhoto=!showPhoto}>{showPhoto?'收起照片':'打开照片，核验信息栏'}</button>
</main>
{#key zone+':'+showPhoto}
 <Gallery site={data.site} albums={[album]} active={album} initialPhotoId={showPhoto?data.photo:null} preview />
{/key}
<style>
 :global(body){margin:0;background:#fafbf8;color:#303930;font-family:system-ui,sans-serif}main{max-width:1200px;margin:36px auto;padding:0 24px}h1{font-size:26px}p{font-size:14px;color:#737f6c;line-height:1.7}.findings{display:grid;grid-template-columns:repeat(3,1fr);gap:28px;border-block:1px solid #dfe5db;padding:24px 0;margin:24px 0}.findings small{display:block;color:#7b8676;margin-bottom:12px}.findings strong{font-size:16px;font-weight:500;line-height:1.7}.findings p{font-size:12px;margin-bottom:0}.open-photo{padding:12px 22px;color:white;background:#36593e;border:0;border-radius:5px;cursor:pointer}@media(max-width:700px){.findings{grid-template-columns:1fr;gap:20px}}
</style>
