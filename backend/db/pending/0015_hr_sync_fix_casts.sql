-- ============================================================================================================
-- 0015_hr_sync_fix_casts.sql — corrects 0014 (0010-0014 are applied and must not be edited).
--
-- 0014 meant to route every JSON-derived int/boolean cast in hr.sync_from_legacy() through the exception-safe
-- helpers hr.try_int / hr.try_bool, but its generator also rewrote six existing hr.try_num(...)::int|smallint calls
-- into the invalid name "hr.try_numhr.try_int(...)" (education years, proctoring offsets, max faces seen, proctor
-- deviation count). PL/pgSQL only resolves names at run time, so 0014 applied cleanly but the function would fail
-- on its next run. This migration re-creates the helpers (unchanged) and the function with the intended body:
-- 0012's logic, JSON int/boolean casts made safe, hr.try_num calls untouched. It does NOT run the sync.
-- ============================================================================================================
CREATE OR REPLACE FUNCTION hr.try_int(p text) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  RETURN round(btrim(p)::numeric)::integer;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION hr.try_bool(p text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE lower(btrim(coalesce(p, '')))
    WHEN 'true' THEN true WHEN 't' THEN true WHEN 'yes' THEN true WHEN 'y' THEN true WHEN '1' THEN true WHEN 'on' THEN true
    WHEN 'false' THEN false WHEN 'f' THEN false WHEN 'no' THEN false WHEN 'n' THEN false WHEN '0' THEN false
    WHEN 'off' THEN false END $$;

CREATE OR REPLACE FUNCTION hr.sync_from_legacy() RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_bucket text := nullif(current_setting('hr.s3_bucket', true), '');
  v_out    jsonb := '{}'::jsonb;
  n        bigint;
BEGIN
  -- ---------------- users ----------------
  INSERT INTO hr.users (id, legacy_id, email, email_verified_at, phone_e164, password_hash, full_name, account_type,
                        status, last_login_at, created_at)
  SELECT hr.legacy_uuid('user', u.id), u.id, hr.norm_email(u.email), u.email_verified_at,
         -- two legacy formats of the same number (e.g. 98xxxxxxxx and +9198xxxxxxxx) collide after normalisation:
         -- the older account keeps it, the others get NULL and are reported (D6)
         CASE WHEN row_number() OVER (PARTITION BY hr.norm_phone(u.phone) ORDER BY u.created_at, u.id) = 1
              THEN hr.norm_phone(u.phone) END,
         u.password_hash, left(coalesce(nullif(btrim(u.name), ''), split_part(u.email, '@', 1)), 200),
         CASE lower(coalesce(u.role, 'jobseeker')) WHEN 'employer' THEN 'employer' WHEN 'admin' THEN 'platform_admin'
              ELSE 'candidate' END,
         CASE WHEN u.status IN ('active','suspended') THEN u.status ELSE 'active' END,
         u.last_login_at, u.created_at
  FROM public.users u
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, phone_e164 = EXCLUDED.phone_e164,
    password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name, account_type = EXCLUDED.account_type,
    status = EXCLUDED.status, last_login_at = EXCLUDED.last_login_at, email_verified_at = EXCLUDED.email_verified_at;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('users', n);
  v_out := v_out || jsonb_build_object('orphan_phones_unparsed',
    (SELECT count(*) FROM public.users WHERE coalesce(phone, '') <> '' AND hr.norm_phone(phone) IS NULL),
    'phones_dropped_as_duplicate',
    (SELECT count(*) - count(DISTINCT hr.norm_phone(phone)) FROM public.users WHERE hr.norm_phone(phone) IS NOT NULL));

  -- ---------------- organizations, plans, subscriptions, members ----------------
  INSERT INTO hr.organizations (id, legacy_id, name, slug, website, billing_email, is_platform, status, settings,
                                created_at, updated_at)
  SELECT hr.legacy_uuid('org', o.id), o.id, o.name, o.slug, o.website, hr.norm_email(o.billing_email),
         coalesce(hr.try_bool(o.settings->>'is_platform'), false),
         CASE WHEN o.status IN ('active','suspended','closed') THEN o.status ELSE 'active' END,
         coalesce(o.settings, '{}'::jsonb) - 'is_platform', o.created_at, o.updated_at
  FROM public.organizations o
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, slug = EXCLUDED.slug, website = EXCLUDED.website,
    billing_email = EXCLUDED.billing_email, is_platform = EXCLUDED.is_platform, status = EXCLUDED.status,
    settings = EXCLUDED.settings;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('organizations', n);

  INSERT INTO hr.subscription_plans (id, legacy_id, code, name, description, price_monthly_minor, price_yearly_minor,
         currency, seat_limit, active_job_limit, interviews_per_month_limit, talent_pool_limit, features, is_public,
         sort_order, created_at)
  SELECT hr.legacy_uuid('plan', p.id), p.id, p.code, p.name, p.description, p.price_cents_monthly, p.price_cents_yearly,
         upper(p.currency), hr.try_int(p.limits->>'seats'), hr.try_int(p.limits->>'active_jobs'),
         hr.try_int(p.limits->>'interviews_per_month'), hr.try_int(p.limits->>'vault_candidates'),
         coalesce(p.features, '{}'::jsonb), p.is_public, p.sort_order, p.created_at
  FROM public.subscription_plans p
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
    price_monthly_minor = EXCLUDED.price_monthly_minor, price_yearly_minor = EXCLUDED.price_yearly_minor,
    seat_limit = EXCLUDED.seat_limit, active_job_limit = EXCLUDED.active_job_limit,
    interviews_per_month_limit = EXCLUDED.interviews_per_month_limit, talent_pool_limit = EXCLUDED.talent_pool_limit,
    features = EXCLUDED.features, is_public = EXCLUDED.is_public, sort_order = EXCLUDED.sort_order;

  INSERT INTO hr.organization_subscriptions (id, legacy_id, organization_id, plan_id, status, provider,
         provider_customer_id, provider_subscription_id, trial_ends_at, current_period_start, current_period_end,
         cancel_at, created_at, updated_at)
  SELECT hr.legacy_uuid('subscription', s.id), s.id, hr.legacy_uuid('org', s.organization_id), hr.legacy_uuid('plan', s.plan_id),
         CASE WHEN s.status IN ('trialing','active','past_due','cancelled','expired') THEN s.status
              WHEN s.status = 'canceled' THEN 'cancelled' ELSE 'trialing' END,
         CASE WHEN s.stripe_subscription_id IS NOT NULL THEN 'stripe' ELSE 'none' END,
         s.stripe_customer_id, s.stripe_subscription_id, s.trial_ends_at, s.current_period_start, s.current_period_end,
         s.cancel_at, s.created_at, s.updated_at
  FROM public.organization_subscriptions s
  ON CONFLICT (id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = EXCLUDED.status, trial_ends_at = EXCLUDED.trial_ends_at,
    current_period_start = EXCLUDED.current_period_start, current_period_end = EXCLUDED.current_period_end,
    cancel_at = EXCLUDED.cancel_at;

  INSERT INTO hr.organization_members (id, legacy_id, organization_id, user_id, role, is_default, invited_by_user_id, joined_at)
  SELECT hr.legacy_uuid('member', m.id), m.id, hr.legacy_uuid('org', m.organization_id), hr.legacy_uuid('user', m.user_id),
         CASE WHEN m.role IN ('owner','admin','recruiter','viewer') THEN m.role ELSE 'recruiter' END,
         (u.primary_organization_id = m.organization_id), hr.legacy_uuid('user', m.invited_by_user_id), m.joined_at
  FROM public.organization_members m JOIN public.users u ON u.id = m.user_id
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, is_default = EXCLUDED.is_default;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('organization_members', n);

  -- ---------------- auth ----------------
  INSERT INTO hr.auth_sessions (id, user_id, token_hash, created_at, expires_at)
  SELECT hr.legacy_uuid('session', s.token), u.id,
         CASE WHEN s.token ~ '^[0-9a-f]{64}$' THEN s.token ELSE hr.sha256_hex(s.token) END, s.created_at, s.expires_at
  FROM public.hireright_sessions s JOIN hr.users u ON u.email = hr.norm_email(s.email)
  WHERE s.expires_at > now()
  ON CONFLICT (id) DO UPDATE SET expires_at = EXCLUDED.expires_at;

  INSERT INTO hr.password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
  SELECT hr.legacy_uuid('reset', t.token_hash), u.id, t.token_hash, t.expires_at, t.used_at, t.created_at
  FROM public.password_reset_tokens t JOIN hr.users u ON u.email = hr.norm_email(t.email)
  ON CONFLICT (id) DO UPDATE SET used_at = EXCLUDED.used_at;            -- raw requested_ip deliberately not copied (D15)

  INSERT INTO hr.login_failures (email_hash, failure_count, window_start, locked_until, updated_at)
  SELECT email_hash, failures, window_start, locked_until, updated_at FROM public.login_failures
  ON CONFLICT (email_hash) DO UPDATE SET failure_count = EXCLUDED.failure_count, window_start = EXCLUDED.window_start,
    locked_until = EXCLUDED.locked_until;

  -- ---------------- jobs + job_skills ----------------
  INSERT INTO hr.jobs (id, legacy_id, organization_id, created_by_user_id, title, company_display_name, role_track,
         experience_level, location, description, status, share_code, published_at, closes_at, created_at, updated_at)
  SELECT hr.legacy_uuid('job', j.id), j.id, hr.legacy_uuid('org', j.organization_id),
         coalesce(hr.legacy_uuid('user', j.created_by_user_id),
                  (SELECT u.id FROM hr.users u WHERE u.email = hr.norm_email(j.extras->>'createdByEmail'))),
         j.title, j.company, j.role_track, j.experience_level, j.location, j.job_description,
         CASE WHEN j.status IN ('active','published') THEN 'published'
              WHEN j.status IN ('draft','closed','archived') THEN j.status
              WHEN j.status = 'deleted' THEN 'archived' ELSE 'draft' END,
         lower(j.shareable_code),
         CASE WHEN j.status IN ('active','published') THEN coalesce(j.published_at, j.created_at) ELSE j.published_at END,
         j.closes_at, j.created_at, j.updated_at
  FROM public.jobs j
  ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, company_display_name = EXCLUDED.company_display_name,
    role_track = EXCLUDED.role_track, experience_level = EXCLUDED.experience_level, location = EXCLUDED.location,
    description = EXCLUDED.description, status = EXCLUDED.status, share_code = EXCLUDED.share_code,
    published_at = EXCLUDED.published_at, closes_at = EXCLUDED.closes_at;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('jobs', n);

  DELETE FROM hr.job_skills js USING hr.jobs j WHERE js.job_id = j.id AND j.legacy_id IS NOT NULL;
  INSERT INTO hr.job_skills (job_id, skill_id, is_required, position)
  SELECT DISTINCT ON (hr.legacy_uuid('job', j.id), hr.ensure_skill(s.name))
         hr.legacy_uuid('job', j.id), hr.ensure_skill(s.name), true, (s.ord - 1)::smallint
  FROM public.jobs j,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(j.required_skills) = 'array' THEN j.required_skills ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord),
       LATERAL (SELECT CASE jsonb_typeof(e.v) WHEN 'string' THEN e.v #>> '{}' ELSE e.v->>'name' END AS name, e.ord) s
  WHERE coalesce(btrim(s.name), '') <> ''
  ON CONFLICT DO NOTHING;

  -- ---------------- candidate profiles (+ children, skills, resume, resume file) ----------------
  INSERT INTO hr.candidate_profiles (user_id, display_name, headline, current_company, location, total_experience_months,
         has_no_work_experience, highest_education, notice_period, salary_expectation_text, work_mode, job_types,
         preferred_roles, preferred_locations, about_me, motivation, key_strengths, experience_summary, interview_notes,
         self_rating, linkedin_url, github_url, portfolio_url, contact_phone_e164, visibility, question_model,
         question_model_confidence, question_model_reason, onboarding_completed_steps, created_at, updated_at)
  SELECT u.id,
         coalesce(nullif(d->>'resumeFullName', ''), nullif(d->>'fullName', ''), nullif(d->>'name', '')),
         nullif(d->>'currentRole', ''), nullif(d->>'currentCompanyTitle', ''), nullif(d->>'currentLocation', ''),
         CASE WHEN jsonb_typeof(d->'experienceMonths') = 'number' THEN least(840, greatest(0, (d->>'experienceMonths')::numeric))::int END,
         coalesce(hr.try_bool(d->>'noPriorWorkExperience'), false),
         nullif(d->>'highestEducation', ''), nullif(d->>'noticePeriod', ''), nullif(d->>'salaryExpectation', ''),
         CASE lower(coalesce(d->>'workMode', '')) WHEN 'hybrid' THEN 'hybrid' WHEN 'remote' THEN 'remote'
              WHEN 'onsite' THEN 'onsite' WHEN 'on-site' THEN 'onsite' WHEN 'office' THEN 'onsite' END,
         coalesce((SELECT array_agg(CASE k WHEN 'fullTime' THEN 'full_time' WHEN 'partTime' THEN 'part_time'
                                           WHEN 'contract' THEN 'contract' WHEN 'internship' THEN 'internship'
                                           WHEN 'freelance' THEN 'freelance' END)
                   FROM jsonb_each_text(CASE WHEN jsonb_typeof(d->'jobTypes') = 'object' THEN d->'jobTypes' ELSE '{}' END) AS jt(k, v)
                   WHERE v = 'true' AND k IN ('fullTime','partTime','contract','internship','freelance')), '{}'),
         hr.text_array(d->'preferredRoles'), hr.text_array(d->'preferredLocations'),
         nullif(d->>'whoAreYou', ''), nullif(d->>'whatDrivesYou', ''),
         CASE jsonb_typeof(d->'keyStrengths') WHEN 'array' THEN array_to_string(hr.text_array(d->'keyStrengths'), ', ')
              ELSE nullif(d->>'keyStrengths', '') END,
         nullif(d->>'experienceSummary', ''), nullif(d->>'interviewNotes', ''),
         CASE WHEN jsonb_typeof(d->'selfRating') = 'number' THEN least(10, greatest(0, round((d->>'selfRating')::numeric)))::smallint END,
         nullif(d->>'linkedin', ''), nullif(d->>'github', ''), nullif(d->>'portfolio', ''),
         nullif(hr.norm_phone(d->>'contactPhone'), u.phone_e164),
         CASE WHEN coalesce(d->>'profileVisibility', ct.profile_visibility, 'marketplace') IN ('private','organization_only')
              THEN 'private' ELSE 'visible' END,
         CASE WHEN d->>'questionModel' IN ('technical','non_technical') THEN d->>'questionModel' END,
         CASE WHEN d->>'questionModelConfidence' IN ('low','medium','high') THEN d->>'questionModelConfidence' END,
         nullif(d->>'questionModelReason', ''),
         CASE WHEN jsonb_typeof(d->'completedSteps') = 'number' THEN least(20, hr.try_int(d->>'completedSteps'))::smallint
              WHEN jsonb_typeof(d->'completedSteps') = 'array' THEN least(20, jsonb_array_length(d->'completedSteps'))::smallint
              ELSE 0 END,
         coalesce(hr.try_ts(d->>'createdAt'), p.updated_at), p.updated_at
  FROM public.profiles p
  JOIN hr.users u ON u.email = hr.norm_email(p.email)
  LEFT JOIN public.candidate_talent_profiles ct ON ct.user_id = u.legacy_id
  CROSS JOIN LATERAL (SELECT p.data AS d) x
  ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, headline = EXCLUDED.headline,
    current_company = EXCLUDED.current_company, location = EXCLUDED.location,
    total_experience_months = EXCLUDED.total_experience_months, has_no_work_experience = EXCLUDED.has_no_work_experience,
    highest_education = EXCLUDED.highest_education, notice_period = EXCLUDED.notice_period,
    salary_expectation_text = EXCLUDED.salary_expectation_text, work_mode = EXCLUDED.work_mode, job_types = EXCLUDED.job_types,
    preferred_roles = EXCLUDED.preferred_roles, preferred_locations = EXCLUDED.preferred_locations,
    about_me = EXCLUDED.about_me, motivation = EXCLUDED.motivation, key_strengths = EXCLUDED.key_strengths,
    experience_summary = EXCLUDED.experience_summary, interview_notes = EXCLUDED.interview_notes,
    self_rating = EXCLUDED.self_rating, linkedin_url = EXCLUDED.linkedin_url, github_url = EXCLUDED.github_url,
    portfolio_url = EXCLUDED.portfolio_url, contact_phone_e164 = EXCLUDED.contact_phone_e164, visibility = EXCLUDED.visibility,
    question_model = EXCLUDED.question_model, question_model_confidence = EXCLUDED.question_model_confidence,
    question_model_reason = EXCLUDED.question_model_reason, onboarding_completed_steps = EXCLUDED.onboarding_completed_steps;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('candidate_profiles', n);
  v_out := v_out || jsonb_build_object('orphan_profiles_without_user',
    (SELECT count(*) FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM hr.users u WHERE u.email = hr.norm_email(p.email))));

  -- Candidates without a profile row still need one (FK target for skills/experience; visibility default).
  INSERT INTO hr.candidate_profiles (user_id, display_name)
  SELECT u.id, u.full_name FROM hr.users u WHERE u.account_type = 'candidate'
  ON CONFLICT (user_id) DO NOTHING;

  -- children are replaced wholesale for legacy-sourced profiles (they have no stable ids of their own)
  DELETE FROM hr.candidate_work_experiences w USING hr.users u WHERE w.candidate_user_id = u.id AND u.legacy_id IS NOT NULL;
  INSERT INTO hr.candidate_work_experiences (candidate_user_id, position, company, job_title, employment_type, location,
         start_on, end_on, is_current, responsibilities, source)
  SELECT u.id, (e.ord - 1)::smallint, nullif(e.v->>'company', ''), nullif(e.v->>'jobTitle', ''),
         nullif(e.v->>'employmentType', ''), nullif(e.v->>'location', ''), hr.try_date(e.v->>'startDate'),
         CASE WHEN hr.try_date(e.v->>'endDate') >= hr.try_date(e.v->>'startDate') OR hr.try_date(e.v->>'startDate') IS NULL
              THEN hr.try_date(e.v->>'endDate') END,
         coalesce(hr.try_bool(e.v->>'currentlyWorking'), false),
         CASE jsonb_typeof(e.v->'responsibilities') WHEN 'array' THEN array_to_string(hr.text_array(e.v->'responsibilities'), E'\n')
              ELSE nullif(e.v->>'responsibilities', '') END,
         CASE WHEN hr.try_bool(e.v->>'fromResume') THEN 'resume' ELSE 'manual' END
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email),
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.data->'workExperiences') = 'array' THEN p.data->'workExperiences' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE jsonb_typeof(e.v) = 'object';

  DELETE FROM hr.candidate_educations w USING hr.users u WHERE w.candidate_user_id = u.id AND u.legacy_id IS NOT NULL;
  INSERT INTO hr.candidate_educations (candidate_user_id, position, institution, degree, field_of_study, start_year, end_year)
  SELECT u.id, (e.ord - 1)::smallint, nullif(e.v->>'institution', ''), nullif(e.v->>'degree', ''), nullif(e.v->>'field', ''),
         CASE WHEN hr.try_num(e.v->>'startYear') BETWEEN 1950 AND 2100 THEN hr.try_num(e.v->>'startYear')::smallint END,
         CASE WHEN hr.try_num(e.v->>'endYear') BETWEEN 1950 AND 2100 THEN hr.try_num(e.v->>'endYear')::smallint END
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email),
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.data->'education') = 'array' THEN p.data->'education' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE jsonb_typeof(e.v) = 'object';

  DELETE FROM hr.candidate_profile_items w USING hr.users u WHERE w.candidate_user_id = u.id AND u.legacy_id IS NOT NULL;
  INSERT INTO hr.candidate_profile_items (candidate_user_id, kind, position, title, issuer, description)
  SELECT u.id, k.kind, (e.ord - 1)::smallint,
         left(coalesce(nullif(e.v->>'name', ''), nullif(e.v->>'title', ''), e.v #>> '{}'), 500),
         nullif(coalesce(e.v->>'issuer', e.v->>'organization'), ''), nullif(e.v->>'description', '')
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email),
       LATERAL (VALUES ('certification', p.data->'certifications'), ('achievement', p.data->'achievements'),
                       ('award', p.data->'awards'), ('metric', p.data->'metrics')) AS k(kind, arr),
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.arr) = 'array' THEN k.arr ELSE '[]' END) WITH ORDINALITY AS e(v, ord)
  WHERE coalesce(nullif(e.v->>'name', ''), nullif(e.v->>'title', ''), CASE WHEN jsonb_typeof(e.v) = 'string' THEN e.v #>> '{}' END) IS NOT NULL;

  DELETE FROM hr.candidate_skills cs USING hr.users u WHERE cs.candidate_user_id = u.id AND u.legacy_id IS NOT NULL;
  INSERT INTO hr.candidate_skills (candidate_user_id, skill_id, source, position)
  SELECT DISTINCT ON (u.id, hr.ensure_skill(e.v)) u.id, hr.ensure_skill(e.v), 'resume', (e.ord - 1)::smallint
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email),
       LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.data->'skills') = 'array' THEN p.data->'skills' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE btrim(e.v) <> ''
  ON CONFLICT DO NOTHING;

  -- resume file + resume v1 (one current resume per legacy profile)
  INSERT INTO hr.files (id, legacy_ref, storage_provider, bucket, object_key, kind, content_type, original_filename,
                        owner_user_id, status, retention_class, uploaded_at)
  SELECT hr.legacy_uuid('file', 'profile:' || u.legacy_id), 'profiles:' || u.legacy_id,
         coalesce(nullif(p.data->>'storageProvider', ''), 's3'), coalesce(v_bucket, 'UNSET'), p.data->>'resumeStoragePath',
         'resume',
         CASE WHEN lower(p.data->>'resumeStoragePath') LIKE '%.pdf' THEN 'application/pdf'
              WHEN lower(p.data->>'resumeStoragePath') LIKE '%.docx' THEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              WHEN lower(p.data->>'resumeStoragePath') LIKE '%.txt' THEN 'text/plain' ELSE 'application/octet-stream' END,
         left(nullif(p.data->>'resumeName', ''), 255), u.id, 'ready', 'doc-keep', p.updated_at
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email)
  WHERE coalesce(p.data->>'resumeStoragePath', '') <> ''
  ON CONFLICT (id) DO UPDATE SET object_key = EXCLUDED.object_key, original_filename = EXCLUDED.original_filename;

  INSERT INTO hr.resumes (id, candidate_user_id, version, file_id, original_filename, extracted_text, parse_status,
                          parsed_full_name, is_current, created_at)
  SELECT hr.legacy_uuid('resume', u.legacy_id || ':1'), u.id, 1,
         (SELECT f.id FROM hr.files f WHERE f.id = hr.legacy_uuid('file', 'profile:' || u.legacy_id)),
         left(nullif(p.data->>'resumeName', ''), 255), nullif(p.data->>'resumeText', ''),
         CASE WHEN coalesce(p.data->>'resumeText', '') <> '' THEN 'parsed' ELSE 'pending' END,
         nullif(p.data->>'resumeFullName', ''), true, p.updated_at
  FROM public.profiles p JOIN hr.users u ON u.email = hr.norm_email(p.email)
  WHERE coalesce(p.data->>'resumeText', '') <> '' OR coalesce(p.data->>'resumeStoragePath', '') <> ''
  ON CONFLICT (id) DO UPDATE SET file_id = EXCLUDED.file_id, original_filename = EXCLUDED.original_filename,
    extracted_text = EXCLUDED.extracted_text, parse_status = EXCLUDED.parse_status, parsed_full_name = EXCLUDED.parsed_full_name;

  UPDATE hr.candidate_profiles cp SET current_resume_id = r.id
  FROM hr.resumes r WHERE r.candidate_user_id = cp.user_id AND r.is_current AND cp.current_resume_id IS DISTINCT FROM r.id;

  -- ---------------- access grants, talent pool ----------------
  INSERT INTO hr.organization_candidate_access (organization_id, candidate_user_id, reason, granted_at)
  SELECT hr.legacy_uuid('org', a.organization_id), hr.legacy_uuid('user', a.user_id),
         CASE a.access_type WHEN 'application' THEN 'applied' WHEN 'invite' THEN 'invited' WHEN 'interview' THEN 'interviewed'
              ELSE 'granted' END, a.granted_at
  FROM public.organization_talent_access a
  ON CONFLICT (organization_id, candidate_user_id) DO NOTHING;

  INSERT INTO hr.talent_pool_entries (id, legacy_id, organization_id, full_name, email, phone_e164, headline, notes, details,
                                      position, created_at)
  SELECT hr.legacy_uuid('talent', c.id), c.id, hr.legacy_uuid('org', c.organization_id),
         coalesce(nullif(c.data->>'name', ''), nullif(c.data->>'fullName', ''), 'Unnamed'),
         CASE WHEN hr.norm_email(c.data->>'email') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN hr.norm_email(c.data->>'email') END,
         hr.norm_phone(c.data->>'phone'), nullif(c.data->>'role', ''), nullif(c.data->>'notes', ''),
         c.data - ARRAY['name','fullName','email','phone','role','notes'], c.sort_order, c.created_at
  FROM public.confidential_candidates c
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email, phone_e164 = EXCLUDED.phone_e164,
    headline = EXCLUDED.headline, notes = EXCLUDED.notes, details = EXCLUDED.details, position = EXCLUDED.position;

  -- ---------------- applications (employer + candidate copies merged) ----------------
  INSERT INTO hr.applications (id, legacy_id, organization_id, job_id, candidate_user_id, resume_id, status, source,
         applied_at, status_changed_at, withdrawn_at, created_at)
  SELECT hr.legacy_uuid('application', a.id), a.id, hr.legacy_uuid('org', a.organization_id), hr.legacy_uuid('job', a.job_id),
         cu.id, (SELECT r.id FROM hr.resumes r WHERE r.candidate_user_id = cu.id AND r.is_current),
         CASE WHEN a.status IN ('applied','shortlisted','interviewed','rejected','hired','withdrawn') THEN a.status ELSE 'applied' END,
         CASE WHEN a.data->>'source' IN ('invite','invitation') THEN 'invitation'
              WHEN a.data->>'source' IN ('share','share_link','link') THEN 'share_link' ELSE 'job_board' END,
         a.applied_at, a.applied_at,
         CASE WHEN a.status = 'withdrawn' THEN coalesce(hr.try_ts(a.data->>'withdrawnAt'), a.applied_at) END,
         a.applied_at
  FROM public.employer_applications a
  JOIN LATERAL (SELECT u.id FROM hr.users u
                WHERE u.id = hr.legacy_uuid('user', a.candidate_user_id) OR u.email = hr.norm_email(a.candidate_email)
                ORDER BY (u.id = hr.legacy_uuid('user', a.candidate_user_id)) DESC NULLS LAST LIMIT 1) cu ON true
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, withdrawn_at = EXCLUDED.withdrawn_at;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('applications_from_employer', n);

  -- candidate-side rows that have no employer row yet (job still exists)
  INSERT INTO hr.applications (id, legacy_candidate_id, organization_id, job_id, candidate_user_id, status, source, applied_at, created_at)
  SELECT hr.legacy_uuid('candidate_application', ja.email || ':' || ja.id), ja.id, j.organization_id, j.id, u.id,
         CASE WHEN ja.data->>'status' IN ('applied','shortlisted','interviewed','rejected','hired','withdrawn') THEN ja.data->>'status' ELSE 'applied' END,
         'job_board', coalesce(hr.try_ts(ja.data->>'appliedAt'), ja.created_at), ja.created_at
  FROM public.job_applications ja
  JOIN hr.users u ON u.email = hr.norm_email(ja.email)
  JOIN hr.jobs j ON j.legacy_id = ja.data->>'jobId'
  WHERE NOT EXISTS (SELECT 1 FROM hr.applications x WHERE x.job_id = j.id AND x.candidate_user_id = u.id)
    AND coalesce(ja.data->>'status', '') <> 'withdrawn'
  ON CONFLICT DO NOTHING;
  v_out := v_out || jsonb_build_object('orphan_candidate_applications',
    (SELECT count(*) FROM public.job_applications ja
     WHERE NOT EXISTS (SELECT 1 FROM hr.applications x JOIN hr.jobs j ON j.id = x.job_id
                       JOIN hr.users u ON u.id = x.candidate_user_id
                       WHERE j.legacy_id = ja.data->>'jobId' AND u.email = hr.norm_email(ja.email))));

  INSERT INTO hr.application_assessments (application_id, ats_score, ats_confidence, ats_summary, jd_match_score,
         resume_fit_score, resume_skill_coverage, composite_score, strengths, gaps, improvement_tips, matched_skills,
         missing_skills, is_ai_enhanced, breakdown, evaluated_at)
  SELECT hr.legacy_uuid('application', a.id), hr.score100(d->'atsScore'),
         CASE WHEN lower(d->>'atsConfidence') IN ('low','medium','high') THEN lower(d->>'atsConfidence') END,
         nullif(d->>'atsSummary', ''), hr.score100(d->'jdMatchScore'), hr.score100(d->'resumeFitScore'),
         hr.score100(d->'resumeSkillCoverage'), hr.score100(coalesce(d->'compositeInterviewAts', d->'interviewAtsScore')),
         hr.text_array(d->'atsStrengths'), hr.text_array(d->'atsGaps'), hr.text_array(d->'improvementTips'),
         hr.text_array(d->'matchedSkills'), hr.text_array(d->'missingSkills'), coalesce(hr.try_bool(d->>'aiEnhancedAts'), false),
         CASE WHEN jsonb_typeof(d->'atsBreakdown') = 'object' THEN d->'atsBreakdown' END, hr.try_ts(d->>'evaluatedAt')
  FROM public.employer_applications a CROSS JOIN LATERAL (SELECT a.data AS d) x
  WHERE EXISTS (SELECT 1 FROM hr.applications h WHERE h.id = hr.legacy_uuid('application', a.id))
    AND (d ? 'atsScore' OR d ? 'jdMatchScore' OR d ? 'resumeFitScore')
  ON CONFLICT (application_id) DO UPDATE SET ats_score = EXCLUDED.ats_score, ats_confidence = EXCLUDED.ats_confidence,
    ats_summary = EXCLUDED.ats_summary, jd_match_score = EXCLUDED.jd_match_score, resume_fit_score = EXCLUDED.resume_fit_score,
    resume_skill_coverage = EXCLUDED.resume_skill_coverage, composite_score = EXCLUDED.composite_score,
    strengths = EXCLUDED.strengths, gaps = EXCLUDED.gaps, improvement_tips = EXCLUDED.improvement_tips,
    matched_skills = EXCLUDED.matched_skills, missing_skills = EXCLUDED.missing_skills,
    is_ai_enhanced = EXCLUDED.is_ai_enhanced, breakdown = EXCLUDED.breakdown, evaluated_at = EXCLUDED.evaluated_at;

  -- ---------------- invitations + reminders ----------------
  INSERT INTO hr.interview_invitations (id, organization_id, job_id, application_id, candidate_user_id, candidate_email,
         candidate_name, token_hash, scheduled_start, scheduled_end, join_window_minutes, duration_minutes, is_open_invite,
         status, opened_at, email_sent_at, reschedule_count, job_title_snapshot, job_description_snapshot, config,
         created_by_user_id, created_at)
  SELECT hr.legacy_uuid('invitation', hr.sha256_hex(i.token)),
         coalesce(hr.legacy_uuid('org', i.organization_id), j.organization_id),
         j.id, (SELECT a.id FROM hr.applications a WHERE a.legacy_id = i.application_id),
         (SELECT u.id FROM hr.users u WHERE u.email = hr.norm_email(i.candidate_email)),
         hr.norm_email(i.candidate_email), i.candidate_name, hr.sha256_hex(i.token), i.scheduled_start, i.scheduled_end,
         hr.try_int(c->>'joinWindowMinutes'), hr.try_int(c->>'interviewDurationMinutes'), coalesce(hr.try_bool(c->>'openInvite'), false),
         CASE WHEN EXISTS (SELECT 1 FROM public.interview_sessions s WHERE s.data->>'inviteToken' = i.token
                            AND s.data->>'status' = 'completed') THEN 'completed'
              WHEN EXISTS (SELECT 1 FROM public.interview_sessions s WHERE s.data->>'inviteToken' = i.token) THEN 'started'
              WHEN i.scheduled_end < now() THEN 'expired'
              WHEN i.opened_at IS NOT NULL THEN 'opened' ELSE 'scheduled' END,
         i.opened_at, i.email_sent_at, i.reschedule_count, coalesce(i.job_title, c->>'jobTitle'),
         CASE WHEN j.id IS NULL THEN c->>'jobDescription' END,
         jsonb_strip_nulls(jsonb_build_object('primarySkills', c->'primarySkills', 'roleTrack', c->'roleTrack',
                                              'experienceLevel', c->'experienceLevel', 'source', c->'source')),
         hr.legacy_uuid('user', i.created_by_user_id), i.created_at
  FROM public.interview_invites i
  CROSS JOIN LATERAL (SELECT i.context_json AS c) x
  LEFT JOIN hr.jobs j ON j.legacy_id = i.job_id
  WHERE coalesce(hr.legacy_uuid('org', i.organization_id), j.organization_id) IS NOT NULL
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, opened_at = EXCLUDED.opened_at, email_sent_at = EXCLUDED.email_sent_at,
    reschedule_count = EXCLUDED.reschedule_count, scheduled_start = EXCLUDED.scheduled_start, scheduled_end = EXCLUDED.scheduled_end,
    candidate_user_id = EXCLUDED.candidate_user_id;                    -- context_json.resumeText is NOT copied (resume_id instead)
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('interview_invitations', n);
  v_out := v_out || jsonb_build_object('orphan_invites_without_org',
    (SELECT count(*) FROM public.interview_invites i LEFT JOIN hr.jobs j ON j.legacy_id = i.job_id
     WHERE i.organization_id IS NULL AND j.id IS NULL));

  INSERT INTO hr.interview_reminders (invitation_id, kind, channel, due_at, status, sent_at)
  SELECT hr.legacy_uuid('invitation', hr.sha256_hex(i.token)), r.kind, r.channel, r.due_at,
         CASE WHEN r.sent_at IS NOT NULL THEN 'sent' WHEN i.scheduled_start < now() THEN 'skipped' ELSE 'pending' END, r.sent_at
  FROM public.interview_invites i
  CROSS JOIN LATERAL (VALUES
      ('24h', 'email', i.scheduled_start - interval '24 hours', i.reminder_24h_sent_at),
      ('2h',  'email', i.scheduled_start - interval '2 hours',  i.reminder_2h_sent_at),
      (i.reminder_due_kind, 'in_app', i.reminder_due_at, i.reminder_due_at)) AS r(kind, channel, due_at, sent_at)
  WHERE r.kind IN ('24h','2h') AND r.due_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM hr.interview_invitations v WHERE v.id = hr.legacy_uuid('invitation', hr.sha256_hex(i.token)))
  ON CONFLICT (invitation_id, kind, channel) DO UPDATE SET status = EXCLUDED.status, sent_at = EXCLUDED.sent_at;

  -- ---------------- payments + credits ----------------
  INSERT INTO hr.payments (id, legacy_id, user_id, purpose, provider, provider_order_id, provider_payment_id, amount_minor,
                           currency, status, paid_at, created_at)
  SELECT hr.legacy_uuid('payment', p.id), p.id, u.id, 'interview_credit', p.provider, p.provider_order_id, p.provider_payment_id,
         p.amount_paise, upper(p.currency), CASE WHEN p.status IN ('paid','used') THEN 'paid' WHEN p.status = 'failed' THEN 'failed' ELSE 'created' END,
         CASE WHEN p.status IN ('paid','used') THEN coalesce(p.paid_at, p.created_at) END, p.created_at
  FROM public.interview_retake_payments p LEFT JOIN hr.users u ON u.email = hr.norm_email(p.email)
  WHERE p.status <> 'free_used'
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, provider_payment_id = EXCLUDED.provider_payment_id, paid_at = EXCLUDED.paid_at;

  -- credits are inserted after interviews (consumed_by_interview_id) — see below

  -- ---------------- interviews (decompose interview_sessions.data) ----------------
  INSERT INTO hr.interviews (id, legacy_id, candidate_user_id, organization_id, job_id, application_id, invitation_id, resume_id,
         kind, engine, agent, mode, question_mode, question_model, role_title, role_track, experience_level, planned_turn_count,
         duration_minutes, context_key, variety_seed, billing, status, entered_at, started_at, last_activity_at, completed_at,
         ended_early, engine_state, created_at, updated_at)
  SELECT hr.legacy_uuid('interview', s.session_id), s.session_id, cu.id, org.id,
         CASE WHEN org.id IS NOT NULL THEN (SELECT j.id FROM hr.jobs j WHERE j.legacy_id = coalesce(s.job_id, d->>'jobId') AND j.organization_id = org.id) END,
         CASE WHEN org.id IS NOT NULL THEN (SELECT a.id FROM hr.applications a WHERE a.legacy_id = coalesce(s.application_id, d->>'applicationId') AND a.organization_id = org.id) END,
         CASE WHEN org.id IS NOT NULL AND coalesce(d->>'inviteToken', '') <> '' THEN
              (SELECT v.id FROM hr.interview_invitations v WHERE v.token_hash = hr.sha256_hex(d->>'inviteToken') AND v.organization_id = org.id) END,
         (SELECT r.id FROM hr.resumes r WHERE r.candidate_user_id = cu.id AND r.is_current),
         CASE WHEN org.id IS NULL THEN 'career' WHEN coalesce(d->>'inviteToken', '') <> '' THEN 'invitation' ELSE 'job' END,
         CASE WHEN d->>'agent' LIKE 'jd-first%' THEN 'jd_first' WHEN d->>'agent' LIKE 'nontech%' THEN 'nontech' ELSE 'adaptive_llm' END,
         d->>'agent', d->>'mode', d->>'questionMode',
         CASE WHEN d->>'questionModel' IN ('technical','non_technical') THEN d->>'questionModel' END,
         d->>'role', d->>'roleTrack', d->>'level',
         CASE WHEN jsonb_typeof(d->'totalTurns') = 'number' THEN least(100, hr.try_int(d->>'totalTurns'))::smallint END,
         CASE WHEN jsonb_typeof(d->'durationMinutes') = 'number' THEN least(240, greatest(1, hr.try_int(d->>'durationMinutes')))::smallint END,
         d->>'contextKey', d->>'varietySeed',
         CASE WHEN org.id IS NOT NULL THEN 'employer' WHEN d->>'billing' = 'free' THEN 'free'
              WHEN d->>'billing' IN ('paid','credit','retake') THEN 'credit' ELSE 'none' END,
         CASE WHEN d->>'status' IN ('pending','active','completed','abandoned','expired','cancelled','failed') THEN d->>'status'
              WHEN d ? 'result' THEN 'completed' ELSE 'active' END,
         hr.try_ts(d->>'enteredAt'), hr.try_ts(d->>'startedAt'), hr.try_ts(d->>'lastActivityAt'),
         CASE WHEN d->>'status' = 'completed' OR (d->>'status' IS NULL AND d ? 'result')
              THEN coalesce(hr.try_ts(d->>'completedAt'), hr.try_ts(d->>'lastActivityAt'), s.updated_at) END,
         coalesce(hr.try_bool(d#>>'{result,endedEarly}'), false),
         d - ARRAY['id','email','status','mode','agent','questionMode','questionModel','questionModelConfidence','questionModelReason',
                   'role','roleTrack','level','jobId','applicationId','organizationId','inviteToken','careerInterview','billing',
                   'durationMinutes','totalTurns','contextKey','varietySeed','createdAt','enteredAt','startedAt','lastActivityAt',
                   'completedAt','consent','context','integrity','questions','history','answers','reviewEvents','result'],
         coalesce(hr.try_ts(d->>'createdAt'), s.updated_at), s.updated_at
  FROM public.interview_sessions s
  CROSS JOIN LATERAL (SELECT s.data AS d) x
  JOIN LATERAL (SELECT u.id FROM hr.users u
                WHERE u.id = hr.legacy_uuid('user', s.user_id) OR u.email = hr.norm_email(s.email)
                ORDER BY (u.id = hr.legacy_uuid('user', s.user_id)) DESC NULLS LAST LIMIT 1) cu ON true
  LEFT JOIN LATERAL (SELECT o.id FROM hr.organizations o
                     WHERE o.legacy_id = coalesce(s.organization_id, d->>'organizationId') AND NOT o.is_platform) org ON true
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, last_activity_at = EXCLUDED.last_activity_at,
    completed_at = EXCLUDED.completed_at, entered_at = EXCLUDED.entered_at, started_at = EXCLUDED.started_at,
    ended_early = EXCLUDED.ended_early, engine_state = EXCLUDED.engine_state, planned_turn_count = EXCLUDED.planned_turn_count;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('interviews', n);

  INSERT INTO hr.interview_consents (interview_id, consent_version, allows_recording, allows_face_tracking, allows_ai_scoring,
                                     client_accepted_at, recorded_at)
  SELECT i.id, coalesce(s.data#>>'{consent,version}', 'legacy'), coalesce(hr.try_bool(s.data#>>'{consent,recording}'), false),
         coalesce(hr.try_bool(s.data#>>'{consent,faceTracking}'), false), coalesce(hr.try_bool(s.data#>>'{consent,aiScoring}'), false),
         hr.try_ts(s.data#>>'{consent,clientAcceptedAt}'), coalesce(hr.try_ts(s.data#>>'{consent,recordedAt}'), i.created_at)
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
  WHERE jsonb_typeof(s.data->'consent') = 'object'
  ON CONFLICT (interview_id) DO NOTHING;                                -- consent.ip deliberately not copied (D15)

  DELETE FROM hr.interview_questions q USING hr.interviews i WHERE q.interview_id = i.id AND i.legacy_id IS NOT NULL;
  INSERT INTO hr.interview_questions (interview_id, position, text, topic, category, competency, question_kind, focus, hint,
         look_for, keywords, scoring_profile, resume_anchor, jd_target, plan_angle, plan_slot, role_family, source_model)
  SELECT i.id, (e.ord - 1)::smallint, coalesce(e.v->>'text', ''), e.v->>'topic', e.v->>'category', e.v->>'competency',
         e.v->>'questionKind', e.v->>'focus', e.v->>'hint',
         CASE jsonb_typeof(e.v->'lookFor') WHEN 'array' THEN array_to_string(hr.text_array(e.v->'lookFor'), '; ') ELSE e.v->>'lookFor' END,
         hr.text_array(e.v->'keywords'), e.v->>'scoringProfile', e.v->>'resumeAnchor', e.v->>'jdTarget', e.v->>'planAngle',
         e.v->>'planSlot', e.v->>'roleFamily', e.v->>'questionModel'
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.data->'questions') = 'array' THEN s.data->'questions' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE jsonb_typeof(e.v) = 'object';

  -- turns from history[] (cascade removes old evaluations/overrides of legacy interviews before re-insert)
  DELETE FROM hr.interview_turns t USING hr.interviews i WHERE t.interview_id = i.id AND i.legacy_id IS NOT NULL;
  INSERT INTO hr.interview_turns (interview_id, turn_number, question_id, question_text, answer_text, answer_status,
                                  advance_reason, word_count)
  SELECT i.id, h.ord::smallint,
         (SELECT q.id FROM hr.interview_questions q WHERE q.interview_id = i.id AND q.text = h.v->>'question' ORDER BY q.position LIMIT 1),
         coalesce(h.v->>'question', ''), nullif(h.v->>'answer', ''),
         CASE WHEN coalesce(btrim(h.v->>'answer'), '') = '' THEN 'skipped' ELSE 'answered' END,
         h.v->>'advanceReason',
         CASE WHEN coalesce(btrim(h.v->>'answer'), '') = '' THEN 0
              ELSE array_length(regexp_split_to_array(btrim(h.v->>'answer'), '\s+'), 1) END
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.data->'history') = 'array' THEN s.data->'history' ELSE '[]' END)
               WITH ORDINALITY AS h(v, ord)
  WHERE jsonb_typeof(h.v) = 'object';

  -- evaluations from result.answers[] matched by order (fallback: same question text)
  INSERT INTO hr.turn_evaluations (turn_id, score, performance, feedback, keywords_hit, quality_flags, rubric_source,
                                   scoring_profile, rubric_detail)
  SELECT DISTINCT ON (t.id) t.id,
         CASE WHEN jsonb_typeof(a.v->'score') = 'number' THEN greatest(0, least(100, (a.v->>'score')::numeric)) END,
         a.v->>'performance', a.v->>'feedback', hr.text_array(a.v->'keywordsHit'), hr.text_array(a.v->'qualityFlags'),
         a.v->>'rubricSource', a.v->>'scoringProfile', CASE WHEN jsonb_typeof(a.v->'rubrics') IN ('object','array') THEN a.v->'rubrics' END
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.data#>'{result,answers}') = 'array' THEN s.data#>'{result,answers}' ELSE '[]' END)
               WITH ORDINALITY AS a(v, ord),
       hr.interview_turns t
  WHERE t.interview_id = i.id AND (t.turn_number = a.ord OR t.question_text = a.v->>'question')
  ORDER BY t.id, (t.turn_number = a.ord) DESC
  ON CONFLICT (turn_id) DO NOTHING;

  DELETE FROM hr.proctoring_events p USING hr.interviews i WHERE p.interview_id = i.id AND i.legacy_id IS NOT NULL;
  INSERT INTO hr.proctoring_events (interview_id, client_event_id, event_type, severity, level, confidence, message,
         candidate_explanation, is_review_only, start_offset_ms, end_offset_ms, occurred_at)
  SELECT i.id, coalesce(nullif(e.v->>'id', ''), 'legacy-' || e.ord),
         CASE WHEN upper(e.v->>'eventType') ~ '^[A-Z][A-Z0-9_]{1,63}$' THEN upper(e.v->>'eventType') ELSE 'UNKNOWN' END,
         CASE WHEN e.v->>'severity' IN ('info','warn','block') THEN e.v->>'severity' ELSE 'warn' END,
         e.v->>'level',
         CASE WHEN hr.try_num(e.v->>'confidence') BETWEEN 0 AND 1 THEN hr.try_num(e.v->>'confidence') END,
         e.v->>'message', nullif(e.v->>'candidateExplanation', ''), coalesce(hr.try_bool(e.v->>'reviewOnly'), false),
         CASE WHEN hr.try_num(e.v->>'startOffsetMs') >= 0 THEN hr.try_num(e.v->>'startOffsetMs')::int END,
         CASE WHEN hr.try_num(e.v->>'endOffsetMs') >= coalesce(hr.try_num(e.v->>'startOffsetMs'), 0)
              THEN hr.try_num(e.v->>'endOffsetMs')::int END,
         hr.try_ts(e.v->>'timestamp')
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.data->'reviewEvents') = 'array' THEN s.data->'reviewEvents' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE jsonb_typeof(e.v) = 'object'
  ON CONFLICT (interview_id, client_event_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('proctoring_events', n);

  INSERT INTO hr.interview_integrity (interview_id, face_violation_count, max_faces_seen, is_single_person,
         side_look_warning_count, too_far_warning_count, is_camera_off_by_choice, is_banned, ban_reason, ended_early_reason, details)
  SELECT i.id, coalesce(hr.try_num(g->>'faceViolations'), 0)::int, hr.try_num(g->>'maxFacesSeen')::smallint,
         hr.try_bool(g->>'singlePersonOk'), coalesce(hr.try_num(g->>'sideLookWarnings'), 0)::int,
         coalesce(hr.try_num(g->>'tooFarWarnings'), 0)::int, coalesce(hr.try_bool(g->>'cameraOffByChoice'), false),
         coalesce(hr.try_bool(g->>'banned'), false), nullif(g->>'banReason', ''), nullif(g->>'endedEarlyReason', ''),
         g - ARRAY['faceViolations','maxFacesSeen','singlePersonOk','sideLookWarnings','tooFarWarnings','cameraOffByChoice',
                   'banned','banReason','endedEarlyReason']
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
  CROSS JOIN LATERAL (SELECT coalesce(CASE WHEN jsonb_typeof(s.data->'integrity') = 'object' THEN s.data->'integrity' END, '{}'::jsonb)
                          || coalesce(CASE WHEN jsonb_typeof(s.data#>'{result,integrity}') = 'object' THEN s.data#>'{result,integrity}' END, '{}'::jsonb) AS g) y
  WHERE g <> '{}'::jsonb
  ON CONFLICT (interview_id) DO UPDATE SET face_violation_count = EXCLUDED.face_violation_count,
    max_faces_seen = EXCLUDED.max_faces_seen, is_single_person = EXCLUDED.is_single_person, is_banned = EXCLUDED.is_banned,
    ban_reason = EXCLUDED.ban_reason, details = EXCLUDED.details;

  -- reports: session result (verbatim document) ...
  INSERT INTO hr.interview_reports (id, interview_id, overall_score, score_before_penalty, proctor_penalty,
         proctor_deviation_count, resume_fit_score, role_fit_score, career_status, scoring_mode, is_scoring_reliable,
         ended_early, strengths, improvements, document, generated_at)
  SELECT hr.legacy_uuid('report', s.session_id), i.id, hr.score100(r->'overall'), hr.score100(r->'scoreBeforeProctorPenalty'),
         hr.score100(r->'proctorScorePenalty'), hr.try_num(r->>'proctorDeviationCount')::int, hr.score100(r->'resumeFitScore'),
         hr.score100(r#>'{roleSkillsAnalysis,fitScore}'), r#>>'{scorecard,finalCareerStatus}', r#>>'{scoring,mode}',
         hr.try_bool(r#>>'{scoring,reliable}'), coalesce(hr.try_bool(r->>'endedEarly'), false),
         hr.text_array(r->'strengths'), hr.text_array(r->'improvements'), r,
         coalesce(hr.try_ts(r->>'date'), i.completed_at, s.updated_at)
  FROM public.interview_sessions s JOIN hr.interviews i ON i.legacy_id = s.session_id
  CROSS JOIN LATERAL (SELECT s.data->'result' AS r) y
  WHERE jsonb_typeof(r) = 'object'
  ON CONFLICT (id) DO UPDATE SET overall_score = EXCLUDED.overall_score, document = EXCLUDED.document,
    strengths = EXCLUDED.strengths, improvements = EXCLUDED.improvements;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('interview_reports', n);
  -- ... interview_results whose session no longer exists are reported, not invented
  v_out := v_out || jsonb_build_object('orphan_results_without_session',
    (SELECT count(*) FROM public.interview_results ir
     WHERE NOT EXISTS (SELECT 1 FROM public.interview_sessions s WHERE s.session_id = ir.data->>'sessionId')));

  DELETE FROM hr.report_category_scores c USING hr.interview_reports r, hr.interviews i
   WHERE c.report_id = r.id AND r.interview_id = i.id AND i.legacy_id IS NOT NULL;
  INSERT INTO hr.report_category_scores (report_id, position, label, score)
  SELECT r.id, (e.ord - 1)::smallint, coalesce(e.v->>'label', 'category ' || e.ord),
         CASE WHEN jsonb_typeof(e.v->'score') = 'number' THEN greatest(0, least(100, (e.v->>'score')::numeric)) END
  FROM hr.interview_reports r JOIN hr.interviews i ON i.id = r.interview_id AND i.legacy_id IS NOT NULL,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.document->'categories') = 'array' THEN r.document->'categories' ELSE '[]' END)
               WITH ORDINALITY AS e(v, ord)
  WHERE jsonb_typeof(e.v) = 'object';

  UPDATE hr.candidate_profiles cp SET latest_report_id = x.report_id
  FROM (SELECT DISTINCT ON (i.candidate_user_id) i.candidate_user_id, r.id AS report_id
        FROM hr.interview_reports r JOIN hr.interviews i ON i.id = r.interview_id
        ORDER BY i.candidate_user_id, r.generated_at DESC) x
  WHERE cp.user_id = x.candidate_user_id AND cp.latest_report_id IS DISTINCT FROM x.report_id;

  -- ---------------- media files: recordings + artifacts ----------------
  INSERT INTO hr.files (id, legacy_ref, storage_provider, bucket, object_key, kind, content_type, byte_size, original_filename,
                        owner_user_id, organization_id, status, retention_class, uploaded_at, created_at, deleted_at)
  SELECT hr.legacy_uuid('file', 'recording:' || r.id), 'interview_recordings:' || r.id, 's3', coalesce(r.bucket, v_bucket, 'UNSET'),
         r.s3_object_key, 'recording',
         r.content_type, r.file_size_bytes, left(r.original_filename, 255), i.candidate_user_id, i.organization_id,
         CASE WHEN r.status = 'deleted' THEN 'deleted' WHEN r.status IN ('uploaded','ready') THEN 'ready' ELSE 'pending_upload' END,
         'media-30d', CASE WHEN r.status IN ('uploaded','ready') THEN r.updated_at END, r.created_at,
         CASE WHEN r.status = 'deleted' THEN r.updated_at END
  FROM public.interview_recordings r JOIN hr.interviews i ON i.legacy_id = r.interview_id
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, byte_size = EXCLUDED.byte_size, deleted_at = EXCLUDED.deleted_at;

  INSERT INTO hr.interview_recordings (id, legacy_id, interview_id, file_id, media_kind, duration_seconds, status, created_at)
  SELECT hr.legacy_uuid('recording', r.id), r.id, i.id, hr.legacy_uuid('file', 'recording:' || r.id),
         CASE WHEN r.content_type LIKE 'audio/%' THEN 'audio' ELSE 'video' END, r.duration_seconds,
         CASE WHEN r.status IN ('pending','uploading','uploaded','processing','ready','failed','deleted') THEN r.status ELSE 'pending' END,
         r.created_at
  FROM public.interview_recordings r JOIN hr.interviews i ON i.legacy_id = r.interview_id
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, duration_seconds = EXCLUDED.duration_seconds;
  v_out := v_out || jsonb_build_object('orphan_recordings_without_interview',
    (SELECT count(*) FROM public.interview_recordings r WHERE NOT EXISTS (SELECT 1 FROM hr.interviews i WHERE i.legacy_id = r.interview_id)));

  INSERT INTO hr.files (id, legacy_ref, storage_provider, bucket, object_key, kind, content_type, byte_size, owner_user_id,
                        organization_id, status, retention_class, uploaded_at, created_at)
  SELECT hr.legacy_uuid('file', 'artifact:' || a.id), 'interview_artifacts:' || a.id, 's3', coalesce(a.bucket, v_bucket, 'UNSET'),
         a.s3_object_key,
         CASE a.artifact_type WHEN 'transcript' THEN 'transcript' WHEN 'report' THEN 'report' ELSE 'recording' END,
         a.content_type, a.byte_size, i.candidate_user_id, i.organization_id, 'ready',
         CASE WHEN a.artifact_type = 'audio' THEN 'media-30d' ELSE 'doc-keep' END, a.updated_at, a.created_at
  FROM public.interview_artifacts a JOIN hr.interviews i ON i.legacy_id = a.interview_id
  ON CONFLICT (id) DO UPDATE SET byte_size = EXCLUDED.byte_size, object_key = EXCLUDED.object_key;

  UPDATE hr.interview_reports r SET
    pdf_file_id        = coalesce((SELECT hr.legacy_uuid('file', 'artifact:' || a.id) FROM public.interview_artifacts a
                                   WHERE a.interview_id = i.legacy_id AND a.artifact_type = 'report' LIMIT 1), r.pdf_file_id),
    transcript_file_id = coalesce((SELECT hr.legacy_uuid('file', 'artifact:' || a.id) FROM public.interview_artifacts a
                                   WHERE a.interview_id = i.legacy_id AND a.artifact_type = 'transcript' LIMIT 1), r.transcript_file_id)
  FROM hr.interviews i WHERE i.id = r.interview_id AND i.legacy_id IS NOT NULL;

  INSERT INTO hr.interview_recordings (id, legacy_id, interview_id, file_id, media_kind, status, created_at)
  SELECT hr.legacy_uuid('recording', 'artifact:' || a.id), 'artifact:' || a.id, i.id, hr.legacy_uuid('file', 'artifact:' || a.id),
         'audio', 'ready', a.created_at
  FROM public.interview_artifacts a JOIN hr.interviews i ON i.legacy_id = a.interview_id
  WHERE a.artifact_type = 'audio'
  ON CONFLICT (id) DO NOTHING;
  v_out := v_out || jsonb_build_object('files', (SELECT count(*) FROM hr.files),
                                       'files_bucket_unset', (SELECT count(*) FROM hr.files WHERE bucket = 'UNSET'));

  -- ---------------- credits (after interviews) ----------------
  INSERT INTO hr.interview_credits (id, legacy_id, user_id, source, payment_id, granted_at, consumed_at, consumed_by_interview_id)
  SELECT hr.legacy_uuid('credit', p.id), p.id, u.id,
         CASE WHEN p.status = 'free_used' THEN 'free_tier' ELSE 'purchase' END,
         CASE WHEN p.status = 'free_used' THEN NULL ELSE hr.legacy_uuid('payment', p.id) END,
         coalesce(p.paid_at, p.created_at),
         CASE WHEN p.status IN ('used','free_used') THEN coalesce(p.used_at, p.created_at) END,
         (SELECT i.id FROM hr.interviews i WHERE i.legacy_id = p.used_session_id)
  FROM public.interview_retake_payments p JOIN hr.users u ON u.email = hr.norm_email(p.email)
  WHERE p.status IN ('paid','used','free_used')
  ON CONFLICT (id) DO UPDATE SET consumed_at = EXCLUDED.consumed_at, consumed_by_interview_id = EXCLUDED.consumed_by_interview_id;

  UPDATE hr.interviews i SET credit_id = c.id
  FROM hr.interview_credits c WHERE c.consumed_by_interview_id = i.id AND i.credit_id IS DISTINCT FROM c.id;

  -- ---------------- notifications, contact requests ----------------
  INSERT INTO hr.notifications (id, legacy_ref, recipient_user_id, kind, title, job_id, payload, read_at, created_at)
  SELECT hr.legacy_uuid('notification', 'c:' || kv.key || ':' || coalesce(e.v->>'id', e.ord::text)),
         'candidate_alerts:' || kv.key || ':' || coalesce(e.v->>'id', e.ord::text), u.id, 'job_match',
         coalesce(nullif(e.v->>'title', ''), 'New matching job'),
         (SELECT j.id FROM hr.jobs j WHERE j.legacy_id = e.v->>'jobId'),
         jsonb_strip_nulls(jsonb_build_object('company', e.v->'company', 'matchScore', e.v->'matchScore')),
         CASE WHEN hr.try_bool(e.v->>'read') THEN coalesce(hr.try_ts(e.v->>'createdAt'), kv.updated_at) END,
         coalesce(hr.try_ts(e.v->>'createdAt'), kv.updated_at)
  FROM public.app_kv kv JOIN hr.users u ON u.email = hr.norm_email(kv.key),
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(kv.data) = 'array' THEN kv.data ELSE '[]' END) WITH ORDINALITY AS e(v, ord)
  WHERE kv.namespace = 'candidate_alerts' AND jsonb_typeof(e.v) = 'object'
  ON CONFLICT DO NOTHING;

  INSERT INTO hr.notifications (id, legacy_ref, recipient_organization_id, kind, title, job_id, application_id, payload, read_at, created_at)
  SELECT hr.legacy_uuid('notification', 'e:' || kv.key || ':' || coalesce(e.v->>'id', e.ord::text)),
         'employer_alerts:' || kv.key || ':' || coalesce(e.v->>'id', e.ord::text), o.id, 'new_application',
         coalesce('New application: ' || nullif(e.v->>'jobTitle', ''), 'New application'),
         (SELECT j.id FROM hr.jobs j WHERE j.legacy_id = e.v->>'jobId'),
         (SELECT a.id FROM hr.applications a WHERE a.legacy_id = e.v->>'applicationId'),
         jsonb_strip_nulls(jsonb_build_object('hasResume', e.v->'hasResume', 'hasInterviewReport', e.v->'hasInterviewReport')),
         CASE WHEN hr.try_bool(e.v->>'read') THEN coalesce(hr.try_ts(e.v->>'createdAt'), kv.updated_at) END,
         coalesce(hr.try_ts(e.v->>'createdAt'), kv.updated_at)           -- candidate name/e-mail NOT copied: joined via application
  FROM public.app_kv kv JOIN hr.organizations o ON o.legacy_id = kv.key,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(kv.data) = 'array' THEN kv.data ELSE '[]' END) WITH ORDINALITY AS e(v, ord)
  WHERE kv.namespace = 'employer_alerts' AND jsonb_typeof(e.v) = 'object'
  ON CONFLICT DO NOTHING;

  INSERT INTO hr.contact_requests (id, legacy_id, full_name, email, company, message, created_at)
  SELECT hr.legacy_uuid('contact', kv.key), kv.key, kv.data->>'name', hr.norm_email(kv.data->>'email'), kv.data->>'company',
         coalesce(kv.data->>'message', ''), kv.updated_at
  FROM public.app_kv kv
  WHERE kv.namespace = 'contact' AND hr.norm_email(kv.data->>'email') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ON CONFLICT (id) DO NOTHING;

  -- ---------------- audit ----------------
  INSERT INTO hr.audit_events (legacy_id, occurred_at, actor_user_id, organization_id, action, entity_type, entity_id, details)
  SELECT l.id, l.created_at, (SELECT u.id FROM hr.users u WHERE u.legacy_id = l.user_id),
         (SELECT o.id FROM hr.organizations o WHERE o.legacy_id = l.organization_id),
         CASE WHEN l.action ~ '^[a-z_]+(\.[a-z_]+)+$' THEN l.action ELSE 'legacy.' || regexp_replace(lower(l.action), '[^a-z_.]', '_', 'g') END,
         l.entity_type,
         CASE l.entity_type WHEN 'user' THEN (SELECT u.id FROM hr.users u WHERE u.legacy_id = l.entity_id)
                            WHEN 'job' THEN (SELECT j.id FROM hr.jobs j WHERE j.legacy_id = l.entity_id)
                            WHEN 'interview' THEN (SELECT i.id FROM hr.interviews i WHERE i.legacy_id = l.entity_id) END,
         coalesce(l.meta, '{}'::jsonb) - 'ip'                            -- raw IP dropped (D15)
  FROM public.audit_logs l
  ON CONFLICT (legacy_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT; v_out := v_out || jsonb_build_object('audit_events_new', n);

  INSERT INTO hr.llm_usage (organization_id, purpose, model, input_tokens, latency_ms, source, created_at)
  SELECT (SELECT o.id FROM hr.organizations o WHERE o.legacy_id = u.organization_id), u.purpose, u.model, u.tokens, u.latency_ms,
         u.source, u.created_at
  FROM public.assessment_usage u
  WHERE NOT EXISTS (SELECT 1 FROM hr.llm_usage x WHERE x.created_at = u.created_at AND x.purpose = u.purpose AND x.source = u.source);

  RETURN v_out;
END $fn$;

