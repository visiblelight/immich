<script lang="ts">
  import {invalidateAll} from '$app/navigation';
  import {tick, onMount} from 'svelte';
  import MapAdminFrame from '$lib/MapAdminFrame.svelte';
  import CameraDefaults from '$lib/CameraDefaults.svelte';
  import CaptureReviewFields from '$lib/CaptureReviewFields.svelte';
  import CaptureChanges from '$lib/CaptureChanges.svelte';
  import {createCaptureMonitor} from '$lib/capture-monitor';
  import {captureChange, captureTime, confirmedCameraZone, captureIsReading, captureReviewState} from '@gallery/core';
  import type {PageData} from './$types';
  let {data}:{data:PageData}=$props();
  let query=$state(''),filter=$state('review'),page=$state(1),selected=$state<string[]>([]),busy=$state(false),message=$state(''),failed=$state(false);
  let mode=$state<'manual'|'suggestion'|'disable'>('suggestion'),sourceZone=$state('UTC+08:00'),dialog=$state<HTMLDialogElement>();
  type Row=PageData['photos'][number];
  type Change=ReturnType<typeof captureChange>&{assetId:string;filename:string;manualVisits:number};
  let destinations=$state<Record<string,string>>({});
  let preview=$state<Change[]>([]),payload=$state<Record<string,unknown>|null>(null);
  let waiting=$state<string[]>([]),defaultsOpen=$state(false);
  let photoPreview=$state<Row|null>(null),photoDialog=$state<HTMLDialogElement>();
  async function previewPhoto(p:Row){photoPreview=p;await tick();photoDialog!.showModal();}
  let submissionFailures=$state<Record<string,string>>({});
  let refreshFailed=false;
  const stateFor=(p:Row)=>p.capture_status==='stale'&&!captureIsReading(p)&&submissionFailures[p.asset_id]===p.source_signature?'failed':captureReviewState(p);
  const processing=(p:Row)=>stateFor(p)==='updating';
  const canCorrect=(p:Row)=>!!p.evidence&&p.capture_status!=='stale'&&!processing(p);
  const pending=(p:Row)=>stateFor(p)==='review';
  const updating=$derived(data.photos.filter(processing).length);
  const updateFailed=$derived(data.photos.filter(p=>stateFor(p)==='failed').length);
  const labels:Record<string,string>={legacy:'尚未核对',verified:'自动核对',defaulted:'按相机默认时区',confirmed:'已确认',suggested:'待确认建议',unknown:'缺少依据',conflict:'证据冲突',stale:'来源已变化'};
  const visible=$derived(data.photos.filter(p=>(filter==='all'||(filter==='updating'?['updating','failed'].includes(stateFor(p)):filter==='original'?stateFor(p)==='original':stateFor(p)===filter))&&[p.filename,p.model,p.time_zone,p.evidence?.destinationZone].filter(Boolean).join(' ').toLowerCase().includes(query.toLowerCase())));
  const chosen=$derived(data.photos.filter(p=>selected.includes(p.asset_id)));
  const rows=$derived(visible.slice((page-1)*40,page*40));
  $effect(()=>{
    if(dialog?.open)return;
    const allowed=new Set(visible.map(p=>p.asset_id));
    const remaining=selected.filter(id=>allowed.has(id));
    if(remaining.length!==selected.length)selected=remaining;
    const last=Math.max(1,Math.ceil(visible.length/40));
    if(page>last)page=last;
  });
  const clock=(v:string|null|undefined)=>v?v.replace('T',' ').replace(/(?:\.\d+)?Z$/,''):'时间未知';
  function currentCaption(p:Row){
    const photo={takenAt:p.effective_taken_at,localTakenAt:p.effective_local_at,timeZone:p.effective_zone,captureStatus:p.capture_status};
    const zone=['suggested','unknown','conflict','stale'].includes(p.capture_status)?null:p.effective_zone||confirmedCameraZone(photo);
    return captureTime(photo).label+(zone?' · '+zone:'');
  }
  function clearPreview(){preview=[];payload=null;message='';}
  function statusLabel(p:Row){
    const state=stateFor(p);
    if(state==='updating')return '正在更新拍摄时间';
    if(state==='failed')return '更新失败，可重试';
    if(state==='original')return p.capture_status==='recorded'?'沿用 Immich 记录':'保留相机时间';
    return p.capture_status==='legacy'&&p.mode==='disabled'?'已停用':labels[p.capture_status];
  }
  function changeFilter(value:string){filter=value;page=1;selected=[];}
  function toggle(p:Row,checked:boolean){selected=checked?[...selected,p.asset_id]:selected.filter(id=>id!==p.asset_id);}
  function reportFinished(){
    if(!waiting.length)return;
    const active=data.photos.filter(p=>waiting.includes(p.asset_id));
    if(active.some(processing))return;
    const errors=active.filter(p=>stateFor(p)==='failed');
    failed=errors.length>0;
    const reviews=active.filter(pending).length;
    message=errors.length?'部分照片更新失败，请在“更新状态”中重试。':`已更新 ${active.length} 张照片的拍摄时间。${reviews?`${reviews} 张仍需核对，请查看具体原因。`:'无需人工核对，列表已自动更新。'}`;
    waiting=[];
  }
  onMount(()=>{
    const monitor=createCaptureMonitor({
      rows:()=>data.photos,
      blocked:()=>busy||defaultsOpen||!!dialog?.open||!!photoDialog?.open||document.visibilityState!=='visible',
      refresh:invalidateAll,
      enqueue:async assets=>{await api('refresh',{assets});},
      refreshed:()=>{if(refreshFailed){message='连接已恢复，列表已自动更新。';failed=false;refreshFailed=false;}reportFinished();},
      queued:assets=>{waiting=[...new Set([...waiting,...assets])];message='已检测到时间或位置变化，正在更新拍摄时间，无需人工确认。';failed=false;},
      error:(stage,assets)=>{refreshFailed=stage==='refresh';if(stage==='enqueue')for(const id of assets){const p=data.photos.find(p=>p.asset_id===id);if(p)submissionFailures[id]=p.source_signature;}message=stage==='enqueue'?'自动读取暂未提交，请点击“重新读取”重试。':'暂时无法刷新拍摄时间，恢复连接后会自动重试。';failed=true;},
    });
    const check=()=>{void monitor.tick(true);};
    const timer=setInterval(()=>{void monitor.tick();},2500);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('focus',check);
    check();
    return()=>{monitor.stop();clearInterval(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check);};
  });
  async function reread(assets:string[]){
    busy=true;message='';failed=false;
    try{
      await api('refresh',{assets});for(const id of assets)delete submissionFailures[id];waiting=[...new Set([...waiting,...assets])];
      await invalidateAll();selected=[];message='已加入读取队列，完成后页面会自动更新。';reportFinished();
    }catch(e){message=(e as Error).message;failed=true;}finally{busy=false;}
  }
  async function api(action:string,input:Record<string,unknown>){
    const response=await fetch('/api/capture-'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const result=await response.json();if(!response.ok)throw new Error(result.message);return result;
  }
  async function start(next:typeof mode){
    mode=next;clearPreview();
    const zones=[...new Set(chosen.map(p=>p.confirmed_source_zone).filter(Boolean))];
    sourceZone=zones.length===1&&chosen.every(p=>p.confirmed_source_zone===zones[0])?zones[0]!:'UTC+08:00';
    destinations=Object.fromEntries(chosen.map(p=>[p.asset_id,p.capture_status==='confirmed'?p.effective_zone??'':p.evidence?.destinationZone??'']));
    await tick();dialog!.showModal();if(next!=='manual')await check();
  }
  async function check(){
    busy=true;message='';failed=false;preview=[];payload=null;
    try{
      const input={mode,sourceZone,items:chosen.map(p=>({assetId:p.asset_id,version:p.version,correctionVersion:p.correction_version,sourceSignature:p.source_signature,...(mode==='manual'?{destinationZone:destinations[p.asset_id]?.trim()||null}:{})}))};
      const result=await api('preview',input);preview=result.preview;payload=input;
    }catch(e){message=(e as Error).message;failed=true;}finally{busy=false;}
  }
  async function apply(){
    if(!payload)return;busy=true;message='';failed=false;
    try{await api('apply',payload);dialog!.close();selected=[];await invalidateAll();message=mode==='disable'?'已停用所选照片的校正，恢复 Immich 原记录。':'已应用到所选照片，原片和内容关联保持不变。';}
    catch(e){message=(e as Error).message;failed=true;}finally{busy=false;}
  }
</script>

<svelte:head><title>拍摄时间 · Gallery 工作台</title></svelte:head>
<MapAdminFrame active="capture-times" user={data.user} publicOrigin={data.publicOrigin}>
  <section class="map-admin capture-manager">
    <h1>拍摄时间</h1>
    <p>时间或位置变化后自动更新，只有依据不足或冲突时才需人工核对。没有拍摄地点时保留相机时间，校正仅在 Gallery 生效。</p>
    <CameraDefaults cameras={data.cameras} bind:editing={defaultsOpen} />
    <div class="tabs" aria-label="时间核对筛选">
      {#each [['review','待核对'],['updating','更新状态'],['confirmed','已确认'],['original','原始时间'],['legacy','未采集 / 已停用'],['all','全部']] as [id,label]}
        <button class:active={filter===id} onclick={()=>changeFilter(id!)}>{label}{id==='review'?' '+data.photos.filter(pending).length:id==='updating'&&updating+updateFailed?' '+(updating+updateFailed):''}</button>
      {/each}
    </div>
    {#if updating||updateFailed}<div class="notice" role="status">{#if updating}{updating} 张照片正在更新拍摄时间，完成后列表自动更新。{/if}{#if updateFailed} {updateFailed} 张更新失败，可重新读取。{/if}<button class="text-action" onclick={()=>changeFilter('updating')}>查看更新状态</button></div>{/if}
    <div class="controls"><label>查找照片<input aria-label="查找照片" placeholder="文件名、相机或时区" bind:value={query} oninput={()=>{page=1;selected=[];}} /></label><span>{visible.length} 张照片</span></div>
    {#if message&&!dialog?.open}<div class="notice" class:failure={failed} role={failed?'alert':'status'}>{message}{#if !waiting.length&&!failed}<button class="text-action" onclick={()=>changeFilter('all')}>查看全部照片</button>{/if}</div>{/if}
    {#if chosen.length}<div class="selection"><span>已选择 {chosen.length} 张</span><button disabled={busy||chosen.some(captureIsReading)} onclick={()=>reread(chosen.map(p=>p.asset_id))}>重新读取</button><button disabled={busy||chosen.some(p=>!canCorrect(p)||p.analysis?.status!=='suggested')} onclick={()=>start('suggestion')}>核对建议</button><button disabled={busy||chosen.some(p=>!canCorrect(p)||!p.evidence?.clock||p.capture_status==='recorded')} onclick={()=>start('manual')}>确认拍摄时间</button><button class="secondary" disabled={busy||chosen.some(p=>!canCorrect(p))} onclick={()=>start('disable')}>停用校正</button></div>{/if}
    <div class="table-wrap"><table>
      <thead><tr><th><input type="checkbox" aria-label="选择本页照片" checked={rows.length>0&&rows.every(p=>selected.includes(p.asset_id))} onchange={e=>{selected=e.currentTarget.checked?rows.map(p=>p.asset_id):[];}} /></th><th>照片</th><th>当前展示</th><th>建议 / 依据</th></tr></thead>
      <tbody>{#each rows as p(p.asset_id)}<tr>
        <td><input type="checkbox" aria-label={'选择 '+p.filename} checked={selected.includes(p.asset_id)} onchange={e=>toggle(p,e.currentTarget.checked)} /></td>
        <td><button class="photo-thumb" aria-label={'核验照片：'+p.filename} onclick={()=>previewPhoto(p)}><img src={'/media/source/'+p.asset_id+'?variant=thumbnail'} alt="" loading="lazy" /></button><strong>{p.filename}</strong><small>{p.model??'相机未知'}</small>{#if p.public_path}<a href={data.publicOrigin+p.public_path} target="_blank" rel="noreferrer">{p.public_kind==='article'?'在文章中查看照片':'查看照片'} ↗</a>{:else}<a href={'/photos?q='+encodeURIComponent(p.filename)} target="_blank" rel="noreferrer">后台查看 ↗</a><small>尚无公开入口</small>{/if}<small>{statusLabel(p)}</small></td>
        <td><time>{clock(p.effective_local_at)}</time><small>{currentCaption(p)}</small>{#if ['unknown','suggested','conflict'].includes(p.capture_status)}<small>拍摄地时区：{p.destination_candidate??'未知'} · 相机时区未确认</small>{/if}{#if ['verified','confirmed'].includes(p.capture_status)&&!p.effective_zone}<small>拍摄地时区未知，保留相机时间</small>{/if}<details><summary>原始记录</summary><small>Immich 时刻（UTC）：{clock(p.taken_at)}</small><small>Immich 本地字段：{clock(p.local_taken_at)} · {p.time_zone??'未知'}</small><small>{p.evidence?.dateSource==='immich:recorded'?'Immich 记录（UTC）':'相机'}：{clock(p.evidence?.clock)}</small><small>GPS UTC：{clock(p.evidence?.gpsUtc)}</small><small>GPS 定位：{p.evidence?.gpsStatus?['A','Measurement Active','Active'].includes(p.evidence.gpsStatus)?'有效':'无效':'未记录状态'}</small></details></td>
        <td>{#if processing(p)}<p>正在更新拍摄时间，完成后会自动更新列表，无需人工确认。</p>{:else if stateFor(p)==='failed'}<p>本次更新未完成，已有时间记录保留。请重新读取后查看结果。</p>{:else if p.capture_status==='recorded'}<p>{p.analysis?.reason}</p>{:else if stateFor(p)==='original'}<p>未记录拍摄地点，保留相机原始时间，拍摄地时区未知。</p>{:else if p.capture_status==='confirmed'}<p>{p.camera_confirmation_reused?'已复用原来确认的相机时区':'已按你确认的相机时区'} {p.confirmed_source_zone}。{p.effective_zone?'已按拍摄地点换算当地时间。':'拍摄地点未知，保留相机时间。'}</p>{:else if p.analysis}<strong>{p.analysis.status==='suggested'?clock(p.analysis.localTakenAt):''}</strong><small>{p.analysis.status==='suggested'?p.analysis.timeZone??'地点时区未知':''}</small><p>{p.analysis.reason}</p>{#if p.analysis.gpsDifferenceSeconds!==null}<small>相机与 GPS 校验差：{p.analysis.gpsDifferenceSeconds.toFixed(1)} 秒</small>{/if}{:else}<p>尚未读取时间信息，可点击重新读取。</p>{/if}
          <div class="read-state"><button class="text-action" disabled={busy||captureIsReading(p)} onclick={()=>reread([p.asset_id])}>{captureIsReading(p)?p.refresh_state==='queued'?'等待读取…':'正在读取…':p.refresh_state==='failed'||p.refresh_expired?'重试读取':'重新读取'}</button>
          <span role="status">{#if p.refresh_expired}读取暂未完成，可以重试。{:else if p.refresh_state==='failed'}{p.refresh_error}{:else if processing(p)}完成后自动更新{:else if p.refresh_state==='completed'&&p.refresh_finished_at}已读取 · {new Date(p.refresh_finished_at).toLocaleTimeString('zh-CN',{hourCycle:'h23'})}{/if}</span></div>
        </td>
      </tr>{/each}</tbody>
    </table>{#if rows.length===0}<p class="empty">{filter==='review'?'目前没有需要人工核对的照片。':filter==='updating'?'拍摄时间更新已完成。':'没有符合条件的照片。'}</p>{/if}</div>
    {#if visible.length>40}<div class="pagination"><button disabled={page===1} onclick={()=>{page--;selected=[];}}>上一页</button><span>{page} / {Math.ceil(visible.length/40)}</span><button disabled={page*40>=visible.length} onclick={()=>{page++;selected=[];}}>下一页</button></div>{/if}
  </section>
</MapAdminFrame>
<dialog bind:this={dialog} aria-labelledby="capture-review-title" oncancel={e=>{if(busy)e.preventDefault();}}>
  <div class="review"><h2 id="capture-review-title">{mode==='disable'?'停用时间校正':'确认拍摄时间'}</h2>
    <p>{mode==='disable'?'以下照片将恢复 Immich 的原时间显示。':'先核对前后变化，再应用到明确选中的照片。相机时间的秒数保持不变。'}</p>
    {#if mode==='manual'}<CaptureReviewFields photos={chosen} bind:sourceZone bind:destinations disabled={busy} onchange={clearPreview} /><button disabled={busy} onclick={check}>预览变化</button>{/if}
    {#if message}<p role="alert" class="failure">{message}</p>{/if}
    {#if busy&&!preview.length}<p role="status">正在核对…</p>{/if}
    <CaptureChanges changes={preview} />
    <div class="dialog-actions"><button disabled={busy} onclick={()=>dialog!.close()}>取消</button><button class="primary" disabled={busy||!payload||!preview.length} onclick={apply}>{busy?'处理中…':mode==='disable'?'确认停用':'确认应用'}</button></div>
  </div>
</dialog>
<dialog class="photo-verification" bind:this={photoDialog} aria-label="核验照片" onclose={()=>photoPreview=null}>
  {#if photoPreview}<header><strong>{photoPreview.filename}</strong><button onclick={()=>photoDialog!.close()} aria-label="关闭照片">关闭</button></header>
  <img src={'/media/source/'+photoPreview.asset_id+'?variant=preview'} alt={photoPreview.filename} />{/if}
</dialog>
<style>
  .photo-thumb{display:block;border:0;background:#eff2eb;padding:0;margin-bottom:10px;cursor:zoom-in;border-radius:5px;overflow:hidden;width:132px;height:88px}.photo-thumb img{width:100%;height:100%;object-fit:contain}.photo-verification{width:min(1100px,calc(100vw - 32px));max-height:92dvh;background:#152019;color:white}.photo-verification header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px}.photo-verification header strong{overflow-wrap:anywhere}.photo-verification header button{background:transparent;border:1px solid #7b8676;color:white;border-radius:5px;padding:7px 14px}.photo-verification>img{display:block;width:100%;max-height:calc(92dvh - 76px);object-fit:contain}

  .read-state{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:16px}.read-state span{font-size:12px;color:#7b8676}.text-action{border:0!important;background:transparent!important;padding:4px 0!important;color:#36593e!important;cursor:pointer;font-size:13px;white-space:nowrap}.text-action:disabled{opacity:.55;cursor:default}.notice .text-action{margin-left:16px}
  .capture-manager{max-width:1500px}.tabs{display:flex;flex-wrap:wrap;gap:4px;background:#eff2eb;border-radius:7px;padding:4px;width:fit-content;margin:28px 0}.tabs button{background:transparent;color:#62725a}.tabs button.active{background:white;color:#31553d;box-shadow:0 1px 4px #0000000d}.controls,.selection,.pagination{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:20px 0}.controls label{display:flex;gap:12px;align-items:center}.controls input{width:300px}.controls span{color:#7a8575;font-size:13px}.selection{position:sticky;top:0;z-index:3;background:#f8faf5;padding:12px}.selection .secondary{background:white;color:#36593e;border:1px solid #d5ded1}.table-wrap{overflow-x:auto;border:1px solid #e0e5dc;border-radius:8px;background:white}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:20px 16px;border-bottom:1px solid #e4e8e1;vertical-align:top}th{background:#f5f7f2;color:#7a8575;font-weight:500}td:first-child,th:first-child{width:24px}td:nth-child(2){min-width:200px}td:nth-child(3){min-width:230px}small{display:block;color:#7b8676;font-size:12px;margin-top:7px}td a{display:block;margin-top:8px;color:#36593e}td p{margin:6px 0}time{white-space:nowrap}details{margin-top:12px}summary{cursor:pointer;color:#6c7867}.empty{padding:24px}.pagination{justify-content:center}.failure{color:#9b3c2c!important;background:#fff1eb!important;padding:12px;border-radius:6px}dialog{border:1px solid #dce3d6;border-radius:12px;padding:0;width:min(760px,calc(100vw - 32px));max-height:85dvh;color:#2d352d;background:#fafbf8}dialog::backdrop{background:#13201666}.review{padding:28px}.review p{font-size:13px;line-height:1.7;color:#737f6c}.review button{padding:10px 18px;border:1px solid #d5ded1;border-radius:5px;background:white;color:#31553d;cursor:pointer}.review button:disabled{opacity:.5;cursor:default}.review .primary{background:#36593e;color:white}.dialog-actions{display:flex;justify-content:flex-end;gap:12px;position:sticky;bottom:-28px;background:#fafbf8;padding:18px 0 0}@media(max-width:600px){.controls input{width:200px}.review{padding:20px}}
</style>
