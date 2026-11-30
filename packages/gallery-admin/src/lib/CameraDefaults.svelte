<script lang="ts">
  import {invalidateAll} from '$app/navigation';
  type Camera={key:string;model:string;count:number;zone:string|null;version:string};
  type Result={token:string;total:number;changed:number;protected:number;preview:{assetId:string;filename:string;before:string|null;after:string|null;zone:string|null;status:string;reason:string}[]};
  let {cameras,editing=$bindable(false),send=async(action:string,input:Record<string,unknown>)=>{
    const response=await fetch('/api/camera-timezone-'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const result=await response.json();if(!response.ok)throw new Error(result.message);return result as Result;
  },saved=()=>invalidateAll()}:{cameras:Camera[];editing?:boolean;send?:(action:string,input:Record<string,unknown>)=>Promise<Result>;saved?:()=>Promise<void>}=$props();
  let key=$state(''),zone=$state('UTC+08:00'),enabled=$state(true),busy=$state(false),message=$state(''),result=$state<Result|null>(null),payload=$state<Record<string,unknown>|null>(null);
  const selected=$derived(cameras.find(c=>c.key===key));
  function choose(){const c=cameras.find(c=>c.key===key);zone=c?.zone??'UTC+08:00';enabled=true;clear();}
  function clear(){result=null;payload=null;message='';}
  const clock=(value:string|null)=>value?.replace('T',' ').replace(/\.\d+Z$/,'')??'未知';
  async function preview(){busy=true;clear();try{const input={cameraKey:key,sourceZone:enabled?zone.trim():null,version:selected?.version};result=await send('preview',input);payload={...input,token:result.token};}catch(e){message=(e as Error).message;}finally{busy=false;}}
  async function apply(){if(!payload)return;busy=true;try{await send('apply',payload);result=null;payload=null;await saved();message=enabled?'已保存。此机身缺少明确时间证据的照片将使用这个默认时区。':'已停用默认时区，已有人工确认保留。';}catch(e){message=(e as Error).message;result=null;payload=null;}finally{busy=false;}}
</script>
<details class="camera-defaults" bind:open={editing}>
  <summary>相机默认时区</summary>
  <p>为相机设置一次常用时区。只有缺少明确 EXIF 偏移和 GPS 时间的照片才使用默认值；逐张确认过的时间保持不变。</p>
  {#if cameras.length}
    <label>相机<select bind:value={key} onchange={choose} disabled={busy}><option value="">选择机身</option>{#each cameras as camera,i}<option value={camera.key}>{camera.model} · 机身 {i+1} · {camera.count} 张</option>{/each}</select></label>
    {#if selected}
      <p class="current">当前：{selected.zone??'未设置'}</p>
      <label class="toggle"><input type="checkbox" bind:checked={enabled} onchange={clear} disabled={busy} />使用默认时区</label>
      {#if enabled}<label>相机钟表使用的时区<input bind:value={zone} oninput={clear} disabled={busy} placeholder="UTC+08:00 或 Asia/Shanghai" /></label>{/if}
      <button disabled={busy||!key} onclick={preview}>{busy?'处理中…':'预览影响'}</button>
    {/if}
    {#if result}<div class="impact" role="status"><p>{result.changed} 张照片的解释将更新，{result.protected} 张已有人工决定保持不变。</p>
      {#each result.preview.slice(0,12) as row}<div class="change"><strong>{row.filename}</strong><span>{clock(row.before)} → {clock(row.after)}</span><small>{row.reason}</small></div>{/each}
      {#if result.preview.length>12}<p>另有 {result.preview.length-12} 张同机身照片；保存后可在列表查看。</p>{/if}
      <div class="actions"><button class="secondary" onclick={clear} disabled={busy}>取消</button><button onclick={apply} disabled={busy}>确认{enabled?'保存':'停用'}</button></div>
    </div>{/if}
  {:else}<p>尚未识别到机身信息，请先重新读取照片。无法识别机身的照片仍可单独确认拍摄时间。</p>{/if}
  {#if message}<p role="status">{message}</p>{/if}
</details>
<style>
.camera-defaults{border:1px solid #dfe5db;border-radius:8px;padding:18px 22px;margin:24px 0;background:#f7f9f4;max-width:920px}summary{cursor:pointer;color:#36593e;font-weight:600}p,small{font-size:13px;line-height:1.7;color:#70806b}label{display:flex;gap:12px;align-items:center;margin:14px 0;font-size:14px}input:not([type=checkbox]),select{border:1px solid #d3ddcf;background:white;border-radius:5px;padding:10px 12px;color:#303930;min-width:250px;max-width:100%}input[type=checkbox]{accent-color:#36593e}.current{margin:8px 0}.toggle{font-size:13px}button{border:0;border-radius:5px;background:#36593e;color:white;padding:10px 18px;cursor:pointer}button:disabled{opacity:.5;cursor:default}.secondary{background:white;color:#36593e;border:1px solid #d3ddcf}.impact{margin-top:18px}.change{display:grid;gap:6px;padding:12px 0;border-top:1px solid #dfe5db;font-size:13px}.actions{display:flex;gap:12px;margin-top:18px}@media(max-width:600px){label{align-items:stretch;flex-direction:column}.toggle{flex-direction:row}input:not([type=checkbox]),select{min-width:0}.camera-defaults{padding:16px}}
</style>
