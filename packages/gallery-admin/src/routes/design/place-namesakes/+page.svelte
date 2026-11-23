<script lang="ts">
  import { Gallery } from '@gallery/ui';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>同名地点识别 · 本地验收</title></svelte:head>
<main>
  <h1>棉花堡 · 地点识别</h1>
  <p>真实公开图库的只读副本，在本地运行新规则。点击照片可核验画面和地点，生产数据尚未改变。</p>
  <nav aria-label="比较版本">
    <a aria-current={data.before ? 'page' : undefined} href="?mode=before" data-sveltekit-reload>修改前</a>
    <a aria-current={!data.before ? 'page' : undefined} href="?mode=after" data-sveltekit-reload>修改后</a>
  </nav>
  <div class="table"><table><thead><tr><th>照片</th><th>修改前</th><th>修改后</th></tr></thead><tbody>
    {#each data.rows as row}<tr><td><a href={'?'+new URLSearchParams({mode:data.before?'before':'after',photo:row.id})} data-sveltekit-reload>{row.filename} ↗</a></td><td>{row.before}</td><td>{row.after}</td></tr>{/each}
  </tbody></table></div>
</main>
{#key data.before + ':' + data.photo}
  <Gallery site={data.site} albums={[data.active]} active={data.active} initialPhotoId={data.photo} preview />
{/key}
<style>
  :global(body){margin:0;background:#fafbf8;color:#303930;font-family:system-ui,sans-serif}
  main{max-width:1200px;margin:36px auto;padding:0 24px}h1{font-size:26px}p{color:#737f6c;line-height:1.7;font-size:14px}
  nav{display:flex;gap:12px;margin:20px 0}nav a{padding:10px 20px;border-radius:6px;background:#eff2eb}nav a[aria-current]{background:#36593e;color:white}
  a{color:#36593e;text-decoration:none}.table{overflow:auto;border:1px solid #dfe5db;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:13px;border-bottom:1px solid #e4e8e1;white-space:nowrap}th{background:#eff2eb}tr:last-child td{border-bottom:0}
</style>
