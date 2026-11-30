import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { sql, type Kysely } from 'kysely';
import { adminCaptureTimes, importCaptureEvidence, reviewCaptureTimes } from '../../src/capture.server.ts';
import { requestCaptureRefresh, claimCaptureRefresh, finishCaptureRefresh } from '../../src/capture-refresh.server.ts';
import { publicCatalog, publicPhotoFeed, visitedSnapshot } from '../../src/index.server.ts';
import {reviewCameraTimezone} from '../../src/camera-timezone.server.ts';
import {captureTime, captureReviewState, evidenceDate} from '@gallery/core';
export async function captureTimes(
  db: Kysely<unknown>,
  pub: Kysely<unknown>,
  owner: pg.Client,
  userId: string,
  assets: string[],
  albumSlug: string,
) {
  const user = { id: userId, email: 'gallery@example.invalid', displayName: 'Gallery' },
    id = assets[0]!,
    sony = assets[1]!;
  for (const asset of assets)
    await owner.query('INSERT INTO gallery.photo(immich_asset_id) VALUES($1) ON CONFLICT DO NOTHING', [
      asset,
    ]);
  await owner.query('UPDATE public.asset SET "fileCreatedAt"=$2,"localDateTime"=$3 WHERE id=$1', [
    id,
    '2017-01-31T23:00:00Z',
    '2017-02-01T01:00:00Z',
  ]);
  await owner.query(
    'UPDATE public.asset_exif SET latitude=30.329895,longitude=35.438018,"timeZone"=$2 WHERE "assetId"=$1',
    [id, 'Asia/Amman'],
  );
  const snapshot = async () =>
    JSON.stringify(
      (
        await owner.query(
          'SELECT to_jsonb(a) AS asset,to_jsonb(e) AS exif FROM public.asset a JOIN public.asset_exif e ON e."assetId"=a.id WHERE a.id=ANY($1::uuid[]) ORDER BY a.id',
          [assets],
        )
      ).rows,
    );
  const before = await snapshot();
  const sources = (
    await sql<{
      asset_id: string;
      source_signature: string;
    }>`SELECT asset_id,source_signature FROM gallery.capture_source_asset WHERE asset_id=ANY(${assets}::uuid[])`.execute(
      db,
    )
  ).rows;
  const base = {
    clock: '2017-02-01T01:00:00.000Z',
    explicitOffset: null,
    dateSource: 'original:DateTimeOriginal',
    destinationZone: 'Asia/Amman',
    gpsUtc: '2017-01-31T17:00:45.000Z',
    gpsStatus: 'A',
    gpsPositionValid: true,
    gpsPositionMatches: true,
  };
  const report = {
    schemaVersion: 1,
    photos: [
      {
        assetId: id,
        sourceSignature: sources.find((s) => s.asset_id === id)!.source_signature,
        evidence: base,
      },
      {
        assetId: sony,
        sourceSignature: sources.find((s) => s.asset_id === sony)!.source_signature,
        evidence: {
          ...base,
          clock: '2026-07-27T18:19:28.822Z',
          explicitOffset: 480,
          destinationZone: 'Asia/Tbilisi',
          gpsUtc: null,
          gpsPositionValid: false,
          gpsPositionMatches: false,
        },
      },
    ],
  };
  assert.equal((await importCaptureEvidence(db, report)).imported, 2);
  assert.equal((await importCaptureEvidence(db, report)).unchanged, 2);
  const selection = async (asset = id) => {
    const p = (await adminCaptureTimes(db)).photos.find((p) => p.asset_id === asset)!;
    return {
      assetId: asset,
      version: p.version,
      correctionVersion: p.correction_version,
      sourceSignature: p.source_signature,
    };
  };
  const automatic = (await publicCatalog(pub, albumSlug)).active!.photos.find(p=>p.localTakenAt==='2017-01-31T19:00:00.000Z');
  assert.equal(automatic?.captureStatus,'verified','GPS result is visible without a manual confirmation');
  const input = { mode: 'manual', sourceZone:'UTC+08:00', items: [await selection()] };
  const proposed = await reviewCaptureTimes(db, user, input);
  assert.equal(proposed.preview[0]!.after, '2017-01-31T19:00:00.000Z');
  assert.equal(proposed.preview[0]!.dateChanged, false);
  assert.equal(
    (await adminCaptureTimes(db)).photos.find((p) => p.asset_id === id)!.capture_status,
    'verified',
  );
  const visit = randomUUID();
  await owner.query(
    'INSERT INTO gallery.visit_override(id,country_code,start_local_date,end_local_date,label) VALUES($1,$2,$3,$3,$4)',
    [visit, 'JO', '2017-02-01', '人工行程'],
  );
  await owner.query(
    'INSERT INTO gallery.visit_override_asset(override_id,asset_id,country_code) VALUES($1,$2,$3)',
    [visit, id, 'JO'],
  );
  await assert.rejects(
    reviewCaptureTimes(
      db,
      user,
      { ...input, items: [...input.items, { ...(await selection(sony)), version: '0' }] },
      true,
    ),
    /变化/,
  );
  assert.equal(
    (await adminCaptureTimes(db)).photos.find((p) => p.asset_id === id)!.capture_status,
    'verified',
  );
  await reviewCaptureTimes(db, user, input, true);
  // A changed analysis policy must re-evaluate old evidence without invalidating manual decisions.
  await owner.query(`UPDATE gallery.capture_evidence SET analysis=jsonb_set(analysis,'{status}','"suggested"') WHERE asset_id=$1`,[id]);
  assert.equal((await importCaptureEvidence(db,report)).imported,1);
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.capture_status,'confirmed');
  await assert.rejects(reviewCaptureTimes(db, user, input, true), /变化/);
  const visible = (await publicCatalog(pub, albumSlug)).active!;
  const fixed = visible.photos.find((p) => p.captureStatus === 'confirmed')!;
  assert.equal(fixed.localTakenAt, '2017-01-31T19:00:00.000Z');
  assert.equal(fixed.takenAt, '2017-01-31T17:00:00.000Z');
  assert.equal(
    visible.photos.find((p) => p.captureStatus === 'verified')!.localTakenAt,
    '2026-07-27T14:19:28.822Z',
  );
  const feed = await publicPhotoFeed(pub, { month: '2017-01' });
  assert.ok(feed.photos.some((p) => p.id === fixed.id));
  assert.ok(!(await publicPhotoFeed(pub, { month: '2017-02' })).photos.some(p => p.id === fixed.id));
  const manual = (await visitedSnapshot(pub)).visits.find((v) => v.id === visit)!;
  assert.equal(manual.start, '2017-02-01');
  assert.equal(manual.label, '人工行程');
  assert.equal(await snapshot(), before, 'Gallery corrections must not write Immich rows');
  await reviewCaptureTimes(db, user, { mode: 'disable', items: [await selection()] }, true);
  await owner.query(`UPDATE gallery.capture_evidence SET analysis=jsonb_set(analysis,'{status}','"suggested"') WHERE asset_id=$1`,[id]);
  assert.equal((await importCaptureEvidence(db,report)).imported,1);
  assert.equal(
    (await publicCatalog(pub, albumSlug)).active!.photos.find((p) => p.id === fixed.id)!.localTakenAt,
    '2017-02-01T01:00:00.000Z',
  );
  await reviewCaptureTimes(
    db,
    user,
    { mode: 'manual', sourceZone: 'UTC+08:00', items: [await selection()] },
    true,
  );
  await owner.query('UPDATE public.asset_exif SET longitude=35.44 WHERE "assetId"=$1', [id]);
  assert.equal((await adminCaptureTimes(db)).photos.find((p) => p.asset_id === id)!.capture_status, 'stale');
  await assert.rejects(
    reviewCaptureTimes(
      db,
      user,
      { mode: 'manual', sourceZone: 'UTC+08:00', items: [await selection()] },
      true,
    ),
    /最新/,
  );
  assert.equal((await importCaptureEvidence(db, report)).stale, 1);
  const queue = async()=> (await sql<{token:string;state:string}>`SELECT token,state FROM gallery.capture_refresh WHERE asset_id=${id}::uuid`.execute(db)).rows[0]!;
  await assert.rejects(requestCaptureRefresh(db,user,{assets:[id,randomUUID()]}),/来源/);
  assert.equal((await sql`SELECT * FROM gallery.capture_refresh`.execute(db)).rows.length,0);
  await requestCaptureRefresh(db,user,{assets:[id]});
  const queued=await queue();
  await requestCaptureRefresh(db,user,{assets:[id]});
  assert.equal((await queue()).token,queued.token,'double clicks share a request');
  const jobs=await claimCaptureRefresh(db);
  assert.equal(jobs.length,1);
  assert.equal((await claimCaptureRefresh(db)).length,0,'only one worker claims a request');
  await importCaptureEvidence(db,report,jobs);
  assert.equal((await queue()).state,'failed','a changed source cannot finish with old evidence');
  await requestCaptureRefresh(db,user,{assets:[id]});
  const retry=await claimCaptureRefresh(db);
  await finishCaptureRefresh(db,jobs,new Set([id]),'failure');
  assert.equal((await queue()).state,'reading','late completion cannot overwrite a retry');
  const fresh=await selection();
  const refreshedReport={...report,photos:[{...report.photos[0]!,sourceSignature:fresh.sourceSignature}]};
  await importCaptureEvidence(db,refreshedReport,retry);
  assert.equal((await queue()).state,'completed');
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.capture_status,'confirmed');
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.camera_confirmation_reused,true);
  // Adding a location does not invent a GPS timestamp; after rereading, manual correction is available.
  await requestCaptureRefresh(db,user,{assets:[id]});
  await importCaptureEvidence(db,{...refreshedReport,photos:[{...refreshedReport.photos[0]!,evidence:{...base,gpsUtc:null,gpsStatus:'Measurement Void',gpsPositionValid:false,gpsPositionMatches:false}}]},await claimCaptureRefresh(db));
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.capture_status,'unknown');
  await reviewCaptureTimes(db,user,{mode:'manual',sourceZone:'UTC+08:00',items:[await selection()]},true);
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.capture_status,'confirmed');
  // Failed reads keep the last evidence, and old jobs cannot replace it even when source fields match.
  const goodVersion=(await selection()).version;
  await importCaptureEvidence(db,{...refreshedReport,photos:[{...refreshedReport.photos[0]!,evidence:{...base,clock:'2017-02-02T01:00:00.000Z'}}]},jobs);
  assert.equal((await selection()).version,goodVersion);
  await requestCaptureRefresh(db,user,{assets:[id]});
  const failedJobs=await claimCaptureRefresh(db);
  await importCaptureEvidence(db,{schemaVersion:1,photos:[],errors:[{assetId:id}]},failedJobs);
  assert.equal((await queue()).state,'failed');
  assert.equal((await selection()).version,goodVersion);
  await assert.rejects(sql`SELECT * FROM gallery.capture_refresh`.execute(pub));
  await requestCaptureRefresh(db,user,{assets:[id]});
  await claimCaptureRefresh(db);
  await owner.query("UPDATE gallery.capture_refresh SET started_at=now()-interval '16 minutes' WHERE asset_id=$1",[id]);
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.refresh_expired,true);
  await requestCaptureRefresh(db,user,{assets:[id]});
  assert.equal((await queue()).state,'queued','an expired worker does not block retry');
  await assert.rejects(sql`SELECT * FROM gallery.capture_evidence`.execute(pub));
  // A location hint may be offered with invalid GPS, but only an explicit manual choice may use it.
  const protectedBefore=await snapshot();
  const invalidFixReport={...refreshedReport,photos:[{...refreshedReport.photos[0]!,evidence:{...base,destinationZone:null,gpsStatus:'Measurement Void'}}]};
  await importCaptureEvidence(db,invalidFixReport);
  const candidate=(await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!;
  assert.equal(candidate.destination_candidate,'Asia/Amman');
  assert.equal(candidate.evidence!.destinationZone,null);
  assert.equal(candidate.capture_status,'unknown');
  const cameraOnly={mode:'manual',sourceZone:'UTC+08:00',items:[{...await selection(),destinationZone:null}]};
  const cameraPreview=await reviewCaptureTimes(db,user,cameraOnly);
  assert.equal(cameraPreview.preview[0]!.afterCaption,'相机时间 · UTC+08:00');
  assert.equal(cameraPreview.preview[0]!.destinationPending,true);
  assert.equal((await selection()).correctionVersion,candidate.correction_version,'preview must not write a correction');
  await reviewCaptureTimes(db,user,cameraOnly,true);
  const cameraPhoto=(await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!;
  assert.equal(cameraPhoto.takenAt,'2017-01-31T17:00:00.000Z');
  assert.equal(cameraPhoto.timeZone,null);
  assert.match(captureTime(cameraPhoto).value,/UTC\+08:00.*拍摄地时区未知/);
  assert.equal(evidenceDate({...cameraPhoto,country:'JO',takenAt:cameraPhoto.takenAt??null,localTakenAt:cameraPhoto.localTakenAt??null,timeZone:cameraPhoto.timeZone??null}),null);
  const destinationInput={mode:'manual',sourceZone:'UTC+08:00',items:[{...await selection(),destinationZone:'Asia/Jerusalem'}]};
  await assert.rejects(reviewCaptureTimes(db,user,{...destinationInput,items:[...destinationInput.items,{...await selection(sony),destinationZone:'invalid-zone'}]},true),/拍摄地点时区无效/);
  assert.equal((await selection()).correctionVersion,destinationInput.items[0]!.correctionVersion,'bad batch must roll back valid earlier items');
  await reviewCaptureTimes(db,user,destinationInput,true);
  const localPhoto=(await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!;
  assert.equal(localPhoto.localTakenAt,'2017-01-31T19:00:00.000Z');
  assert.equal(localPhoto.timeZone,'Asia/Jerusalem');
  assert.equal(captureTime(localPhoto).label,'当地拍摄时间');
  const saved=(await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!;
  assert.equal(saved.fingerprint,candidate.fingerprint,'manual destination must not change evidence fingerprints');
  assert.equal(saved.confirmed_source_zone,'UTC+08:00');
  await importCaptureEvidence(db,invalidFixReport);
  assert.equal((await adminCaptureTimes(db)).photos.find(p=>p.asset_id===id)!.effective_zone,'Asia/Jerusalem','rereading identical evidence preserves the manual destination');
  assert.equal((await visitedSnapshot(pub)).visits.find(v=>v.id===visit)!.start,'2017-02-01');
  assert.equal(await snapshot(),protectedBefore,'manual destination must not edit Immich metadata');
  await reviewCaptureTimes(db,user,{mode:'disable',items:[await selection()]},true);
  assert.equal((await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!.takenAt,'2017-01-31T23:00:00.000Z');
  // Simulate adding GPS only in the isolated fixture, then run the same refresh flow used by the page.
  const stateOf=async(asset:string)=>(await adminCaptureTimes(db)).photos.find(p=>p.asset_id===asset)!;
  await owner.query('UPDATE public.asset_exif SET latitude=NULL,longitude=NULL WHERE "assetId"=$1',[sony]);
  const sonyEvidence={...report.photos[1]!.evidence,explicitOffset:null,destinationZone:null};
  await importCaptureEvidence(db,{schemaVersion:1,photos:[{assetId:sony,sourceSignature:(await selection(sony)).sourceSignature,evidence:sonyEvidence}]});
  assert.equal(captureReviewState(await stateOf(sony)),'original');
  await reviewCaptureTimes(db,user,{mode:'manual',sourceZone:'UTC+08:00',items:[{...await selection(sony),destinationZone:null}]},true);
  const withoutGps=await stateOf(sony);
  assert.equal(withoutGps.has_location,false);
  assert.equal(withoutGps.effective_zone,null);
  assert.equal(captureReviewState(withoutGps),'confirmed','a known source clock with no GPS is not a manual task');
  await owner.query('UPDATE public.asset_exif SET latitude=38.7167,longitude=-9.1333 WHERE "assetId"=$1',[sony]);
  const afterAddingGps=await snapshot();
  const staleSony=await stateOf(sony);
  assert.equal(staleSony.has_location,true);
  assert.equal(captureReviewState(staleSony),'updating','new GPS is processing, not a manual review');
  await requestCaptureRefresh(db,user,{assets:[sony]});
  assert.equal(captureReviewState(await stateOf(sony)),'updating');
  const allJobs=await claimCaptureRefresh(db);
  const sonyJobs=allJobs.filter(job=>job.assetId===sony);
  await finishCaptureRefresh(db,allJobs.filter(job=>job.assetId!==sony),new Set(),'读取未完成，请重新读取。');
  assert.equal(sonyJobs.length,1);
  await importCaptureEvidence(db,{schemaVersion:1,photos:[{assetId:sony,sourceSignature:staleSony.source_signature,evidence:{...sonyEvidence,destinationZone:'Europe/Lisbon'}}]},sonyJobs);
  const completeSony=await stateOf(sony);
  assert.equal(completeSony.refresh_state,'completed');
  assert.equal(completeSony.capture_status,'confirmed');
  assert.equal(completeSony.camera_confirmation_reused,true);
  assert.notEqual(completeSony.correction_version,withoutGps.correction_version);
  assert.equal(completeSony.confirmed_source_zone,'UTC+08:00');
  assert.equal(captureReviewState(completeSony),'confirmed');
  assert.equal(completeSony.effective_local_at,'2026-07-27T11:19:28.822Z','Lisbon summer offset uses the capture date');
  assert.equal(await snapshot(),afterAddingGps,'Gallery update must not change Immich rows');
  assert.equal((await visitedSnapshot(pub)).visits.find(v=>v.id===visit)!.start,'2017-02-01','manual visits remain unchanged');
  await requestCaptureRefresh(db,user,{assets:[sony]});
  await finishCaptureRefresh(db,await claimCaptureRefresh(db),new Set(),'读取未完成，请重新读取。');
  assert.equal(captureReviewState(await stateOf(sony)),'failed');
  await owner.query('UPDATE public.asset_exif SET longitude=-9.1334 WHERE "assetId"=$1',[sony]);
  const beforeBackground=await snapshot();
  await importCaptureEvidence(db,{schemaVersion:1,photos:[{assetId:sony,sourceSignature:(await selection(sony)).sourceSignature,evidence:{...sonyEvidence,destinationZone:'Europe/Lisbon'}}]});
  assert.equal(captureReviewState(await stateOf(sony)),'confirmed','a later full scan supersedes an old failure without inventing a queue job');
  assert.equal(await snapshot(),beforeBackground);
  const reusedVersion=(await selection(sony)).correctionVersion;
  await owner.query(`UPDATE public.asset SET "fileCreatedAt"="fileCreatedAt"+interval '1 hour' WHERE id=$1`,[sony]);
  const changedReport=async()=>({schemaVersion:1,photos:[{assetId:sony,sourceSignature:(await selection(sony)).sourceSignature,evidence:{...sonyEvidence,destinationZone:'Europe/Lisbon'}}]});
  await importCaptureEvidence(db,await changedReport());
  assert.equal((await stateOf(sony)).capture_status,'unknown','changing raw source time invalidates old camera confirmation even if EXIF was not updated');
  assert.equal((await selection(sony)).correctionVersion,reusedVersion);
  await owner.query('UPDATE public.asset_exif SET longitude=-9.1335 WHERE "assetId"=$1',[sony]);
  await importCaptureEvidence(db,await changedReport());
  assert.equal((await stateOf(sony)).capture_status,'unknown','later GPS changes cannot revive an invalidated time decision');

  await requestCaptureRefresh(db,user,{assets:[id]});
  // Camera grouping metadata may be added without invalidating an existing manual confirmation.
  const retained=await stateOf(sony);
  if(retained.capture_status!=='confirmed')await reviewCaptureTimes(db,user,{mode:'manual',sourceZone:'UTC+08:00',items:[await selection(sony)]},true);
  const confirmedBefore=await stateOf(sony);
  await importCaptureEvidence(db,{schemaVersion:1,photos:[{assetId:sony,sourceSignature:confirmedBefore.source_signature,evidence:{...confirmedBefore.evidence!,cameraKey:'a'.repeat(64)}}]});
  const confirmedAfter=await stateOf(sony);
  assert.equal(confirmedAfter.fingerprint,confirmedBefore.fingerprint);
  assert.equal(confirmedAfter.correction_version,confirmedBefore.correction_version);
  assert.equal(confirmedAfter.capture_status,'confirmed');
  // Source-record fallback flows through the authorized public view, but is not verified EXIF.
  const sourceBeforeFallback=await snapshot();
  const fallback={...base,clock:'2023-08-14T16:27:22.000Z',explicitOffset:0,dateSource:'immich:recorded',destinationZone:'Asia/Colombo',gpsUtc:null,gpsStatus:null,gpsPositionValid:false,gpsPositionMatches:false};
  await importCaptureEvidence(db,{schemaVersion:1,photos:[{assetId:id,sourceSignature:(await selection()).sourceSignature,evidence:fallback}]});
  const recorded=await stateOf(id);
  assert.equal(recorded.capture_status,'recorded');
  await assert.rejects(reviewCaptureTimes(db,user,{mode:'manual',sourceZone:'UTC+08:00',items:[await selection()]},true),/没有相机钟表/);
  assert.equal(captureReviewState({...recorded,refresh_state:null,refresh_expired:false}),'original');
  assert.equal(recorded.effective_local_at,'2023-08-14T21:57:22.000Z');
  const recordPhoto=(await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!;
  assert.equal(captureTime(recordPhoto).label,'Immich 记录时间');
  assert.equal(await snapshot(),sourceBeforeFallback);

  // Partial refresh can use fresh peer evidence; stale peers cannot authorize relaxed clock drift.
  const cohortItems=[];
  for(const [i,asset] of assets.slice(0,3).entries())cohortItems.push({assetId:asset,sourceSignature:(await selection(asset)).sourceSignature,evidence:{...base,cameraKey:'b'.repeat(64),
    clock:new Date(Date.parse('2019-01-25T12:00:00Z')+i*86400000).toISOString(),gpsUtc:new Date(Date.parse('2019-01-25T04:05:00Z')+i*86400000).toISOString()}});
  const protectedCohort=await snapshot();
  await importCaptureEvidence(db,{schemaVersion:1,photos:cohortItems.slice(0,2)});
  assert.equal((await stateOf(id)).capture_status,'conflict');
  await importCaptureEvidence(db,{schemaVersion:1,photos:cohortItems.slice(2)});
  assert.equal((await stateOf(assets[2]!)).capture_status,'verified');
  await importCaptureEvidence(db,{schemaVersion:1,photos:[cohortItems[0]]});
  assert.equal((await stateOf(id)).capture_status,'verified');
  assert.equal(await snapshot(),protectedCohort,'cohort interpretation never edits the source');
  await owner.query(`UPDATE public.asset SET "fileCreatedAt"="fileCreatedAt"+interval '1 second' WHERE id=$1`,[assets[2]]);
  await importCaptureEvidence(db,{schemaVersion:1,photos:[cohortItems[0]]});
  assert.equal((await stateOf(id)).capture_status,'conflict','a stale peer cannot prove the source timezone');

  // Gallery-only lens enrichment and an explicitly configured camera default.
  const ambiguous='Canon EF 24-70mm f/2.8L II USM or Sigma 24-70mm f/2.8 DG OS HSM | A';
  await owner.query('DELETE FROM gallery.capture_correction WHERE asset_id=ANY($1::uuid[])',[[id,sony]]);
  await owner.query('UPDATE public.asset_exif SET "lensModel"=$2 WHERE "assetId"=$1',[id,ambiguous]);
  await owner.query(`UPDATE gallery.photo_release SET public_exif=jsonb_build_object('lensModel',$2::text) WHERE immich_asset_id=$1`,[id,ambiguous]);
  await owner.query(`UPDATE gallery.album_release_photo SET public_exif=jsonb_build_object('lensModel',$2::text) WHERE immich_asset_id=$1`,[id,ambiguous]);
  const cameraKey='c'.repeat(64);
  const missing={...base,cameraKey,clock:'2013-12-31T16:54:17.000Z',gpsUtc:null,gpsStatus:null,destinationZone:'Asia/Shanghai'};
  const cameraReport={schemaVersion:1,photos:[
    {assetId:id,sourceSignature:(await selection()).sourceSignature,evidence:missing,lens:{sourceModel:ambiguous,explicitModels:['EF24-70mm f/2.8L II USM']}},
    {assetId:sony,sourceSignature:(await selection(sony)).sourceSignature,evidence:missing}
  ]};
  await importCaptureEvidence(db,cameraReport);
  await reviewCaptureTimes(db,user,{mode:'manual',sourceZone:'UTC+08:00',items:[await selection(sony)]},true);
  const beforeDefault=await snapshot(),manualVersion=(await selection(sony)).correctionVersion,fingerprint=(await stateOf(id)).fingerprint;
  const rule={cameraKey,sourceZone:'UTC+08:00',version:'0'};
  const defaultPreview=await reviewCameraTimezone(db,user,rule);
  assert.equal(defaultPreview.changed,1);assert.equal(defaultPreview.protected,1);
  await assert.rejects(reviewCameraTimezone(db,user,{...rule,token:'invalid'},true),/重新预览/);
  await reviewCameraTimezone(db,user,{...rule,token:defaultPreview.token},true);
  assert.equal((await stateOf(id)).capture_status,'defaulted');
  assert.equal((await stateOf(id)).effective_local_at,missing.clock);
  assert.equal((await stateOf(id)).effective_taken_at,'2013-12-31T08:54:17.000Z');
  assert.equal((await stateOf(id)).fingerprint,fingerprint);
  assert.equal((await stateOf(sony)).capture_status,'confirmed');assert.equal((await selection(sony)).correctionVersion,manualVersion);
  const enriched=(await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!;
  assert.equal(enriched.exif,null,'lens enrichment must not expose hidden EXIF');
  await owner.query('UPDATE gallery.album_release SET show_exif=true WHERE id=(SELECT current_release_id FROM gallery.album WHERE slug=$1)',[albumSlug]);
  const visibleLens=(await publicCatalog(pub,albumSlug)).active!.photos.find(p=>p.id===fixed.id)!;
  assert.equal(visibleLens.exif?.lensModel,'Canon EF 24-70mm f/2.8L II USM');
  assert.equal(enriched.captureStatus,'defaulted');
  assert.equal((await importCaptureEvidence(db,cameraReport)).unchanged,2,'background import retains the camera default without invalidating manual decisions');
  await assert.rejects(reviewCameraTimezone(db,user,{...rule,token:defaultPreview.token},true),/设置已变化/);
  const remove={cameraKey,sourceZone:null,version:'1'};
  const removing=await reviewCameraTimezone(db,user,remove);
  await reviewCameraTimezone(db,user,{...remove,token:removing.token},true);
  assert.equal((await stateOf(id)).capture_status,'unknown');assert.equal((await stateOf(id)).effective_zone,'Asia/Shanghai','known destination is retained separately from an unconfirmed camera clock');
  assert.equal((await stateOf(sony)).capture_status,'confirmed');assert.equal(await snapshot(),beforeDefault);
  await assert.rejects(sql`SELECT * FROM gallery.camera_timezone`.execute(pub),/permission denied/);
  await assert.rejects(sql`SELECT lens_evidence FROM gallery.capture_evidence`.execute(pub),/permission denied/);

  await owner.query('UPDATE public.asset SET "isOffline"=true WHERE id=$1', [id]);
  await assert.rejects(requestCaptureRefresh(db,user,{assets:[id]}),/来源/);
  assert.equal((await claimCaptureRefresh(db)).length,0);
  assert.equal((await queue()).state,'failed');
  assert.ok(!(await adminCaptureTimes(db)).photos.some((p) => p.asset_id === id));
  assert.ok(!(await publicCatalog(pub, albumSlug)).active!.photos.some((p) => p.id === fixed.id));

}
