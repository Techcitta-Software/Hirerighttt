"""Appendix C of HIRERIGHTTT_DB_DESIGN.md as code: legacy public.* vs hr.* parity after a back-fill.

`run_checks(conn)` returns a JSON-able report with COUNTS ONLY (no ids, names, e-mails or keys), so it can be printed
in CI logs and handed to reviewers. `report["ok"]` is False when any parity check fails; orphans are listed for
review but do not fail the run (they are explained, not silently dropped — design §4.2).
"""

from __future__ import annotations

from typing import Any

# C0 — summary: entity, legacy count, target count.
C0_SUMMARY = """
SELECT 'users' AS entity, (SELECT count(*) FROM public.users) AS legacy, (SELECT count(*) FROM hr.users) AS target
UNION ALL SELECT 'organizations', (SELECT count(*) FROM public.organizations), (SELECT count(*) FROM hr.organizations)
UNION ALL SELECT 'organization_members', (SELECT count(*) FROM public.organization_members), (SELECT count(*) FROM hr.organization_members)
UNION ALL SELECT 'subscriptions', (SELECT count(*) FROM public.organization_subscriptions), (SELECT count(*) FROM hr.organization_subscriptions)
UNION ALL SELECT 'plans', (SELECT count(*) FROM public.subscription_plans), (SELECT count(*) FROM hr.subscription_plans)
UNION ALL SELECT 'jobs', (SELECT count(*) FROM public.jobs), (SELECT count(*) FROM hr.jobs)
UNION ALL SELECT 'profiles', (SELECT count(*) FROM public.profiles), (SELECT count(*) FROM hr.candidate_profiles)
UNION ALL SELECT 'applications', (SELECT count(*) FROM public.employer_applications), (SELECT count(*) FROM hr.applications)
UNION ALL SELECT 'interviews', (SELECT count(*) FROM public.interview_sessions), (SELECT count(*) FROM hr.interviews)
UNION ALL SELECT 'reports', (SELECT count(*) FROM public.interview_sessions WHERE jsonb_typeof(data->'result') = 'object'), (SELECT count(*) FROM hr.interview_reports)
UNION ALL SELECT 'invitations', (SELECT count(*) FROM public.interview_invites), (SELECT count(*) FROM hr.interview_invitations)
UNION ALL SELECT 'recordings', (SELECT count(*) FROM public.interview_recordings) + (SELECT count(*) FROM public.interview_artifacts WHERE artifact_type = 'audio'), (SELECT count(*) FROM hr.interview_recordings)
UNION ALL SELECT 'files', (SELECT count(*) FROM public.interview_recordings) + (SELECT count(*) FROM public.interview_artifacts) + (SELECT count(*) FROM public.profiles WHERE coalesce(data->>'resumeStoragePath','') <> ''), (SELECT count(*) FROM hr.files)
UNION ALL SELECT 'payments', (SELECT count(*) FROM public.interview_retake_payments WHERE status <> 'free_used'), (SELECT count(*) FROM hr.payments)
UNION ALL SELECT 'credits', (SELECT count(*) FROM public.interview_retake_payments WHERE status IN ('paid','used','free_used')), (SELECT count(*) FROM hr.interview_credits)
UNION ALL SELECT 'audit', (SELECT count(*) FROM public.audit_logs), (SELECT count(*) FROM hr.audit_events)
UNION ALL SELECT 'active_sessions', (SELECT count(*) FROM public.hireright_sessions WHERE expires_at > now()), (SELECT count(*) FROM hr.auth_sessions WHERE expires_at > now())
"""

# Parity checks: each query returns rows ONLY when something is wrong.
PARITY_CHECKS: dict[str, str] = {
    "C1_element_counts": """
SELECT i.legacy_id, 'questions' AS what FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
WHERE jsonb_array_length(coalesce(s.data->'questions','[]')) <> (SELECT count(*) FROM hr.interview_questions q WHERE q.interview_id = i.id)
UNION ALL
SELECT i.legacy_id, 'turns' FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
WHERE jsonb_array_length(coalesce(s.data->'history','[]')) <> (SELECT count(*) FROM hr.interview_turns t WHERE t.interview_id = i.id)
UNION ALL
SELECT i.legacy_id, 'proctoring_events' FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
WHERE jsonb_array_length(coalesce(s.data->'reviewEvents','[]')) <> (SELECT count(*) FROM hr.proctoring_events p WHERE p.interview_id = i.id)
UNION ALL
SELECT i.legacy_id, 'categories' FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
WHERE jsonb_typeof(s.data->'result') = 'object'
  AND jsonb_array_length(coalesce(s.data#>'{result,categories}','[]'))
      <> (SELECT count(*) FROM hr.report_category_scores c JOIN hr.interview_reports r ON r.id = c.report_id WHERE r.interview_id = i.id)
""",
    "C2_report_document": """
SELECT i.legacy_id FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
JOIN hr.interview_reports r ON r.interview_id = i.id
WHERE r.document IS DISTINCT FROM s.data->'result'
""",
    "C3_score": """
SELECT ir.data->>'sessionId' FROM public.interview_results ir
JOIN hr.interviews i ON i.legacy_id = ir.data->>'sessionId'
JOIN hr.interview_reports r ON r.interview_id = i.id
WHERE ir.overall IS DISTINCT FROM r.overall_score::int
""",
    "C5_s3_key_registered_once": """
SELECT k.object_key FROM (SELECT s3_object_key AS object_key FROM public.interview_recordings
      UNION ALL SELECT s3_object_key FROM public.interview_artifacts
      UNION ALL SELECT data->>'resumeStoragePath' FROM public.profiles WHERE coalesce(data->>'resumeStoragePath','') <> '') k
LEFT JOIN hr.files f ON f.object_key = k.object_key
GROUP BY k.object_key HAVING count(f.id) <> 1
""",
    "C6_tenant_consistency": """
SELECT 'application org <> job org' FROM hr.applications a JOIN hr.jobs j ON j.id = a.job_id
  WHERE a.organization_id <> j.organization_id
UNION ALL SELECT 'interview org <> job org' FROM hr.interviews i JOIN hr.jobs j ON j.id = i.job_id
  WHERE i.organization_id IS DISTINCT FROM j.organization_id
UNION ALL SELECT 'career interview with org links' FROM hr.interviews
  WHERE kind = 'career' AND (job_id IS NOT NULL OR application_id IS NOT NULL)
UNION ALL SELECT 'file of interview in other org' FROM hr.interview_recordings r JOIN hr.interviews i ON i.id = r.interview_id
  JOIN hr.files f ON f.id = r.file_id WHERE f.organization_id IS DISTINCT FROM i.organization_id
""",
    "C7_visibility": """
SELECT cp.user_id FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email)
JOIN hr.candidate_profiles cp ON cp.user_id = u.id
WHERE (coalesce(p.data->>'profileVisibility','marketplace') IN ('private','organization_only')) <> (cp.visibility = 'private')
""",
    "C8_value_domains": """
SELECT 'job status left over' FROM hr.jobs WHERE status NOT IN ('draft','published','closed','archived')
UNION ALL SELECT 'published job without published_at' FROM hr.jobs WHERE status = 'published' AND published_at IS NULL
UNION ALL SELECT 'candidate without profile' FROM hr.users u WHERE u.account_type = 'candidate'
  AND NOT EXISTS (SELECT 1 FROM hr.candidate_profiles cp WHERE cp.user_id = u.id)
UNION ALL SELECT 'more than one free credit' FROM (SELECT user_id FROM hr.interview_credits WHERE source = 'free_tier'
  GROUP BY user_id HAVING count(*) > 1) x
""",
}

# C4 — orphans: listed for review (category -> count); not a failure by themselves.
C4_ORPHANS = """
SELECT 'profile without user' AS orphan, count(*) FROM public.profiles p
  WHERE NOT EXISTS (SELECT 1 FROM hr.users u WHERE u.email = hr.norm_email(p.email))
UNION ALL SELECT 'session without user', count(*) FROM public.interview_sessions s
  WHERE NOT EXISTS (SELECT 1 FROM hr.interviews i WHERE i.legacy_id = s.session_id)
UNION ALL SELECT 'employer application without candidate', count(*) FROM public.employer_applications a
  WHERE NOT EXISTS (SELECT 1 FROM hr.applications h WHERE h.legacy_id = a.id)
UNION ALL SELECT 'invite without org', count(*) FROM public.interview_invites i
  WHERE NOT EXISTS (SELECT 1 FROM hr.interview_invitations v WHERE v.token_hash = hr.sha256_hex(i.token))
UNION ALL SELECT 'recording without interview', count(*) FROM public.interview_recordings r
  WHERE NOT EXISTS (SELECT 1 FROM hr.interview_recordings h WHERE h.legacy_id = r.id)
UNION ALL SELECT 'artifact without interview', count(*) FROM public.interview_artifacts a
  WHERE NOT EXISTS (SELECT 1 FROM hr.files f WHERE f.legacy_ref = 'interview_artifacts:' || a.id)
UNION ALL SELECT 'payment/credit without user', count(*) FROM public.interview_retake_payments p
  WHERE NOT EXISTS (SELECT 1 FROM hr.users u WHERE u.email = hr.norm_email(p.email))
UNION ALL SELECT 'phone not normalisable', count(*) FROM public.users
  WHERE coalesce(phone,'') <> '' AND hr.norm_phone(phone) IS NULL
UNION ALL SELECT 'file bucket unset', count(*) FROM hr.files WHERE bucket = 'UNSET'
"""

# C0 rows whose target may legitimately differ from legacy, and how.
_C0_AT_LEAST = {"profiles", "applications"}  # every candidate gets a profile; unmatched candidate-side applications
_C0_MINUS_ORPHANS = {"invitations": "invite without org", "interviews": "session without user",
                     "recordings": "recording without interview"}


def _rows(conn, sql: str) -> list[tuple]:
    with conn.cursor() as cur:
        cur.execute(sql)
        return [tuple(r.values()) if isinstance(r, dict) else tuple(r) for r in cur.fetchall()]


def run_checks(conn) -> dict[str, Any]:
    """Run C0-C8 on `conn` (read-only queries). Returns counts only."""
    orphans = {str(name): int(n) for name, n in _rows(conn, C4_ORPHANS)}
    summary: dict[str, dict[str, Any]] = {}
    failures: list[str] = []
    for entity, legacy, target in _rows(conn, C0_SUMMARY):
        legacy, target = int(legacy), int(target)
        if entity in _C0_AT_LEAST:
            ok = target >= legacy
        elif entity in _C0_MINUS_ORPHANS:
            ok = target == legacy - orphans.get(_C0_MINUS_ORPHANS[entity], 0)
        else:
            ok = target == legacy
        summary[entity] = {"legacy": legacy, "target": target, "ok": ok}
        if not ok:
            failures.append(f"C0:{entity}")
    parity: dict[str, int] = {}
    for name, sql in PARITY_CHECKS.items():
        parity[name] = len(_rows(conn, sql))
        if parity[name]:
            failures.append(name)
    return {"ok": not failures, "failures": failures, "summary": summary, "parity_mismatches": parity,
            "orphans": orphans}


def format_report(report: dict[str, Any]) -> str:
    lines = ["entity                 legacy  target  ok"]
    for entity, v in report["summary"].items():
        lines.append(f"{entity:<22} {v['legacy']:>6}  {v['target']:>6}  {'yes' if v['ok'] else 'NO'}")
    lines.append("")
    lines.extend(f"{name:<28} mismatches: {n}" for name, n in report["parity_mismatches"].items())
    lines.append("")
    lines.extend(f"orphan: {name:<40} {n}" for name, n in report["orphans"].items())
    lines.append("")
    lines.append("RESULT: " + ("OK" if report["ok"] else "FAILED " + ", ".join(report["failures"])))
    return "\n".join(lines)
