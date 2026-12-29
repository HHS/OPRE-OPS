-- OPS-6712 prod check (read-only). One row per contract-mod tracker step 2-4.
-- has_data = the step has any non-null field of its own (dates, notes, completed-by).
-- Problem rows for the migration:
--   * mod_type <> 'MODIFIED_LOE' and step 2 or 3 is not SKIPPED with has_data or ACTIVE
--   * any mod with step 4 (EVALUATION) ACTIVE, COMPLETED or has_data
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path TO ops, public;

SELECT
    pa.agreement_id,
    am.id                 AS agreement_mod_id,
    am.mod_type,
    pt.id                 AS tracker_id,
    pt.status             AS tracker_status,
    pt.active_step_number,
    s.step_number,
    s.step_type,
    s.status              AS step_status,
    EXISTS (
        SELECT 1
        FROM jsonb_each(to_jsonb(s)) kv
        WHERE kv.value <> 'null'::jsonb
          AND (
               (s.step_type::text = 'PRE_SOLICITATION' AND kv.key LIKE 'pre\_solicitation\_%')
            OR (s.step_type::text = 'SOLICITATION'     AND kv.key LIKE 'solicitation\_%')
            OR (s.step_type::text = 'EVALUATION'       AND kv.key LIKE 'evaluation\_%')
          )
    ) AS has_data
FROM procurement_tracker pt
JOIN procurement_action pa ON pa.id = pt.procurement_action
JOIN agreement_mod am      ON am.id = pa.agreement_mod_id
JOIN procurement_tracker_step s ON s.procurement_tracker_id = pt.id
WHERE s.step_number IN (2, 3, 4)
ORDER BY pa.agreement_id, am.id, s.step_number;

-- Summary: how many mod trackers exist, by type and tracker status.
SELECT am.mod_type, pt.status, pt.active_step_number, count(*)
FROM procurement_tracker pt
JOIN procurement_action pa ON pa.id = pt.procurement_action
JOIN agreement_mod am      ON am.id = pa.agreement_mod_id
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;

ROLLBACK;
