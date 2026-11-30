-- Gallery-only defaults and explicit lens evidence. No Immich writes.
CREATE TABLE gallery.camera_timezone (
 camera_key text PRIMARY KEY CHECK(camera_key ~ '^[0-9a-f]{64}$'),
 source_zone text CHECK(source_zone IS NULL OR length(source_zone) BETWEEN 1 AND 80),
 version bigint NOT NULL DEFAULT 1,
 updated_by uuid NOT NULL REFERENCES gallery."user"(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON gallery.camera_timezone FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON gallery.camera_timezone TO gallery_admin;
GRANT SELECT ON gallery.camera_timezone TO gallery_view_owner;
ALTER TABLE gallery.capture_evidence ADD COLUMN lens_evidence jsonb;
ALTER TABLE gallery.capture_evidence DROP CONSTRAINT capture_evidence_analysis_check;
ALTER TABLE gallery.capture_evidence ADD CONSTRAINT capture_evidence_analysis_check CHECK(analysis->>'status' IN ('verified','suggested','unknown','conflict','defaulted'));
CREATE FUNCTION gallery.resolve_public_lens(exif jsonb,lens jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN exif->>'lensModel'=lens->>'sourceModel' AND length(lens->>'resolvedModel')>0
 THEN jsonb_set(exif,'{lensModel}',lens->'resolvedModel') ELSE exif END
$$;
REVOKE ALL ON FUNCTION gallery.resolve_public_lens(jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gallery.resolve_public_lens(jsonb,jsonb) TO gallery_view_owner,gallery_admin,gallery_public;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='gallery_community') THEN
  GRANT EXECUTE ON FUNCTION gallery.resolve_public_lens(jsonb,jsonb) TO gallery_community;
 END IF;
END $$;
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
 CASE WHEN ev.source_signature=r.source_signature AND r.lens_model=ev.lens_evidence->>'sourceModel' THEN ev.lens_evidence->>'resolvedModel' ELSE r.lens_model END AS lens_model,
 r.f_number,
 r.focal_length,
 r.iso,
 r.exposure_time,
 CASE WHEN v.resolved IS NOT NULL THEN (v.resolved->>'localTakenAt')::timestamptz WHEN v.status IN ('suggested','unknown','conflict') THEN coalesce((ev.evidence->>'clock')::timestamptz,r.local_taken_at) ELSE r.local_taken_at END AS local_taken_at,
 CASE WHEN v.resolved IS NOT NULL THEN v.resolved->>'timeZone' WHEN v.status IN ('suggested','unknown','conflict') THEN ev.evidence->>'destinationZone' ELSE r.time_zone END AS time_zone,v.status AS capture_status,r.source_signature
FROM gallery.capture_source_asset r
LEFT JOIN gallery.capture_evidence ev ON ev.asset_id=r.asset_id
LEFT JOIN gallery.capture_correction c ON c.asset_id=r.asset_id AND c.source_signature=r.source_signature AND c.evidence_fingerprint=ev.fingerprint
LEFT JOIN gallery.camera_timezone d ON d.camera_key=ev.evidence->>'cameraKey'
LEFT JOIN LATERAL (
 SELECT
 CASE WHEN ev.source_signature IS DISTINCT FROM r.source_signature THEN NULL
      WHEN c.mode='disabled' THEN NULL WHEN c.mode='confirmed' THEN c.resolved
      WHEN ev.analysis->>'status'='defaulted' AND d.source_zone=ev.analysis->>'sourceZone' THEN ev.analysis
      WHEN ev.analysis->>'status'='verified' OR ev.evidence->>'dateSource'='immich:recorded' THEN ev.analysis ELSE NULL END AS resolved,
 CASE WHEN ev.asset_id IS NULL THEN 'legacy' WHEN ev.source_signature<>r.source_signature THEN 'stale'
      WHEN c.mode='disabled' THEN 'legacy' WHEN c.mode='confirmed' THEN 'confirmed'
      WHEN ev.evidence->>'dateSource'='immich:recorded' THEN 'recorded'
      WHEN ev.analysis->>'status'='defaulted' AND d.source_zone IS DISTINCT FROM ev.analysis->>'sourceZone' THEN 'unknown'
      ELSE ev.analysis->>'status' END AS status
-- Evaluate the resolved tuple once per source row; avoid repeated expansion through public views.
 OFFSET 0
) v ON true;
CREATE OR REPLACE VIEW gallery.article_source_photo WITH (security_barrier = true) AS
SELECT q.album_id, q.slug AS album_slug, q.ancestor_ids, q.photo_id, q.immich_asset_id AS asset_id,
 q.position, q.title, q.description, q.alt_text, q.width, q.height, q.thumbhash,
 CASE WHEN q.show_exif THEN q.public_exif ELSE NULL END AS public_exif,
 q.effective_location_mode AS location_mode,
 CASE WHEN q.valid_gps AND q.effective_location_mode = 'exact' THEN q.latitude
 WHEN q.valid_gps AND q.effective_location_mode = 'approximate'
 THEN greatest(-90::numeric, least(90::numeric, floor(q.latitude::numeric / 0.02) * 0.02 + 0.01))::double precision
 ELSE NULL END AS latitude,
 CASE WHEN q.valid_gps AND q.effective_location_mode = 'exact' THEN q.longitude
 WHEN q.valid_gps AND q.effective_location_mode = 'approximate'
 THEN greatest(-180::numeric, least(180::numeric, floor(q.longitude::numeric / 0.02) * 0.02 + 0.01))::double precision
 ELSE NULL END AS longitude,
 q.group_id,q.description_format,q.taken_at,q.first_added_at,q.estimated,q.local_taken_at,q.time_zone,q.tags,q.hidden_from_gallery,q.capture_status
FROM (
 SELECT a.album_id, a.slug, a.ancestor_ids, a.show_exif, coalesce(r.hidden_from_gallery,false) AS hidden_from_gallery,
 p.photo_id, p.immich_asset_id, p.position, coalesce(r.title,p.title) AS title, coalesce(r.description,p.description) AS description, coalesce(r.alt_text,p.alt_text) AS alt_text, gallery.resolve_public_lens(CASE WHEN r.id IS NOT NULL THEN r.public_exif ELSE p.public_exif END,ev.lens_evidence) AS public_exif,
 s.width, s.height, s.thumbhash, s.latitude, s.longitude,
 p.group_id,coalesce(r.description_format,p.description_format) AS description_format,s.taken_at,entry.first_added_at,entry.estimated,s.local_taken_at,s.time_zone,s.capture_status,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name,t.id) FROM gallery.photo_release_tag pt JOIN gallery.tag t ON t.id=pt.tag_id WHERE pt.release_id=r.id AND t.active),'[]'::jsonb) AS tags,
 s.latitude BETWEEN -90 AND 90 AND s.longitude BETWEEN -180 AND 180 AS valid_gps,
 CASE WHEN a.location_mode = 'hidden' OR p.location_mode = 'hidden' THEN 'hidden'
 WHEN a.location_mode = 'approximate' OR p.location_mode = 'approximate' THEN 'approximate'
 ELSE 'exact' END AS effective_location_mode
 FROM gallery.published_album a JOIN gallery.album_release_photo p ON p.release_id = a.release_id
 JOIN gallery.admin_source_asset s ON s.asset_id = p.immich_asset_id
 LEFT JOIN gallery.capture_evidence ev ON ev.asset_id=s.asset_id AND ev.source_signature=s.source_signature
 LEFT JOIN gallery.photo shared ON shared.immich_asset_id=p.immich_asset_id
 LEFT JOIN gallery.photo_release r ON r.id=shared.current_release_id
 LEFT JOIN gallery.asset_entry entry ON entry.immich_asset_id=p.immich_asset_id
) q;

RESET ROLE;
