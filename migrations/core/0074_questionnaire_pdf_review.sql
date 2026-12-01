-- Only an unconfirmed PDF's extracted question list can change. File custody
-- and the confirmed list are immutable, including for archived questionnaires.
DROP TRIGGER questionnaires_update;
CREATE TRIGGER questionnaires_update BEFORE UPDATE ON questionnaires WHEN
 OLD.format <> 'pdf' OR json_extract(OLD.mapping_json, '$.reviewed') IS NOT 0
 OR NEW.id IS NOT OLD.id OR NEW.program_id IS NOT OLD.program_id OR NEW.name IS NOT OLD.name
 OR NEW.filename IS NOT OLD.filename OR NEW.media_type IS NOT OLD.media_type OR NEW.size IS NOT OLD.size
 OR NEW.sha256 IS NOT OLD.sha256 OR NEW.object_key IS NOT OLD.object_key OR NEW.format IS NOT OLD.format
 OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
 OR json_extract(NEW.mapping_json, '$.page_count') IS NOT json_extract(OLD.mapping_json, '$.page_count')
 OR json_extract(NEW.mapping_json, '$.revision') IS NOT json_extract(OLD.mapping_json, '$.revision') + 1
 OR COALESCE(json_type(NEW.mapping_json, '$.reviewed'), '') NOT IN ('true', 'false')
 OR (json_extract(NEW.mapping_json, '$.reviewed') = 1 AND NEW.questions_json IS NOT OLD.questions_json)
BEGIN SELECT RAISE(ABORT,'immutable_questionnaire'); END;

CREATE TRIGGER questionnaire_pdf_draft_review BEFORE INSERT ON questionnaire_drafts WHEN EXISTS (
 SELECT 1 FROM questionnaires WHERE id = NEW.questionnaire_id AND format = 'pdf'
 AND json_extract(mapping_json, '$.reviewed') IS NOT 1
)
BEGIN SELECT RAISE(ABORT,'unreviewed_questionnaire'); END;
