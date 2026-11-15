-- Immich record fallback is distinct from verified camera EXIF. No source writes.
SET LOCAL ROLE gallery_view_owner;
CREATE OR REPLACE VIEW gallery.admin_source_asset WITH(security_barrier=true) AS
SELECT r.asset_id,
 r.owner_id,
 r.width,
 r.height,
 coalesce((v.resolved->>'takenAt')::timestamptz,r.taken_at) AS taken_at,
 r.filename,
 r.thumbhash,
 r.is_edited,
 r.asset_update_id,
 r.preview_id,
 r.preview_path,
 r.preview_update_id,
 r.thumbnail_id,
 r.thumbnail_path,
 r.thumbnail_update_id,
 r.latitude,
 r.longitude,
 r.city,
 r.state,
 r.country,
 r.source_description,
 r.make,
 r.model,
 r.lens_model,
 r.f_number,
 r.focal_length,
 r.iso,
 r.exposure_time,
 CASE WHEN v.resolved IS NOT NULL THEN (v.resolved->>'localTakenAt')::timestamptz WHEN v.status IN ('suggested','unknown','conflict') THEN coalesce((ev.evidence->>'clock')::timestamptz,r.local_taken_at) ELSE r.local_taken_at END AS local_taken_at,
 CASE WHEN v.resolved IS NOT NULL THEN v.resolved->>'timeZone' WHEN v.status IN ('suggested','unknown','conflict') THEN NULL ELSE r.time_zone END AS time_zone,v.status AS capture_status,r.source_signature
FROM gallery.capture_source_asset r
LEFT JOIN gallery.capture_evidence ev ON ev.asset_id=r.asset_id
LEFT JOIN gallery.capture_correction c ON c.asset_id=r.asset_id AND c.source_signature=r.source_signature AND c.evidence_fingerprint=ev.fingerprint
LEFT JOIN LATERAL (
 SELECT
 CASE WHEN ev.source_signature IS DISTINCT FROM r.source_signature THEN NULL
      WHEN c.mode='disabled' THEN NULL WHEN c.mode='confirmed' THEN c.resolved
      WHEN ev.analysis->>'status'='verified' OR ev.evidence->>'dateSource'='immich:recorded' THEN ev.analysis ELSE NULL END AS resolved,
 CASE WHEN ev.asset_id IS NULL THEN 'legacy' WHEN ev.source_signature<>r.source_signature THEN 'stale'
      WHEN c.mode='disabled' THEN 'legacy' WHEN c.mode='confirmed' THEN 'confirmed'
      WHEN ev.evidence->>'dateSource'='immich:recorded' THEN 'recorded'
      ELSE ev.analysis->>'status' END AS status
-- Evaluate the resolved tuple once per source row; avoid repeated expansion through public views.
 OFFSET 0
) v ON true;
RESET ROLE;
