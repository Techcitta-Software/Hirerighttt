"""Data-access layer for the `hr` schema (design HIRERIGHTTT_DB_DESIGN.md §5.2).

    db.py        pool + tx() (one transaction per unit of work, tenant settings for RLS)
    ids.py       legacy_uuid(), accept_id(), new_id()
    flags.py     HR_DUAL_WRITE, HR_READ_<AGGREGATE> (all default off)
    cache.py     short-TTL read cache + invalidation
    mappers/     row <-> camelCase DTO helpers
    tools/       sync_legacy (re-run the legacy -> hr back-fill), hr_verify (Appendix C checks)

Phase P1/P2 only: nothing in the running app reads or writes `hr` yet. Repositories arrive with P3 (WP2-WP5).
Submodules are imported explicitly (no eager imports here) so `app.db.store` can depend on `app.data.db` cheaply.
"""
