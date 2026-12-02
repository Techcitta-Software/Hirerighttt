-- 0013_hr_initial_backfill.sql — P2: first copy of legacy public.* into hr.* (design Appendix B).
-- Re-runnable at any time while legacy is authoritative: python -m app.data.tools.sync_legacy
SELECT hr.sync_from_legacy();
