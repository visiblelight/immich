import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { finishCaptureRefresh, type CaptureJob } from './capture-refresh.server.ts';
import { sql, type Kysely } from 'kysely';
import { captureChange, ensure, uuid, type GalleryUser } from '@gallery/core';
import {resolveLensEvidence} from '../../gallery-core/src/camera-metadata.ts';
import {reuseCameraZone} from '../../gallery-core/src/capture-reuse.ts';
import {
  analyzeCapture,
  analyzeWithCameraDefault,
  captureFingerprintInput,
  correctedCapture,
  validClock,
  validCaptureZone,
  type CaptureEvidence,
  type CaptureResult,
} from '../../gallery-core/src/capture-evidence.ts';

function validateEvidence(raw: unknown): CaptureEvidence {
  ensure(raw && typeof raw === 'object' && !Array.isArray(raw), '时间证据格式无效。');
  const e = raw as CaptureEvidence;
  ensure(e.clock === null || validClock(e.clock), '拍摄时间无效。');
  ensure(
    e.explicitOffset === null ||
      (Number.isInteger(e.explicitOffset) && e.explicitOffset >= -720 && e.explicitOffset <= 840),
    '拍摄偏移无效。',
  );
  ensure(typeof e.dateSource === 'string' && e.dateSource.length <= 100, '日期来源无效。');
  ensure(
    e.destinationZone === null || (typeof e.destinationZone === 'string' && e.destinationZone.length <= 80),
    '地点时区无效。',
  );
  if (e.destinationZone) ensure(validCaptureZone(e.destinationZone), '地点时区无效。');
  ensure(e.gpsUtc === null || validClock(e.gpsUtc), 'GPS 时间无效。');
  ensure(
    e.gpsStatus === null || (typeof e.gpsStatus === 'string' && e.gpsStatus.length <= 50),
    'GPS 状态无效。',
  );
  ensure(
    typeof e.gpsPositionValid === 'boolean' && typeof e.gpsPositionMatches === 'boolean',
    'GPS 证据无效。',
  );
  ensure(e.cameraKey === undefined || /^[0-9a-f]{64}$/.test(e.cameraKey), '相机标识无效。');
  return {
    clock: e.clock,
    explicitOffset: e.explicitOffset,
    dateSource: e.dateSource,
    destinationZone: e.destinationZone,
    gpsUtc: e.gpsUtc,
    gpsStatus: e.gpsStatus,
    gpsPositionValid: e.gpsPositionValid,
    gpsPositionMatches: e.gpsPositionMatches,
    ...(e.cameraKey ? { cameraKey: e.cameraKey } : {}),
  };
}
/** Maintenance import only, no HTTP endpoint. Uses the regular admin role and never reads Immich tables. */
export async function importCaptureEvidence(db: Kysely<unknown>, report: unknown, jobs: CaptureJob[] = []) {
  const r = report as {
    schemaVersion: number;
    photos: { assetId: string; sourceSignature: string; evidence: unknown; lens?: unknown }[];
  };
  ensure(r?.schemaVersion === 1 && Array.isArray(r.photos) && r.photos.length <= 100000, '证据文件无效。');
  const result = { imported: 0, unchanged: 0, stale: 0 };
  const accepted = new Set<string>();
  await db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM gallery.site WHERE id=1 FOR UPDATE`.execute(trx);
    const currentJobs = new Set<string>();
    ensure(jobs.length <= 100, '读取任务过多。');
    for (const job of jobs) {
      const match = await sql`SELECT asset_id FROM gallery.capture_refresh WHERE asset_id=${uuid(job.assetId)}::uuid AND token=${uuid(job.token)}::uuid AND state='reading'`.execute(trx);
      if (match.rows.length) currentJobs.add(job.assetId);
    }
    ensure(new Set(r.photos.map(p => p.assetId)).size === r.photos.length, '证据中不能有重复照片。');
    const sourceRows = (await sql<{asset_id:string;source_signature:string;source_time_signature:string;evidence:CaptureEvidence|null}>
      `SELECT s.asset_id,s.source_signature,gallery.capture_source_signature(s.taken_at,s.local_taken_at,NULL,NULL,NULL) AS source_time_signature,
       CASE WHEN e.source_signature=s.source_signature THEN e.evidence END AS evidence
       FROM gallery.capture_source_asset s JOIN gallery.photo p ON p.immich_asset_id=s.asset_id
       LEFT JOIN gallery.capture_evidence e ON e.asset_id=s.asset_id`.execute(trx)).rows;
    const sources = new Map(sourceRows.map(s => [s.asset_id, s]));
    const cohort = new Map(sourceRows.filter(s => s.evidence).map(s => [s.asset_id, s.evidence!]));
    for (const item of r.photos) {
      const id=uuid(item.assetId);
      if ((!jobs.length || currentJobs.has(id)) && sources.get(id)?.source_signature === item.sourceSignature)
        cohort.set(id, validateEvidence(item.evidence));
    }
    const peers = [...cohort.values()];
    const defaults = new Map((await sql<{camera_key:string;source_zone:string|null}>`SELECT camera_key,source_zone FROM gallery.camera_timezone`.execute(trx)).rows.map(r=>[r.camera_key,r.source_zone]));
    for (const item of r.photos) {
      const id = uuid(item.assetId),
        evidence = validateEvidence(item.evidence);
      if (jobs.length && !currentJobs.has(id)) continue;
      const current = sources.get(id);
      if (!current || current.source_signature !== item.sourceSignature) {
        result.stale++;
        continue;
      }
      const fingerprint = createHash('sha256').update(JSON.stringify(captureFingerprintInput(evidence))).digest('hex');
      const old = (
        await sql<{
          fingerprint: string;
          source_signature: string;
          lens_evidence: ReturnType<typeof resolveLensEvidence>; analysis: CaptureResult; evidence: CaptureEvidence; source_time_signature: string|null;
        }>`SELECT fingerprint,source_signature,analysis,evidence,source_time_signature,lens_evidence FROM gallery.capture_evidence WHERE asset_id=${id}::uuid`.execute(
          trx,
        )
      ).rows[0];

      const lens = item.lens === undefined ? old?.lens_evidence ?? null : resolveLensEvidence(item.lens);
      const correction=(await sql<{source_signature:string;evidence_fingerprint:string;source_zone:string|null;mode:string;resolved:Record<string,unknown>;updated_by:string|null}>
        `SELECT source_signature,evidence_fingerprint,source_zone,mode,resolved,updated_by FROM gallery.capture_correction WHERE asset_id=${id}::uuid`.execute(trx)).rows[0];
      const reused=old && correction?.mode==='confirmed' && correction.source_zone &&
        correction.source_signature===old.source_signature && correction.evidence_fingerprint===old.fingerprint &&
        old.source_time_signature===current.source_time_signature &&
        (correction.source_signature!==current.source_signature || correction.evidence_fingerprint!==fingerprint)
        ? reuseCameraZone(old.evidence,evidence,correction.source_zone) : null;

      const analysis = analyzeWithCameraDefault(evidence, peers, correction ? null : defaults.get(evidence.cameraKey ?? '') ?? null);
      accepted.add(id);
      if (old?.fingerprint === fingerprint && old.source_signature === current.source_signature && isDeepStrictEqual(old.analysis, analysis) && isDeepStrictEqual(old.evidence, evidence) && isDeepStrictEqual(old.lens_evidence, lens)) {
        if(!old.source_time_signature) await sql`UPDATE gallery.capture_evidence SET source_time_signature=${current.source_time_signature} WHERE asset_id=${id}::uuid`.execute(trx);
        result.unchanged++;
        continue;
      }
      await sql`INSERT INTO gallery.capture_evidence(asset_id,source_signature,source_time_signature,fingerprint,evidence,analysis,lens_evidence) VALUES(${id}::uuid,${current.source_signature},${current.source_time_signature},${fingerprint},${JSON.stringify(evidence)}::jsonb,${JSON.stringify(analysis)}::jsonb,${JSON.stringify(lens)}::jsonb)
      ON CONFLICT(asset_id) DO UPDATE SET source_signature=excluded.source_signature,source_time_signature=excluded.source_time_signature,fingerprint=excluded.fingerprint,evidence=excluded.evidence,analysis=excluded.analysis,lens_evidence=excluded.lens_evidence,version=gallery.capture_evidence.version+1,collected_at=now()`.execute(
        trx,
      );
      await sql`INSERT INTO gallery.audit_event(id,action,target_type,target_id,details) VALUES(${randomUUID()}::uuid,'capture.collect','photo',${id},${JSON.stringify({ fingerprint, previous: old?.fingerprint ?? null, status: analysis.status })}::jsonb)`.execute(
        trx,
      );
      if(reused && correction) {
        const resolved={...reused,cameraConfirmationReused:true};
        await sql`UPDATE gallery.capture_correction SET source_signature=${current.source_signature},evidence_fingerprint=${fingerprint},
          resolved=${JSON.stringify(resolved)}::jsonb,version=version+1,updated_at=now() WHERE asset_id=${id}::uuid`.execute(trx);
        await sql`INSERT INTO gallery.audit_event(id,action,target_type,target_id,details) VALUES(${randomUUID()}::uuid,'capture.reuse-camera-zone','photo',${id},
          ${JSON.stringify({sourceZone:correction.source_zone,confirmedBy:correction.updated_by,previousEvidence:old!.fingerprint,evidence:fingerprint,before:correction.resolved,after:resolved})}::jsonb)`.execute(trx);
      }
      result.imported++;
    }
    await finishCaptureRefresh(trx, jobs, accepted, '未能读取最新时间信息，或来源再次变化，请重新读取。');
  });
  return result;
}
export async function adminCaptureTimes(db: Kysely<unknown>) {
  const rows = (
    await sql<{
      asset_id: string;
      filename: string;
      model: string | null;
      source_signature: string;
      taken_at: Date | null;
      local_taken_at: Date | null;
      time_zone: string | null;
      effective_taken_at: Date | null;
      effective_local_at: Date | null;
      effective_zone: string | null;
      capture_status: string;
      evidence: CaptureEvidence | null;
      analysis: CaptureResult | null;
      fingerprint: string | null;
      version: string | null;
      correction_version: string | null;
      mode: string | null;
      correction_source_zone: string | null;
      camera_confirmation_reused: boolean;
      latitude: number | null;
      longitude: number | null;
      collected_at: Date | null;
      album_slug: string | null;
      photo_id: string | null;
      public_path: string | null;
      public_kind: string | null;
      manual_visits: number;
      refresh_state: string | null;
      refresh_error: string | null;
      refresh_finished_at: Date | null;
      refresh_expired: boolean;
    }>`WITH manual_visits AS MATERIALIZED (
      SELECT asset_id,count(*)::int AS total FROM (
        SELECT asset_id FROM gallery.visit_override_asset
        UNION ALL SELECT asset_id FROM gallery.region_visit_override_asset
      ) members GROUP BY asset_id
    ), public_links AS MATERIALIZED (
      SELECT DISTINCT ON(asset_id) asset_id,album_slug,photo_id,public_path,public_kind FROM (
        SELECT asset_id,album_slug,photo_id,'/albums/'||album_slug||'?photo='||photo_id::text AS public_path,'album'::text AS public_kind,0 AS priority
        FROM gallery.published_photo
        UNION ALL
        SELECT p.asset_id,NULL,p.photo_id,'/records/'||a.slug||'#photo-'||p.photo_id::text,'article',1
        FROM gallery.published_article_photo p JOIN gallery.published_article a ON a.id=p.article_id
      ) candidates ORDER BY asset_id,priority,public_path
    )
    SELECT r.asset_id,r.filename,r.model,r.source_signature,r.taken_at,r.local_taken_at,r.time_zone,r.latitude,r.longitude,s.taken_at AS effective_taken_at,s.local_taken_at AS effective_local_at,s.time_zone AS effective_zone,s.capture_status,
    e.evidence,e.analysis,e.fingerprint,e.version::text,c.version::text AS correction_version,c.mode,c.source_zone AS correction_source_zone,coalesce(s.capture_status='confirmed' AND c.resolved->>'cameraConfirmationReused'='true',false) AS camera_confirmation_reused,e.collected_at,
    job.state AS refresh_state,job.error AS refresh_error,job.finished_at AS refresh_finished_at,
    coalesce((job.state='queued' AND job.requested_at<now()-interval '2 minutes') OR (job.state='reading' AND job.started_at<now()-interval '15 minutes'),false) AS refresh_expired,
    link.album_slug,link.photo_id,link.public_path,link.public_kind,coalesce(visits.total,0) AS manual_visits
    FROM gallery.capture_source_asset r JOIN gallery.photo p ON p.immich_asset_id=r.asset_id JOIN gallery.admin_source_asset s ON s.asset_id=r.asset_id
    LEFT JOIN gallery.capture_evidence e ON e.asset_id=r.asset_id LEFT JOIN gallery.capture_correction c ON c.asset_id=r.asset_id
    LEFT JOIN gallery.capture_refresh job ON job.asset_id=r.asset_id
      AND NOT coalesce(job.state='failed' AND e.source_signature=r.source_signature AND e.collected_at>job.finished_at,false)
    LEFT JOIN public_links link ON link.asset_id=r.asset_id
    LEFT JOIN manual_visits visits ON visits.asset_id=r.asset_id
    ORDER BY r.local_taken_at DESC NULLS LAST,r.asset_id`.execute(db)
  ).rows;
  const defaults=(await sql<{camera_key:string;source_zone:string|null;version:string}>`SELECT camera_key,source_zone,version::text FROM gallery.camera_timezone`.execute(db)).rows;
  const cameras=[...new Set(rows.map(r=>r.evidence?.cameraKey).filter((k):k is string=>!!k))].map(key=>({key,model:rows.find(r=>r.evidence?.cameraKey===key)?.model??'相机',count:rows.filter(r=>r.evidence?.cameraKey===key).length,zone:defaults.find(d=>d.camera_key===key)?.source_zone??null,version:defaults.find(d=>d.camera_key===key)?.version??'0'}));
  return {
    cameras,
    photos: rows.map(({latitude, longitude, correction_source_zone, ...r}) => ({
      ...r,
      has_location: latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude !== 0 || longitude !== 0),
      // Immich's location zone is only a candidate, never trusted as the camera offset.
      destination_candidate: r.evidence?.destinationZone ?? (
        latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 &&
        (latitude !== 0 || longitude !== 0) && r.time_zone?.includes('/') && validCaptureZone(r.time_zone) ? r.time_zone : null
      ),
      destination_candidate_source: r.evidence?.destinationZone ? '已核对的位置' : 'Immich 地点记录（需确认）',
      confirmed_source_zone: r.capture_status === 'confirmed' ? correction_source_zone : ['verified','defaulted'].includes(r.capture_status) ? r.analysis?.sourceZone ?? null : null,
      taken_at: r.taken_at?.toISOString() ?? null,
      local_taken_at: r.local_taken_at?.toISOString() ?? null,
      effective_taken_at: r.effective_taken_at?.toISOString() ?? null,
      effective_local_at: r.effective_local_at?.toISOString() ?? null,
      collected_at: r.collected_at?.toISOString() ?? null,
      refresh_finished_at: r.refresh_finished_at?.toISOString() ?? null,
      version: r.version ?? '0',
      correction_version: r.correction_version ?? '0',
    })),
  };
}
export async function reviewCaptureTimes(
  db: Kysely<unknown>,
  user: GalleryUser,
  input: Record<string, unknown>,
  apply = false,
) {
  ensure(user?.id, '请先登录。', 401);
  const items = input.items as {
    assetId: string;
    version: string;
    correctionVersion: string;
    sourceSignature: string;
    destinationZone?: string | null;
  }[];
  ensure(Array.isArray(items) && items.length > 0 && items.length <= 100, '请选择 1–100 张照片。');
  ensure(new Set(items.map((i) => i.assetId)).size === items.length, '不能重复选择照片。');
  const mode = input.mode === 'disable' ? 'disable' : input.mode === 'suggestion' ? 'suggestion' : 'manual';
  const sourceZone = typeof input.sourceZone === 'string' ? input.sourceZone.trim() : '';
  ensure(mode !== 'manual' || (sourceZone.length > 0 && sourceZone.length <= 80), '请填写相机采用的时区。');
  return db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM gallery.site WHERE id=1 FOR UPDATE`.execute(trx);
    const current = await adminCaptureTimes(trx),
      preview = [];
    for (const item of items) {
      const id = uuid(item.assetId),
        row = current.photos.find((p) => p.asset_id === id);
      ensure(row, '照片已不在当前允许来源中。', 404);
      ensure(
        row.version === item.version &&
          row.correction_version === item.correctionVersion &&
          row.source_signature === item.sourceSignature,
        '照片或时间证据已变化，请刷新后重新核对。',
        409,
      );
      ensure(
        row.evidence && row.fingerprint && row.capture_status !== 'stale',
        '请先采集最新时间证据。',
        409,
      );
      ensure(mode === 'disable' || row.evidence.dateSource !== 'immich:recorded', '该照片沿用 Immich 记录时间，没有相机钟表可供时区校正。');
      const zone = mode === 'suggestion' ? row.analysis?.sourceZone : sourceZone;
      ensure(mode !== 'suggestion' || row.analysis?.status === 'suggested', '这张照片没有可以确认的建议。');
      ensure(mode === 'disable' || zone, '缺少可确认的相机时区。');
      let resolved: ReturnType<typeof correctedCapture> | null = null;
      // Omitted fields preserve old clients' behavior. Explicit null confirms only the camera clock.
      const destinationZone = mode === 'manual' && item.destinationZone !== undefined
        ? item.destinationZone : row.evidence.destinationZone;
      ensure(mode === 'disable' || destinationZone === null || validCaptureZone(destinationZone), '拍摄地点时区无效，请填写 Asia/Jerusalem 或 UTC+02:00，暂不确定可以留空。');
      try {
        resolved = mode === 'disable' ? null : correctedCapture(row.evidence, zone!, destinationZone);
      } catch (e) {
        ensure(false, e instanceof RangeError ? '相机时区无效，请填写 UTC+08:00 或 Asia/Shanghai 这样的时区。' : e instanceof Error ? e.message : '时区无效。');
      }
      const after = resolved?.localTakenAt ?? row.local_taken_at,
        afterInstant = resolved?.takenAt ?? row.taken_at;
      preview.push({
        assetId: id,
        filename: row.filename,
        ...captureChange(
          {takenAt: row.effective_taken_at, localTakenAt: row.effective_local_at, timeZone: row.effective_zone, captureStatus: row.capture_status},
          {takenAt: afterInstant, localTakenAt: after, timeZone: resolved ? resolved.timeZone : row.time_zone, captureStatus: resolved ? 'confirmed' : 'legacy'},
        ),
        timeZone: resolved ? resolved.timeZone : row.time_zone,
        sourceZone: mode === 'disable' ? null : (zone ?? null),
        manualVisits: row.manual_visits,
      });
      if (apply) {
        await sql`INSERT INTO gallery.capture_correction(asset_id,source_signature,evidence_fingerprint,mode,source_zone,resolved,updated_by)
          VALUES(${id}::uuid,${row.source_signature},${row.fingerprint},${mode === 'disable' ? 'disabled' : 'confirmed'},${mode === 'disable' ? null : zone!},${resolved ? JSON.stringify(resolved) : null}::jsonb,${user.id}::uuid)
          ON CONFLICT(asset_id) DO UPDATE SET source_signature=excluded.source_signature,evidence_fingerprint=excluded.evidence_fingerprint,mode=excluded.mode,source_zone=excluded.source_zone,resolved=excluded.resolved,version=gallery.capture_correction.version+1,updated_by=excluded.updated_by,updated_at=now()`.execute(
          trx,
        );
        await sql`INSERT INTO gallery.audit_event(id,actor_user_id,action,target_type,target_id,details) VALUES(${randomUUID()}::uuid,${user.id}::uuid,${mode === 'disable' ? 'capture.disable' : 'capture.confirm'},'photo',${id},${JSON.stringify({ before: { takenAt: row.effective_taken_at, localTakenAt: row.effective_local_at, timeZone: row.effective_zone }, after: resolved, sourceZone: zone, evidence: row.fingerprint })}::jsonb)`.execute(
          trx,
        );
      }
    }
    return { preview, applied: apply };
  });
}
