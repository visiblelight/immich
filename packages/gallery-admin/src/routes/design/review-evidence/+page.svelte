<script lang="ts">
  import {ArticlePage} from '@gallery/ui';
  import type {PageData} from './$types';
  let {data}:{data:PageData}=$props();

  const clock=(v:string|null|undefined)=>v?.replace('T',' ').replace(/\.\d+Z$/,'')??'未知';
  const status=(s:string)=>s==='verified'?'已自动换算':s==='recorded'?'沿用 Immich 记录':'仍需确认相机时区';
</script>
<svelte:head><title>地点与时间核验 · 本地验收</title></svelte:head>
{#if data.articleView}
  <div class="notice"><a href="/design/review-evidence" data-sveltekit-reload>← 返回核验结果</a>真实文章只读副本 · 图片使用已公开的前台地址</div>
  <ArticlePage site={{name:'光与远方 · 本地验收'}} article={data.article}/>
{:else}
  <main>
    <h1>地点与时间核验</h1>
    <p>使用生产照片只读采集的证据，在本地运行新规则。以下结果尚未应用到生产图库。</p>
    <section><h2>地点 · 2 张自动识别</h2>{#each data.places as place}<div class="place"><strong>{place.filename}</strong><span>{place.after.join(' › ')}</span></div>{/each}</section>
    <section><h2>拍摄时间</h2><p>13 张自动换算，1 张沿用 Immich 记录，2 张仍缺少相机时区依据。</p>
      <div class="table"><table><thead><tr><th>照片</th><th>处理结果</th><th>显示时间</th></tr></thead><tbody>
      {#each data.rows as row}<tr><td><strong>{row.filename}</strong>{#if row.filename.startsWith('DJI_')}<a href={'?view=article#photo-'+data.targetPhotoId} data-sveltekit-reload>核验这张照片 ↗</a>{/if}</td><td>{status(row.after)}</td><td>{clock(row.result?.localTakenAt)}<small>{row.result?.timeZone??'相机时区未确认'}</small></td></tr>{/each}
      </tbody></table></div>
    </section>
  </main>
{/if}
<style>
  :global(body){margin:0;background:#fafbf8;color:#303930;font-family:system-ui,sans-serif}main{max-width:1160px;margin:44px auto;padding:0 24px}h1{font-size:30px}h2{font-size:19px}p,small{color:#737f6c;font-size:14px;line-height:1.8}section{margin-top:30px}.place{display:flex;justify-content:space-between;gap:20px;border-bottom:1px solid #dfe5db;padding:18px 0;font-size:14px}.table{overflow:auto;border:1px solid #dfe5db;border-radius:8px;background:white}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:17px;border-bottom:1px solid #e4e8e1}th{background:#eff2eb;color:#62725a}small,a{display:block;margin-top:6px}a{color:#36593e}.notice{padding:14px 24px;background:#eff2eb;color:#62725a;font-size:13px}.notice a{display:inline;margin-right:20px}@media(max-width:600px){.place{display:grid}td{min-width:170px}}
</style>
