import {isDeepStrictEqual} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {sql,type Kysely} from 'kysely';
import {ensure,type GalleryUser} from '@gallery/core';
import {analyzeWithCameraDefault,validCaptureZone,type CaptureEvidence,type CaptureResult} from '../../gallery-core/src/capture-evidence.ts';

/** Preview and apply share the same code; a changed inventory invalidates the preview. */
export async function reviewCameraTimezone(db:Kysely<unknown>,user:GalleryUser,input:Record<string,unknown>,apply=false) {
  ensure(typeof input.cameraKey==='string' && /^[a-f0-9]{64}$/.test(input.cameraKey),'请选择已识别的相机。');
  const key=input.cameraKey,zone=input.sourceZone===null?null:String(input.sourceZone??'').trim();
  ensure(zone===null||validCaptureZone(zone),'相机默认时区无效。');
  return db.transaction().execute(async trx=>{
    ensure((await sql`SELECT id FROM gallery."user" WHERE id=${user.id}::uuid AND status='active' AND role='admin' FOR SHARE`.execute(trx)).rows.length,'登录已失效。',401);
    await sql`SELECT id FROM gallery.site WHERE id=1 FOR UPDATE`.execute(trx);
    const previous=(await sql<{source_zone:string|null;version:string}>`SELECT source_zone,version::text FROM gallery.camera_timezone WHERE camera_key=${key}`.execute(trx)).rows[0];
    ensure((previous?.version??'0')===input.version,'相机设置已变化，请刷新后重新预览。',409);
    const all=(await sql<{asset_id:string;has_decision:boolean;filename:string;source_signature:string;fingerprint:string;evidence:CaptureEvidence;analysis:CaptureResult;capture_status:string;local_taken_at:Date|null;taken_at:Date|null;time_zone:string|null}>
      `SELECT s.asset_id,EXISTS(SELECT 1 FROM gallery.capture_correction c WHERE c.asset_id=s.asset_id) AS has_decision,s.filename,s.source_signature,e.fingerprint,e.evidence,e.analysis,s.capture_status,s.local_taken_at,s.taken_at,s.time_zone
       FROM gallery.admin_source_asset s JOIN gallery.photo p ON p.immich_asset_id=s.asset_id
       JOIN gallery.capture_evidence e ON e.asset_id=s.asset_id AND e.source_signature=s.source_signature ORDER BY s.asset_id`.execute(trx)).rows;
    const rows=all.filter(r=>r.evidence.cameraKey===key);
    ensure(rows.length,'没有这台相机的有效照片证据，请先重新读取。');
    const peers=all.map(r=>r.evidence);
    const computed=rows.map(r=>({row:r,analysis:analyzeWithCameraDefault(r.evidence,peers,r.has_decision?null:zone)}));
    const changed=computed.filter(({row:r,analysis:a})=>!r.has_decision && !isDeepStrictEqual(a,r.analysis));
    const token=createHash('sha256').update(JSON.stringify({key,zone,version:input.version,rows:computed.map(({row:r,analysis})=>[r.asset_id,r.source_signature,r.fingerprint,r.analysis,r.capture_status,r.has_decision,r.local_taken_at,r.taken_at,r.time_zone,analysis])})).digest('hex');
    if(apply){
      ensure(input.token===token,'照片或时间依据已变化，请重新预览。',409);
      await sql`INSERT INTO gallery.camera_timezone(camera_key,source_zone,updated_by) VALUES(${key},${zone},${user.id}::uuid)
        ON CONFLICT(camera_key) DO UPDATE SET source_zone=excluded.source_zone,updated_by=excluded.updated_by,version=gallery.camera_timezone.version+1,updated_at=now()`.execute(trx);
      for(const {row,analysis} of computed)
        await sql`UPDATE gallery.capture_evidence SET analysis=${JSON.stringify(analysis)}::jsonb,version=version+1 WHERE asset_id=${row.asset_id}::uuid AND analysis IS DISTINCT FROM ${JSON.stringify(analysis)}::jsonb`.execute(trx);
      await sql`INSERT INTO gallery.audit_event(id,actor_user_id,action,target_type,target_id,details) VALUES(${randomUUID()}::uuid,${user.id}::uuid,'capture.camera-default','camera',${key},${JSON.stringify({before:previous?.source_zone??null,after:zone,affected:changed.map(r=>r.row.asset_id)})}::jsonb)`.execute(trx);
    }
    return {token,total:rows.length,changed:changed.length,protected:rows.filter(r=>r.has_decision).length,
      preview:changed.map(({row:r,analysis:a})=>({assetId:r.asset_id,filename:r.filename,before:r.local_taken_at?.toISOString()??null,after:a.localTakenAt,zone:a.timeZone,status:a.status,reason:a.reason}))};
  });
}
