-- ============================================================================================================
-- 0010_hr_schema.sql — HireRighttt target schema (idempotent; PostgreSQL 15+; uuidv7() used when PG >= 18)
-- ============================================================================================================
CREATE SCHEMA IF NOT EXISTS hr;

-- ---------- helpers ----------
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 180000 THEN
    EXECUTE 'CREATE OR REPLACE FUNCTION hr.new_id() RETURNS uuid LANGUAGE sql VOLATILE PARALLEL SAFE AS $f$ SELECT uuidv7() $f$';
  ELSE
    EXECUTE 'CREATE OR REPLACE FUNCTION hr.new_id() RETURNS uuid LANGUAGE sql VOLATILE PARALLEL SAFE AS $f$ SELECT gen_random_uuid() $f$';
  END IF;
END $$;

-- Deterministic id for a legacy text id (used by back-fill and dual-write so both produce the same uuid).
CREATE OR REPLACE FUNCTION hr.legacy_uuid(p_kind text, p_legacy_id text) RETURNS uuid
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT CASE WHEN p_legacy_id IS NULL OR p_legacy_id = '' THEN NULL
                                                        ELSE md5(p_kind || ':' || p_legacy_id)::uuid END $$;

CREATE OR REPLACE FUNCTION hr.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION hr._add_constraint_once(p_table regclass, p_name text, p_def text) RETURNS void
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = p_table AND conname = p_name) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', p_table, p_name, p_def);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'hr' AND t.typname = 'email_address') THEN
    CREATE DOMAIN hr.email_address AS text
      CHECK (VALUE = lower(btrim(VALUE)) AND VALUE ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(VALUE) <= 320);
  END IF;
END $$;

-- ============================================================================================================
-- A. Identity & auth
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.users (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id          text UNIQUE,                                   -- old public.users.id
  email              hr.email_address NOT NULL,                     -- login e-mail, lower-case, unique
  email_verified_at  timestamptz,
  phone_e164         text CONSTRAINT users_phone_e164_chk CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_verified_at  timestamptz,
  password_hash      text NOT NULL CONSTRAINT users_password_hash_chk CHECK (length(password_hash) > 0), -- scrypt$salt$hash
  full_name          text NOT NULL CONSTRAINT users_full_name_chk CHECK (length(btrim(full_name)) BETWEEN 1 AND 200),
  account_type       text NOT NULL DEFAULT 'candidate'
                     CONSTRAINT users_account_type_chk CHECK (account_type IN ('candidate','employer','platform_admin')),
  status             text NOT NULL DEFAULT 'active'
                     CONSTRAINT users_status_chk CHECK (status IN ('active','suspended','pending_deletion','deleted')),
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON hr.users (email);
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_e164_uq ON hr.users (phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_candidates_recent_ix ON hr.users (created_at DESC)
  WHERE account_type = 'candidate' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS hr.auth_sessions (
  id            uuid PRIMARY KEY DEFAULT hr.new_id(),
  user_id       uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  token_hash    text NOT NULL CONSTRAINT auth_sessions_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'), -- sha256(token)
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  ip_hash       text,                                                -- HMAC-SHA256(ip, IP_HASH_KEY)
  user_agent    text CONSTRAINT auth_sessions_user_agent_chk CHECK (length(user_agent) <= 512)
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_sessions_token_hash_uq ON hr.auth_sessions (token_hash);
CREATE INDEX IF NOT EXISTS auth_sessions_user_id_ix ON hr.auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expires_ix ON hr.auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS hr.password_reset_tokens (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  user_id            uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  token_hash         text NOT NULL CONSTRAINT password_reset_tokens_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at         timestamptz NOT NULL,
  used_at            timestamptz,
  requested_ip_hash  text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_token_hash_uq ON hr.password_reset_tokens (token_hash);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_ix ON hr.password_reset_tokens (user_id);
CREATE INDEX IF NOT EXISTS password_reset_tokens_expires_ix ON hr.password_reset_tokens (expires_at);

CREATE TABLE IF NOT EXISTS hr.email_verification_tokens (
  id          uuid PRIMARY KEY DEFAULT hr.new_id(),
  user_id     uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  email       hr.email_address NOT NULL,                             -- address being verified (may differ after change)
  token_hash  text NOT NULL CONSTRAINT email_verification_tokens_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_verification_tokens_token_hash_uq ON hr.email_verification_tokens (token_hash);
CREATE INDEX IF NOT EXISTS email_verification_tokens_user_id_ix ON hr.email_verification_tokens (user_id);

CREATE TABLE IF NOT EXISTS hr.login_failures (
  email_hash    text PRIMARY KEY CONSTRAINT login_failures_email_hash_chk CHECK (email_hash ~ '^[0-9a-f]{64}$'), -- sha256(lower(email))
  failure_count int NOT NULL DEFAULT 0 CONSTRAINT login_failures_failure_count_chk CHECK (failure_count >= 0),
  window_start  timestamptz NOT NULL DEFAULT now(),
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_failures_updated_ix ON hr.login_failures (updated_at);

-- ============================================================================================================
-- B. Tenancy & billing
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.organizations (
  id             uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id      text UNIQUE,
  name           text NOT NULL CONSTRAINT organizations_name_chk CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  slug           text NOT NULL CONSTRAINT organizations_slug_chk CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  website        text,
  billing_email  hr.email_address,
  logo_file_id   uuid,                                               -- FK added after hr.files exists
  is_platform    boolean NOT NULL DEFAULT false,
  status         text NOT NULL DEFAULT 'active'
                 CONSTRAINT organizations_status_chk CHECK (status IN ('active','suspended','closed')),
  settings       jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT organizations_settings_chk CHECK (jsonb_typeof(settings) = 'object'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS organizations_slug_uq ON hr.organizations (slug);

CREATE TABLE IF NOT EXISTS hr.files (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_ref         text UNIQUE,                                    -- e.g. 'interview_recordings:<id>', 'profiles:<email-hash>'
  storage_provider   text NOT NULL DEFAULT 's3' CONSTRAINT files_storage_provider_chk CHECK (storage_provider IN ('s3','supabase')),
  bucket             text NOT NULL,
  object_key         text NOT NULL CONSTRAINT files_object_key_chk
                     CHECK (length(object_key) BETWEEN 1 AND 1024 AND object_key !~ '(^/|\.\.|//|\\)'),
  -- kinds and retention classes are the ones of HIRERIGHTTT_S3_DESIGN.md (sections 2.2, 2.6, 2.8)
  kind               text NOT NULL CONSTRAINT files_kind_chk CHECK (kind IN
                     ('resume','recording','transcript','report','proctoring','jd','logo','export')),
  content_type       text NOT NULL,
  byte_size          bigint CONSTRAINT files_byte_size_chk CHECK (byte_size >= 0),           -- NULL until upload confirmed
  sha256             text CONSTRAINT files_sha256_chk CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  original_filename  text CONSTRAINT files_original_filename_chk CHECK (length(original_filename) <= 255),
  owner_user_id      uuid REFERENCES hr.users (id) ON DELETE SET NULL, -- data subject / uploader (guard trigger on users)
  organization_id    uuid REFERENCES hr.organizations (id) ON DELETE SET NULL, -- tenant allowed to access; NULL = private to owner
  status             text NOT NULL DEFAULT 'pending_upload' CONSTRAINT files_status_chk
                     CHECK (status IN ('pending_upload','ready','quarantined','missing','deleting','deleted')), -- missing: legacy row, object not found
  retention_class    text NOT NULL DEFAULT 'doc-keep' CONSTRAINT files_retention_class_chk
                     CHECK (retention_class IN ('media-30d','doc-keep','test','tmp')),            -- = S3 tag value 'retention'
  is_current         boolean NOT NULL DEFAULT true,                 -- latest report render / resume version
  legacy_object_key  text,                                          -- key before the S3 re-layout (rollback)
  retain_until       timestamptz,
  legal_hold         boolean NOT NULL DEFAULT false,
  uploaded_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CONSTRAINT files_deleted_consistency_chk CHECK ((status = 'deleted') = (deleted_at IS NOT NULL)),
  CONSTRAINT files_ready_integrity_chk CHECK (status <> 'ready' OR legacy_ref IS NOT NULL
                                              OR (sha256 IS NOT NULL AND byte_size IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS files_location_uq ON hr.files (storage_provider, bucket, object_key);
CREATE INDEX IF NOT EXISTS files_owner_kind_created_ix ON hr.files (owner_user_id, kind, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS files_organization_id_ix ON hr.files (organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS files_retention_ix ON hr.files (retain_until) WHERE deleted_at IS NULL AND NOT legal_hold;
CREATE INDEX IF NOT EXISTS files_sha256_ix ON hr.files (sha256) WHERE sha256 IS NOT NULL;

SELECT hr._add_constraint_once('hr.organizations', 'organizations_logo_file_id_fk',
  'FOREIGN KEY (logo_file_id) REFERENCES hr.files (id) ON DELETE SET NULL');
CREATE INDEX IF NOT EXISTS organizations_logo_file_id_ix ON hr.organizations (logo_file_id) WHERE logo_file_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.organization_members (
  id                  uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id           text UNIQUE,
  organization_id     uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  role                text NOT NULL DEFAULT 'recruiter'
                      CONSTRAINT organization_members_role_chk CHECK (role IN ('owner','admin','recruiter','viewer')),
  is_default          boolean NOT NULL DEFAULT false,                -- replaces users.primary_organization_id
  invited_by_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  joined_at           timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_members_org_user_uq UNIQUE (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS organization_members_user_id_ix ON hr.organization_members (user_id);
CREATE INDEX IF NOT EXISTS organization_members_org_joined_ix ON hr.organization_members (organization_id, joined_at);
CREATE UNIQUE INDEX IF NOT EXISTS organization_members_default_uq ON hr.organization_members (user_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS organization_members_invited_by_ix ON hr.organization_members (invited_by_user_id) WHERE invited_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.organization_invitations (
  id                  uuid PRIMARY KEY DEFAULT hr.new_id(),
  organization_id     uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE CASCADE,
  email               hr.email_address NOT NULL,
  role                text NOT NULL DEFAULT 'recruiter'
                      CONSTRAINT organization_invitations_role_chk CHECK (role IN ('admin','recruiter','viewer')),
  token_hash          text NOT NULL CONSTRAINT organization_invitations_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  expires_at          timestamptz NOT NULL,
  accepted_at         timestamptz,
  accepted_user_id    uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  revoked_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_invitations_token_hash_uq ON hr.organization_invitations (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS organization_invitations_open_uq ON hr.organization_invitations (organization_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS organization_invitations_invited_by_ix ON hr.organization_invitations (invited_by_user_id) WHERE invited_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS organization_invitations_accepted_user_ix ON hr.organization_invitations (accepted_user_id) WHERE accepted_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.subscription_plans (
  id                          uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id                   text UNIQUE,                           -- 'plan-free', 'plan-starter', ...
  code                        text NOT NULL CONSTRAINT subscription_plans_code_chk CHECK (code ~ '^[a-z0-9_]+$'),
  name                        text NOT NULL,
  description                 text,
  price_monthly_minor         bigint NOT NULL DEFAULT 0 CONSTRAINT subscription_plans_price_monthly_chk CHECK (price_monthly_minor >= 0),
  price_yearly_minor          bigint NOT NULL DEFAULT 0 CONSTRAINT subscription_plans_price_yearly_chk CHECK (price_yearly_minor >= 0),
  currency                    char(3) NOT NULL DEFAULT 'USD' CONSTRAINT subscription_plans_currency_chk CHECK (currency ~ '^[A-Z]{3}$'),
  seat_limit                  int CONSTRAINT subscription_plans_seat_limit_chk CHECK (seat_limit >= 0),            -- NULL = unlimited
  active_job_limit            int CONSTRAINT subscription_plans_active_job_limit_chk CHECK (active_job_limit >= 0),
  interviews_per_month_limit  int CONSTRAINT subscription_plans_interviews_limit_chk CHECK (interviews_per_month_limit >= 0),
  talent_pool_limit           int CONSTRAINT subscription_plans_talent_pool_limit_chk CHECK (talent_pool_limit >= 0),
  features                    jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT subscription_plans_features_chk CHECK (jsonb_typeof(features) = 'object'),
  is_public                   boolean NOT NULL DEFAULT true,
  sort_order                  int NOT NULL DEFAULT 0,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_plans_code_uq ON hr.subscription_plans (code);

CREATE TABLE IF NOT EXISTS hr.organization_subscriptions (
  id                        uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id                 text UNIQUE,
  organization_id           uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE CASCADE,
  plan_id                   uuid NOT NULL REFERENCES hr.subscription_plans (id) ON DELETE RESTRICT,
  status                    text NOT NULL DEFAULT 'trialing' CONSTRAINT organization_subscriptions_status_chk
                            CHECK (status IN ('trialing','active','past_due','cancelled','expired')),
  provider                  text NOT NULL DEFAULT 'none' CONSTRAINT organization_subscriptions_provider_chk
                            CHECK (provider IN ('none','stripe','razorpay')),
  provider_customer_id      text,
  provider_subscription_id  text,
  trial_ends_at             timestamptz,
  current_period_start      timestamptz,
  current_period_end        timestamptz,
  cancel_at                 timestamptz,
  cancelled_at              timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_subscriptions_period_chk CHECK (current_period_end IS NULL OR current_period_start IS NULL
                                                         OR current_period_end > current_period_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_subscriptions_current_uq ON hr.organization_subscriptions (organization_id)
  WHERE status IN ('trialing','active','past_due');
CREATE INDEX IF NOT EXISTS organization_subscriptions_org_ix ON hr.organization_subscriptions (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS organization_subscriptions_plan_id_ix ON hr.organization_subscriptions (plan_id);
CREATE UNIQUE INDEX IF NOT EXISTS organization_subscriptions_provider_sub_uq
  ON hr.organization_subscriptions (provider, provider_subscription_id) WHERE provider_subscription_id IS NOT NULL;

-- ============================================================================================================
-- D. Candidates
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.skills (
  id               uuid PRIMARY KEY DEFAULT hr.new_id(),
  name             text NOT NULL CONSTRAINT skills_name_chk CHECK (length(btrim(name)) BETWEEN 1 AND 80),   -- display form
  normalized_name  text NOT NULL CONSTRAINT skills_normalized_name_chk CHECK (normalized_name = lower(btrim(normalized_name))),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS skills_normalized_name_uq ON hr.skills (normalized_name);

CREATE TABLE IF NOT EXISTS hr.candidate_profiles (
  user_id                     uuid PRIMARY KEY REFERENCES hr.users (id) ON DELETE CASCADE,
  display_name                text,                                  -- name shown everywhere (resume name, fix-plan D9)
  headline                    text,                                  -- current role
  current_company             text,
  location                    text,
  total_experience_months     int CONSTRAINT candidate_profiles_experience_chk CHECK (total_experience_months BETWEEN 0 AND 840),
  has_no_work_experience      boolean NOT NULL DEFAULT false,
  highest_education           text,
  notice_period               text,
  salary_expectation_text     text,
  work_mode                   text CONSTRAINT candidate_profiles_work_mode_chk CHECK (work_mode IN ('onsite','remote','hybrid')),
  job_types                   text[] NOT NULL DEFAULT '{}' CONSTRAINT candidate_profiles_job_types_chk
                              CHECK (job_types <@ ARRAY['full_time','part_time','contract','internship','freelance']::text[]),
  preferred_roles             text[] NOT NULL DEFAULT '{}',
  preferred_locations         text[] NOT NULL DEFAULT '{}',
  about_me                    text,                                  -- legacy whoAreYou
  motivation                  text,                                  -- legacy whatDrivesYou
  key_strengths               text,
  experience_summary          text,
  interview_notes             text,
  self_rating                 smallint CONSTRAINT candidate_profiles_self_rating_chk CHECK (self_rating BETWEEN 0 AND 10),
  linkedin_url                text,
  github_url                  text,
  portfolio_url               text,
  contact_phone_e164          text CONSTRAINT candidate_profiles_contact_phone_chk CHECK (contact_phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  visibility                  text NOT NULL DEFAULT 'visible' CONSTRAINT candidate_profiles_visibility_chk CHECK (visibility IN ('visible','private')),
  question_model              text CONSTRAINT candidate_profiles_question_model_chk CHECK (question_model IN ('technical','non_technical')),
  question_model_confidence   text CONSTRAINT candidate_profiles_question_model_confidence_chk CHECK (question_model_confidence IN ('low','medium','high')),
  question_model_reason       text,
  onboarding_completed_steps  smallint NOT NULL DEFAULT 0 CONSTRAINT candidate_profiles_steps_chk CHECK (onboarding_completed_steps BETWEEN 0 AND 20),
  current_resume_id           uuid,                                  -- FK added after hr.resumes
  latest_report_id            uuid,                                  -- FK added after hr.interview_reports (denormalised pointer)
  search_vector               tsvector,                              -- maintained by hr.refresh_candidate_search()
  row_version                 int NOT NULL DEFAULT 1,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  deleted_at                  timestamptz
);
CREATE INDEX IF NOT EXISTS candidate_profiles_search_vector_gin ON hr.candidate_profiles USING gin (search_vector);
CREATE INDEX IF NOT EXISTS candidate_profiles_visible_recent_ix ON hr.candidate_profiles (updated_at DESC)
  WHERE visibility = 'visible' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS candidate_profiles_experience_ix ON hr.candidate_profiles (total_experience_months)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS candidate_profiles_preferred_roles_gin ON hr.candidate_profiles USING gin (preferred_roles);

CREATE TABLE IF NOT EXISTS hr.candidate_work_experiences (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  candidate_user_id  uuid NOT NULL REFERENCES hr.candidate_profiles (user_id) ON DELETE CASCADE,
  position           smallint NOT NULL CONSTRAINT candidate_work_experiences_position_chk CHECK (position >= 0),
  company            text,
  job_title          text,
  employment_type    text,
  location           text,
  start_on           date,
  end_on             date,
  is_current         boolean NOT NULL DEFAULT false,
  responsibilities   text,
  source             text NOT NULL DEFAULT 'manual' CONSTRAINT candidate_work_experiences_source_chk CHECK (source IN ('manual','resume')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_work_experiences_dates_chk CHECK (end_on IS NULL OR start_on IS NULL OR end_on >= start_on),
  CONSTRAINT candidate_work_experiences_position_uq UNIQUE (candidate_user_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS hr.candidate_educations (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  candidate_user_id  uuid NOT NULL REFERENCES hr.candidate_profiles (user_id) ON DELETE CASCADE,
  position           smallint NOT NULL CONSTRAINT candidate_educations_position_chk CHECK (position >= 0),
  institution        text,
  degree             text,
  field_of_study     text,
  start_year         smallint CONSTRAINT candidate_educations_start_year_chk CHECK (start_year BETWEEN 1950 AND 2100),
  end_year           smallint CONSTRAINT candidate_educations_end_year_chk CHECK (end_year BETWEEN 1950 AND 2100),
  grade              text,
  source             text NOT NULL DEFAULT 'manual' CONSTRAINT candidate_educations_source_chk CHECK (source IN ('manual','resume')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_educations_position_uq UNIQUE (candidate_user_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS hr.candidate_profile_items (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  candidate_user_id  uuid NOT NULL REFERENCES hr.candidate_profiles (user_id) ON DELETE CASCADE,
  kind               text NOT NULL CONSTRAINT candidate_profile_items_kind_chk CHECK (kind IN ('certification','achievement','award','metric')),
  position           smallint NOT NULL CONSTRAINT candidate_profile_items_position_chk CHECK (position >= 0),
  title              text NOT NULL,
  issuer             text,
  description        text,
  issued_on          date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_profile_items_position_uq UNIQUE (candidate_user_id, kind, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS hr.candidate_skills (
  candidate_user_id  uuid NOT NULL REFERENCES hr.candidate_profiles (user_id) ON DELETE CASCADE,
  skill_id           uuid NOT NULL REFERENCES hr.skills (id) ON DELETE RESTRICT,
  source             text NOT NULL DEFAULT 'resume' CONSTRAINT candidate_skills_source_chk CHECK (source IN ('resume','manual','interview')),
  years_experience   numeric(4,1) CONSTRAINT candidate_skills_years_chk CHECK (years_experience >= 0),
  position           smallint NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_user_id, skill_id)
);
CREATE INDEX IF NOT EXISTS candidate_skills_skill_ix ON hr.candidate_skills (skill_id);

CREATE TABLE IF NOT EXISTS hr.resumes (
  id                              uuid PRIMARY KEY DEFAULT hr.new_id(),
  candidate_user_id               uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  version                         int NOT NULL CONSTRAINT resumes_version_chk CHECK (version > 0),
  file_id                         uuid REFERENCES hr.files (id) ON DELETE RESTRICT,     -- NULL only for text-only legacy resumes
  original_filename               text,
  content_sha256                  text CONSTRAINT resumes_content_sha256_chk CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  extracted_text                  text,                              -- the ONLY copy of resume text in the database
  parse_status                    text NOT NULL DEFAULT 'pending' CONSTRAINT resumes_parse_status_chk
                                  CHECK (parse_status IN ('pending','parsed','needs_review','failed')),
  parser_version                  text,
  parsed_at                       timestamptz,
  parsed_document                 jsonb CONSTRAINT resumes_parsed_document_chk CHECK (parsed_document IS NULL OR jsonb_typeof(parsed_document) = 'object'),
  parsed_full_name                text,
  parsed_total_experience_months  int,
  is_current                      boolean NOT NULL DEFAULT false,
  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),
  deleted_at                      timestamptz,
  CONSTRAINT resumes_candidate_version_uq UNIQUE (candidate_user_id, version),
  CONSTRAINT resumes_id_candidate_uq UNIQUE (id, candidate_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS resumes_current_uq ON hr.resumes (candidate_user_id) WHERE is_current AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS resumes_file_id_ix ON hr.resumes (file_id) WHERE file_id IS NOT NULL;

SELECT hr._add_constraint_once('hr.candidate_profiles', 'candidate_profiles_current_resume_fk',
  'FOREIGN KEY (current_resume_id, user_id) REFERENCES hr.resumes (id, candidate_user_id) ON DELETE SET NULL (current_resume_id)');
CREATE INDEX IF NOT EXISTS candidate_profiles_current_resume_ix ON hr.candidate_profiles (current_resume_id) WHERE current_resume_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.resume_parse_cache (
  file_sha256     text NOT NULL CONSTRAINT resume_parse_cache_sha_chk CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  parser_version  text NOT NULL,
  extract         jsonb NOT NULL CONSTRAINT resume_parse_cache_extract_chk CHECK (jsonb_typeof(extract) = 'object'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_sha256, parser_version)
);
CREATE INDEX IF NOT EXISTS resume_parse_cache_created_ix ON hr.resume_parse_cache (created_at);

CREATE TABLE IF NOT EXISTS hr.organization_candidate_access (
  organization_id     uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE CASCADE,
  candidate_user_id   uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  reason              text NOT NULL CONSTRAINT organization_candidate_access_reason_chk
                      CHECK (reason IN ('applied','invited','interviewed','granted')),
  granted_by_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  granted_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, candidate_user_id)
);
CREATE INDEX IF NOT EXISTS organization_candidate_access_candidate_ix ON hr.organization_candidate_access (candidate_user_id);

CREATE TABLE IF NOT EXISTS hr.talent_pool_entries (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id          text UNIQUE,
  organization_id    uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE CASCADE,
  candidate_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  full_name          text NOT NULL,
  email              hr.email_address,
  phone_e164         text CONSTRAINT talent_pool_entries_phone_chk CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  headline           text,
  notes              text,
  details            jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT talent_pool_entries_details_chk CHECK (jsonb_typeof(details) = 'object'),
  position           int NOT NULL DEFAULT 0,
  created_by_user_id uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz
);
CREATE INDEX IF NOT EXISTS talent_pool_entries_org_position_ix ON hr.talent_pool_entries (organization_id, position) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS talent_pool_entries_candidate_ix ON hr.talent_pool_entries (candidate_user_id) WHERE candidate_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS talent_pool_entries_created_by_ix ON hr.talent_pool_entries (created_by_user_id) WHERE created_by_user_id IS NOT NULL;

-- ============================================================================================================
-- E. Jobs & applications
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.jobs (
  id                          uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id                   text UNIQUE,
  organization_id             uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE RESTRICT,
  created_by_user_id          uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  title                       text NOT NULL CONSTRAINT jobs_title_chk CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  company_display_name        text NOT NULL,
  role_track                  text,
  experience_level            text,
  location                    text,
  employment_type             text CONSTRAINT jobs_employment_type_chk CHECK (employment_type IN ('full_time','part_time','contract','internship','freelance')),
  description                 text,
  status                      text NOT NULL DEFAULT 'draft' CONSTRAINT jobs_status_chk CHECK (status IN ('draft','published','closed','archived')),
  share_code                  text NOT NULL CONSTRAINT jobs_share_code_chk CHECK (share_code ~ '^[a-z0-9-]{4,64}$'),
  published_at                timestamptz,
  closes_at                   timestamptz,
  closed_at                   timestamptz,
  interview_duration_minutes  smallint CONSTRAINT jobs_interview_duration_chk CHECK (interview_duration_minutes BETWEEN 5 AND 180),
  row_version                 int NOT NULL DEFAULT 1,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  deleted_at                  timestamptz,
  CONSTRAINT jobs_published_at_chk CHECK (status <> 'published' OR published_at IS NOT NULL),
  CONSTRAINT jobs_id_org_uq UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_share_code_uq ON hr.jobs (share_code);
CREATE INDEX IF NOT EXISTS jobs_board_ix ON hr.jobs (published_at DESC) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS jobs_org_status_created_ix ON hr.jobs (organization_id, status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS jobs_created_by_ix ON hr.jobs (created_by_user_id) WHERE created_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.job_skills (
  job_id       uuid NOT NULL REFERENCES hr.jobs (id) ON DELETE CASCADE,
  skill_id     uuid NOT NULL REFERENCES hr.skills (id) ON DELETE RESTRICT,
  is_required  boolean NOT NULL DEFAULT true,
  weight       numeric(4,2) NOT NULL DEFAULT 1 CONSTRAINT job_skills_weight_chk CHECK (weight > 0),
  position     smallint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, skill_id)
);
CREATE INDEX IF NOT EXISTS job_skills_skill_ix ON hr.job_skills (skill_id);

CREATE TABLE IF NOT EXISTS hr.applications (
  id                 uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id          text UNIQUE,                                    -- employer_applications.id
  legacy_candidate_id text UNIQUE,                                   -- job_applications.id (candidate-side copy), if different
  organization_id    uuid NOT NULL,
  job_id             uuid NOT NULL,
  candidate_user_id  uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  resume_id          uuid,
  status             text NOT NULL DEFAULT 'applied' CONSTRAINT applications_status_chk
                     CHECK (status IN ('applied','shortlisted','interviewed','rejected','hired','withdrawn')),
  source             text NOT NULL DEFAULT 'job_board' CONSTRAINT applications_source_chk
                     CHECK (source IN ('job_board','share_link','invitation','employer_added')),
  applied_at         timestamptz NOT NULL DEFAULT now(),
  status_changed_at  timestamptz NOT NULL DEFAULT now(),
  withdrawn_at       timestamptz,
  row_version        int NOT NULL DEFAULT 1,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT applications_job_org_fk FOREIGN KEY (job_id, organization_id) REFERENCES hr.jobs (id, organization_id) ON DELETE RESTRICT,
  CONSTRAINT applications_org_fk FOREIGN KEY (organization_id) REFERENCES hr.organizations (id) ON DELETE RESTRICT,
  CONSTRAINT applications_resume_fk FOREIGN KEY (resume_id, candidate_user_id) REFERENCES hr.resumes (id, candidate_user_id)
                     ON DELETE SET NULL (resume_id),
  CONSTRAINT applications_withdrawn_chk CHECK ((status = 'withdrawn') = (withdrawn_at IS NOT NULL)),
  CONSTRAINT applications_job_candidate_uq UNIQUE (job_id, candidate_user_id),
  CONSTRAINT applications_id_org_uq UNIQUE (id, organization_id)
);
CREATE INDEX IF NOT EXISTS applications_job_applied_ix ON hr.applications (job_id, applied_at DESC);
CREATE INDEX IF NOT EXISTS applications_org_applied_ix ON hr.applications (organization_id, applied_at DESC);
CREATE INDEX IF NOT EXISTS applications_candidate_applied_ix ON hr.applications (candidate_user_id, applied_at DESC);
CREATE INDEX IF NOT EXISTS applications_org_status_ix ON hr.applications (organization_id, status);
CREATE INDEX IF NOT EXISTS applications_resume_ix ON hr.applications (resume_id) WHERE resume_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.application_status_changes (
  id                  uuid PRIMARY KEY DEFAULT hr.new_id(),
  application_id      uuid NOT NULL REFERENCES hr.applications (id) ON DELETE CASCADE,
  from_status         text,
  to_status           text NOT NULL,
  changed_by_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  note                text,
  changed_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS application_status_changes_app_ix ON hr.application_status_changes (application_id, changed_at);
CREATE INDEX IF NOT EXISTS application_status_changes_by_ix ON hr.application_status_changes (changed_by_user_id) WHERE changed_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.application_assessments (
  application_id         uuid PRIMARY KEY REFERENCES hr.applications (id) ON DELETE CASCADE,
  ats_score              smallint CONSTRAINT application_assessments_ats_chk CHECK (ats_score BETWEEN 0 AND 100),
  ats_confidence         text CONSTRAINT application_assessments_conf_chk CHECK (ats_confidence IN ('low','medium','high')),
  ats_summary            text,
  jd_match_score         smallint CONSTRAINT application_assessments_jd_chk CHECK (jd_match_score BETWEEN 0 AND 100),
  resume_fit_score       smallint CONSTRAINT application_assessments_fit_chk CHECK (resume_fit_score BETWEEN 0 AND 100),
  resume_skill_coverage  smallint CONSTRAINT application_assessments_cov_chk CHECK (resume_skill_coverage BETWEEN 0 AND 100),
  composite_score        smallint CONSTRAINT application_assessments_comp_chk CHECK (composite_score BETWEEN 0 AND 100),
  strengths              text[] NOT NULL DEFAULT '{}',
  gaps                   text[] NOT NULL DEFAULT '{}',
  improvement_tips       text[] NOT NULL DEFAULT '{}',
  matched_skills         text[] NOT NULL DEFAULT '{}',
  missing_skills         text[] NOT NULL DEFAULT '{}',
  is_ai_enhanced         boolean NOT NULL DEFAULT false,
  model                  text,
  breakdown              jsonb CONSTRAINT application_assessments_breakdown_chk CHECK (breakdown IS NULL OR jsonb_typeof(breakdown) = 'object'),
  evaluated_at           timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================================================
-- G. Payments (before interviews: interviews.credit_id references credits)
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.payments (
  id                   uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id            text UNIQUE,
  user_id              uuid REFERENCES hr.users (id) ON DELETE SET NULL,           -- kept (statutory) after erasure
  organization_id      uuid REFERENCES hr.organizations (id) ON DELETE SET NULL,
  purpose              text NOT NULL CONSTRAINT payments_purpose_chk CHECK (purpose IN ('interview_credit','subscription')),
  provider             text NOT NULL CONSTRAINT payments_provider_chk CHECK (provider IN ('razorpay','stripe')),
  provider_order_id    text NOT NULL,
  provider_payment_id  text,
  amount_minor         bigint NOT NULL CONSTRAINT payments_amount_chk CHECK (amount_minor >= 0),
  currency             char(3) NOT NULL CONSTRAINT payments_currency_chk CHECK (currency ~ '^[A-Z]{3}$'),
  quantity             int NOT NULL DEFAULT 1 CONSTRAINT payments_quantity_chk CHECK (quantity > 0),
  status               text NOT NULL DEFAULT 'created' CONSTRAINT payments_status_chk CHECK (status IN ('created','paid','failed','refunded')),
  paid_at              timestamptz,
  refunded_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_paid_chk CHECK (status NOT IN ('paid','refunded') OR paid_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_order_uq ON hr.payments (provider, provider_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_payment_uq ON hr.payments (provider, provider_payment_id) WHERE provider_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_user_ix ON hr.payments (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_org_ix ON hr.payments (organization_id, created_at DESC) WHERE organization_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.interview_credits (
  id                        uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id                 text UNIQUE,
  user_id                   uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  source                    text NOT NULL CONSTRAINT interview_credits_source_chk CHECK (source IN ('free_tier','purchase','grant','refund')),
  payment_id                uuid REFERENCES hr.payments (id) ON DELETE RESTRICT,
  granted_at                timestamptz NOT NULL DEFAULT now(),
  expires_at                timestamptz,
  consumed_at               timestamptz,
  consumed_by_interview_id  uuid,                                    -- FK added after hr.interviews
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_credits_purchase_chk CHECK (source <> 'purchase' OR payment_id IS NOT NULL),
  -- an interview may later be deleted (SET NULL) but a consumed credit stays consumed
  CONSTRAINT interview_credits_consumed_chk CHECK (consumed_by_interview_id IS NULL OR consumed_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS interview_credits_free_tier_uq ON hr.interview_credits (user_id) WHERE source = 'free_tier';
CREATE INDEX IF NOT EXISTS interview_credits_available_ix ON hr.interview_credits (user_id, granted_at) WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS interview_credits_payment_ix ON hr.interview_credits (payment_id) WHERE payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS interview_credits_consumed_by_uq ON hr.interview_credits (consumed_by_interview_id)
  WHERE consumed_by_interview_id IS NOT NULL;

-- ============================================================================================================
-- F. Interviews
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.interview_invitations (
  id                        uuid PRIMARY KEY DEFAULT hr.new_id(),
  organization_id           uuid NOT NULL REFERENCES hr.organizations (id) ON DELETE RESTRICT,
  job_id                    uuid,
  application_id            uuid,
  candidate_user_id         uuid REFERENCES hr.users (id) ON DELETE CASCADE,
  candidate_email           hr.email_address NOT NULL,
  candidate_name            text,
  token_hash                text NOT NULL CONSTRAINT interview_invitations_token_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  scheduled_start           timestamptz NOT NULL,
  scheduled_end             timestamptz NOT NULL,
  join_window_minutes       smallint CONSTRAINT interview_invitations_join_window_chk CHECK (join_window_minutes BETWEEN 0 AND 1440),
  duration_minutes          smallint CONSTRAINT interview_invitations_duration_chk CHECK (duration_minutes BETWEEN 5 AND 180),
  is_open_invite            boolean NOT NULL DEFAULT false,
  status                    text NOT NULL DEFAULT 'scheduled' CONSTRAINT interview_invitations_status_chk
                            CHECK (status IN ('scheduled','opened','started','completed','expired','cancelled')),
  opened_at                 timestamptz,
  email_sent_at             timestamptz,
  reschedule_count          smallint NOT NULL DEFAULT 0 CONSTRAINT interview_invitations_reschedule_chk CHECK (reschedule_count >= 0),
  resume_id                 uuid REFERENCES hr.resumes (id) ON DELETE SET NULL,
  job_title_snapshot        text,
  job_description_snapshot  text,                                    -- only when there is no job row (open invite)
  config                    jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT interview_invitations_config_chk CHECK (jsonb_typeof(config) = 'object'),
  created_by_user_id        uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_invitations_window_chk CHECK (scheduled_end > scheduled_start),
  CONSTRAINT interview_invitations_job_fk FOREIGN KEY (job_id, organization_id) REFERENCES hr.jobs (id, organization_id)
                            ON DELETE RESTRICT,
  CONSTRAINT interview_invitations_application_fk FOREIGN KEY (application_id, organization_id)
                            REFERENCES hr.applications (id, organization_id) ON DELETE SET NULL (application_id),
  CONSTRAINT interview_invitations_id_org_uq UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS interview_invitations_token_hash_uq ON hr.interview_invitations (token_hash);
CREATE INDEX IF NOT EXISTS interview_invitations_org_created_ix ON hr.interview_invitations (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS interview_invitations_org_job_created_ix ON hr.interview_invitations (organization_id, job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS interview_invitations_application_ix ON hr.interview_invitations (application_id) WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_invitations_candidate_email_ix ON hr.interview_invitations (candidate_email, scheduled_start DESC);
CREATE INDEX IF NOT EXISTS interview_invitations_candidate_user_ix ON hr.interview_invitations (candidate_user_id) WHERE candidate_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_invitations_resume_ix ON hr.interview_invitations (resume_id) WHERE resume_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_invitations_created_by_ix ON hr.interview_invitations (created_by_user_id) WHERE created_by_user_id IS NOT NULL;
-- one live invitation per application (the idempotent invite of services/interview_invites.py)
CREATE UNIQUE INDEX IF NOT EXISTS interview_invitations_application_live_uq ON hr.interview_invitations (application_id)
  WHERE application_id IS NOT NULL AND status IN ('scheduled','opened');

CREATE TABLE IF NOT EXISTS hr.interview_reminders (
  id             uuid PRIMARY KEY DEFAULT hr.new_id(),
  invitation_id  uuid NOT NULL REFERENCES hr.interview_invitations (id) ON DELETE CASCADE,
  kind           text NOT NULL CONSTRAINT interview_reminders_kind_chk CHECK (kind IN ('24h','2h')),
  channel        text NOT NULL CONSTRAINT interview_reminders_channel_chk CHECK (channel IN ('email','in_app')),
  due_at         timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CONSTRAINT interview_reminders_status_chk CHECK (status IN ('pending','claimed','sent','skipped','failed')),
  claimed_at     timestamptz,
  sent_at        timestamptz,
  last_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_reminders_uq UNIQUE (invitation_id, kind, channel)
);
CREATE INDEX IF NOT EXISTS interview_reminders_due_ix ON hr.interview_reminders (due_at) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS hr.interviews (
  id                         uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id                  text UNIQUE,                            -- interview_sessions.session_id / assessment_sessions.id
  candidate_user_id          uuid NOT NULL REFERENCES hr.users (id) ON DELETE CASCADE,
  organization_id            uuid REFERENCES hr.organizations (id) ON DELETE RESTRICT, -- NULL <=> career interview
  job_id                     uuid,
  application_id             uuid,
  invitation_id              uuid,
  resume_id                  uuid,
  kind                       text NOT NULL CONSTRAINT interviews_kind_chk CHECK (kind IN ('career','job','invitation')),
  engine                     text NOT NULL CONSTRAINT interviews_engine_chk CHECK (engine IN ('adaptive_llm','jd_first','nontech','structured_v1')),
  agent                      text,                                   -- engine variant label, e.g. 'jd-first-jd-alignment'
  mode                       text,
  question_mode              text,
  question_model             text CONSTRAINT interviews_question_model_chk CHECK (question_model IN ('technical','non_technical')),
  role_title                 text,
  role_track                 text,
  experience_level           text,
  planned_turn_count         smallint CONSTRAINT interviews_planned_turns_chk CHECK (planned_turn_count BETWEEN 0 AND 100),
  duration_minutes           smallint CONSTRAINT interviews_duration_chk CHECK (duration_minutes BETWEEN 1 AND 240),
  context_key                text,
  variety_seed               text,
  billing                    text NOT NULL DEFAULT 'none' CONSTRAINT interviews_billing_chk CHECK (billing IN ('free','credit','employer','none')),
  credit_id                  uuid REFERENCES hr.interview_credits (id) ON DELETE SET NULL,
  status                     text NOT NULL DEFAULT 'pending' CONSTRAINT interviews_status_chk
                             CHECK (status IN ('pending','active','completed','abandoned','expired','cancelled','failed')),
  entered_at                 timestamptz,
  started_at                 timestamptz,
  last_activity_at           timestamptz,
  completed_at               timestamptz,
  ended_early                boolean NOT NULL DEFAULT false,
  end_reason                 text,
  plan_model                 text,
  plan_prompt_version        text,
  plan_approved_by_user_id   uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  plan_approved_at           timestamptz,
  engine_state               jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT interviews_engine_state_chk CHECK (jsonb_typeof(engine_state) = 'object'),
  row_version                int NOT NULL DEFAULT 1,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interviews_kind_org_chk CHECK ((kind = 'career') = (organization_id IS NULL)),
  -- composite FKs are not checked when organization_id IS NULL (MATCH SIMPLE): career interviews carry no org links
  CONSTRAINT interviews_career_links_chk CHECK (organization_id IS NOT NULL
                             OR (job_id IS NULL AND application_id IS NULL AND invitation_id IS NULL)),
  CONSTRAINT interviews_completed_chk CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CONSTRAINT interviews_job_fk FOREIGN KEY (job_id, organization_id) REFERENCES hr.jobs (id, organization_id) ON DELETE RESTRICT,
  CONSTRAINT interviews_application_fk FOREIGN KEY (application_id, organization_id)
                             REFERENCES hr.applications (id, organization_id) ON DELETE SET NULL (application_id),
  CONSTRAINT interviews_invitation_fk FOREIGN KEY (invitation_id, organization_id)
                             REFERENCES hr.interview_invitations (id, organization_id) ON DELETE SET NULL (invitation_id),
  CONSTRAINT interviews_resume_fk FOREIGN KEY (resume_id, candidate_user_id) REFERENCES hr.resumes (id, candidate_user_id)
                             ON DELETE SET NULL (resume_id)
);
CREATE INDEX IF NOT EXISTS interviews_candidate_created_ix ON hr.interviews (candidate_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS interviews_candidate_career_done_ix ON hr.interviews (candidate_user_id) WHERE kind = 'career' AND status = 'completed';
CREATE INDEX IF NOT EXISTS interviews_org_created_ix ON hr.interviews (organization_id, created_at DESC) WHERE organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_org_active_ix ON hr.interviews (organization_id, last_activity_at DESC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS interviews_job_ix ON hr.interviews (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_application_ix ON hr.interviews (application_id) WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_invitation_ix ON hr.interviews (invitation_id) WHERE invitation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_resume_ix ON hr.interviews (resume_id) WHERE resume_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_credit_ix ON hr.interviews (credit_id) WHERE credit_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interviews_sweep_ix ON hr.interviews (status, last_activity_at) WHERE status IN ('pending','active');
CREATE INDEX IF NOT EXISTS interviews_approved_by_ix ON hr.interviews (plan_approved_by_user_id) WHERE plan_approved_by_user_id IS NOT NULL;

SELECT hr._add_constraint_once('hr.interview_credits', 'interview_credits_consumed_by_interview_fk',
  'FOREIGN KEY (consumed_by_interview_id) REFERENCES hr.interviews (id) ON DELETE SET NULL');

CREATE TABLE IF NOT EXISTS hr.interview_consents (
  interview_id          uuid PRIMARY KEY REFERENCES hr.interviews (id) ON DELETE CASCADE,
  consent_version       text NOT NULL,
  allows_recording      boolean NOT NULL,
  allows_face_tracking  boolean NOT NULL,
  allows_ai_scoring     boolean NOT NULL,
  client_accepted_at    timestamptz,
  recorded_at           timestamptz NOT NULL DEFAULT now(),
  ip_hash               text
);

CREATE TABLE IF NOT EXISTS hr.interview_questions (
  id               uuid PRIMARY KEY DEFAULT hr.new_id(),
  interview_id     uuid NOT NULL REFERENCES hr.interviews (id) ON DELETE CASCADE,
  position         smallint NOT NULL CONSTRAINT interview_questions_position_chk CHECK (position >= 0),
  text             text NOT NULL,
  topic            text,
  category         text,
  competency       text,
  question_kind    text,
  focus            text,
  hint             text,
  look_for         text,
  keywords         text[] NOT NULL DEFAULT '{}',
  scoring_profile  text,
  resume_anchor    text,
  jd_target        text,
  plan_angle       text,
  plan_slot        text,
  role_family      text,
  source_model     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_questions_interview_position_uq UNIQUE (interview_id, position)
);

CREATE TABLE IF NOT EXISTS hr.interview_turns (
  id                  uuid PRIMARY KEY DEFAULT hr.new_id(),
  interview_id        uuid NOT NULL REFERENCES hr.interviews (id) ON DELETE CASCADE,
  turn_number         smallint NOT NULL CONSTRAINT interview_turns_turn_number_chk CHECK (turn_number >= 1),
  question_id         uuid REFERENCES hr.interview_questions (id) ON DELETE SET NULL,
  question_text       text NOT NULL,                                 -- as actually asked (adaptive engine rephrases)
  answer_text         text,
  answer_status       text NOT NULL DEFAULT 'answered' CONSTRAINT interview_turns_answer_status_chk
                      CHECK (answer_status IN ('pending','answered','skipped','timed_out')),
  advance_reason      text,
  request_id          text,                                          -- client idempotency key
  word_count          int CONSTRAINT interview_turns_word_count_chk CHECK (word_count >= 0),
  asked_at            timestamptz,
  answered_at         timestamptz,
  answer_duration_ms  int CONSTRAINT interview_turns_duration_chk CHECK (answer_duration_ms >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_turns_interview_turn_uq UNIQUE (interview_id, turn_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS interview_turns_request_uq ON hr.interview_turns (interview_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_turns_question_ix ON hr.interview_turns (question_id) WHERE question_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.turn_evaluations (
  id               uuid PRIMARY KEY DEFAULT hr.new_id(),
  turn_id          uuid NOT NULL REFERENCES hr.interview_turns (id) ON DELETE CASCADE,
  score            numeric(5,2) CONSTRAINT turn_evaluations_score_chk CHECK (score BETWEEN 0 AND 100),
  performance      text,
  feedback         text,
  keywords_hit     text[] NOT NULL DEFAULT '{}',
  quality_flags    text[] NOT NULL DEFAULT '{}',
  rubric_source    text,
  scoring_profile  text,
  rubric_detail    jsonb CONSTRAINT turn_evaluations_rubric_detail_chk CHECK (rubric_detail IS NULL OR jsonb_typeof(rubric_detail) IN ('object','array')),
  model            text,
  prompt_version   text,
  rubric_version   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT turn_evaluations_turn_uq UNIQUE (turn_id)
);

CREATE TABLE IF NOT EXISTS hr.evaluation_overrides (
  id                uuid PRIMARY KEY DEFAULT hr.new_id(),
  evaluation_id     uuid NOT NULL REFERENCES hr.turn_evaluations (id) ON DELETE CASCADE,
  reviewer_user_id  uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  score             numeric(5,2) NOT NULL CONSTRAINT evaluation_overrides_score_chk CHECK (score BETWEEN 0 AND 100),
  reason            text NOT NULL CONSTRAINT evaluation_overrides_reason_chk CHECK (length(btrim(reason)) > 0),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evaluation_overrides_evaluation_ix ON hr.evaluation_overrides (evaluation_id, created_at);
CREATE INDEX IF NOT EXISTS evaluation_overrides_reviewer_ix ON hr.evaluation_overrides (reviewer_user_id) WHERE reviewer_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.proctoring_events (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  interview_id           uuid NOT NULL REFERENCES hr.interviews (id) ON DELETE CASCADE,
  client_event_id        text NOT NULL,
  event_type             text NOT NULL CONSTRAINT proctoring_events_type_chk CHECK (event_type ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  severity               text NOT NULL CONSTRAINT proctoring_events_severity_chk CHECK (severity IN ('info','warn','block')),
  level                  text,
  confidence             numeric(5,4) CONSTRAINT proctoring_events_confidence_chk CHECK (confidence BETWEEN 0 AND 1),
  message                text,
  candidate_explanation  text,
  is_review_only         boolean NOT NULL DEFAULT false,
  start_offset_ms        int CONSTRAINT proctoring_events_start_chk CHECK (start_offset_ms >= 0),
  end_offset_ms          int,
  occurred_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proctoring_events_offsets_chk CHECK (end_offset_ms IS NULL OR start_offset_ms IS NULL OR end_offset_ms >= start_offset_ms),
  CONSTRAINT proctoring_events_client_uq UNIQUE (interview_id, client_event_id)
);
CREATE INDEX IF NOT EXISTS proctoring_events_interview_offset_ix ON hr.proctoring_events (interview_id, start_offset_ms);

CREATE TABLE IF NOT EXISTS hr.interview_integrity (
  interview_id              uuid PRIMARY KEY REFERENCES hr.interviews (id) ON DELETE CASCADE,
  face_violation_count      int NOT NULL DEFAULT 0 CONSTRAINT interview_integrity_face_chk CHECK (face_violation_count >= 0),
  max_faces_seen            smallint CONSTRAINT interview_integrity_max_faces_chk CHECK (max_faces_seen >= 0),
  is_single_person          boolean,
  side_look_warning_count   int NOT NULL DEFAULT 0,
  too_far_warning_count     int NOT NULL DEFAULT 0,
  is_camera_off_by_choice   boolean NOT NULL DEFAULT false,
  is_banned                 boolean NOT NULL DEFAULT false,
  ban_reason                text,
  ended_early_reason        text,
  details                   jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT interview_integrity_details_chk CHECK (jsonb_typeof(details) = 'object'),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr.interview_recordings (
  id                uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id         text UNIQUE,
  interview_id      uuid NOT NULL REFERENCES hr.interviews (id) ON DELETE CASCADE,
  file_id           uuid NOT NULL REFERENCES hr.files (id) ON DELETE RESTRICT,
  media_kind        text NOT NULL DEFAULT 'video' CONSTRAINT interview_recordings_media_kind_chk CHECK (media_kind IN ('video','audio')),
  duration_seconds  numeric(8,2) CONSTRAINT interview_recordings_duration_chk CHECK (duration_seconds >= 0),
  status            text NOT NULL DEFAULT 'pending' CONSTRAINT interview_recordings_status_chk
                    CHECK (status IN ('pending','uploading','uploaded','processing','ready','failed','deleted')),
  recording_started_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_recordings_file_uq UNIQUE (file_id)
);
CREATE INDEX IF NOT EXISTS interview_recordings_interview_ix ON hr.interview_recordings (interview_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hr.interview_reports (
  id                       uuid PRIMARY KEY DEFAULT hr.new_id(),
  interview_id             uuid NOT NULL REFERENCES hr.interviews (id) ON DELETE CASCADE,
  overall_score            smallint CONSTRAINT interview_reports_overall_chk CHECK (overall_score BETWEEN 0 AND 100),
  score_before_penalty     smallint CONSTRAINT interview_reports_before_chk CHECK (score_before_penalty BETWEEN 0 AND 100),
  proctor_penalty          smallint CONSTRAINT interview_reports_penalty_chk CHECK (proctor_penalty BETWEEN 0 AND 100),
  proctor_deviation_count  int CONSTRAINT interview_reports_deviation_chk CHECK (proctor_deviation_count >= 0),
  resume_fit_score         smallint CONSTRAINT interview_reports_resume_fit_chk CHECK (resume_fit_score BETWEEN 0 AND 100),
  role_fit_score           smallint CONSTRAINT interview_reports_role_fit_chk CHECK (role_fit_score BETWEEN 0 AND 100),
  career_status            text,
  scoring_mode             text,
  is_scoring_reliable      boolean,
  ended_early              boolean NOT NULL DEFAULT false,
  strengths                text[] NOT NULL DEFAULT '{}',
  improvements             text[] NOT NULL DEFAULT '{}',
  document                 jsonb NOT NULL CONSTRAINT interview_reports_document_chk CHECK (jsonb_typeof(document) = 'object'), -- frozen UI payload
  report_schema_version    smallint NOT NULL DEFAULT 1,
  pdf_file_id              uuid REFERENCES hr.files (id) ON DELETE RESTRICT,
  transcript_file_id       uuid REFERENCES hr.files (id) ON DELETE RESTRICT,
  model                    text,
  generated_at             timestamptz NOT NULL DEFAULT now(),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interview_reports_interview_uq UNIQUE (interview_id)
);
CREATE INDEX IF NOT EXISTS interview_reports_pdf_file_ix ON hr.interview_reports (pdf_file_id) WHERE pdf_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_reports_transcript_file_ix ON hr.interview_reports (transcript_file_id) WHERE transcript_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS interview_reports_overall_ix ON hr.interview_reports (overall_score DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS hr.report_category_scores (
  report_id  uuid NOT NULL REFERENCES hr.interview_reports (id) ON DELETE CASCADE,
  position   smallint NOT NULL CONSTRAINT report_category_scores_position_chk CHECK (position >= 0),
  label      text NOT NULL,
  score      numeric(5,2) CONSTRAINT report_category_scores_score_chk CHECK (score BETWEEN 0 AND 100),
  PRIMARY KEY (report_id, position)
);

SELECT hr._add_constraint_once('hr.candidate_profiles', 'candidate_profiles_latest_report_fk',
  'FOREIGN KEY (latest_report_id) REFERENCES hr.interview_reports (id) ON DELETE SET NULL');
CREATE INDEX IF NOT EXISTS candidate_profiles_latest_report_ix ON hr.candidate_profiles (latest_report_id) WHERE latest_report_id IS NOT NULL;

-- ============================================================================================================
-- H. Notifications
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.notifications (
  id                         uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_ref                 text UNIQUE,                            -- 'candidate_alerts:<key>:<item id>'
  recipient_user_id          uuid REFERENCES hr.users (id) ON DELETE CASCADE,
  recipient_organization_id  uuid REFERENCES hr.organizations (id) ON DELETE CASCADE,
  kind                       text NOT NULL CONSTRAINT notifications_kind_chk CHECK (kind IN
                             ('job_match','new_application','application_status','interview_invitation','reminder_due','report_ready','system')),
  title                      text NOT NULL,
  body                       text,
  job_id                     uuid REFERENCES hr.jobs (id) ON DELETE CASCADE,
  application_id             uuid REFERENCES hr.applications (id) ON DELETE CASCADE,
  interview_id               uuid REFERENCES hr.interviews (id) ON DELETE CASCADE,
  payload                    jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT notifications_payload_chk CHECK (jsonb_typeof(payload) = 'object'),
  read_at                    timestamptz,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_one_recipient_chk CHECK (num_nonnulls(recipient_user_id, recipient_organization_id) = 1)
);
CREATE INDEX IF NOT EXISTS notifications_user_created_ix ON hr.notifications (recipient_user_id, created_at DESC) WHERE recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_org_created_ix ON hr.notifications (recipient_organization_id, created_at DESC) WHERE recipient_organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_user_unread_ix ON hr.notifications (recipient_user_id) WHERE read_at IS NULL AND recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_org_unread_ix ON hr.notifications (recipient_organization_id) WHERE read_at IS NULL AND recipient_organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_job_ix ON hr.notifications (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_application_ix ON hr.notifications (application_id) WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_interview_ix ON hr.notifications (interview_id) WHERE interview_id IS NOT NULL;
-- one job-match alert per candidate x job (queue_candidate_job_alerts dedupe)
CREATE UNIQUE INDEX IF NOT EXISTS notifications_job_match_uq ON hr.notifications (recipient_user_id, job_id) WHERE kind = 'job_match';

CREATE TABLE IF NOT EXISTS hr.email_outbox (
  id                   uuid PRIMARY KEY DEFAULT hr.new_id(),
  to_email             hr.email_address NOT NULL,
  template             text NOT NULL,
  payload              jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT email_outbox_payload_chk CHECK (jsonb_typeof(payload) = 'object'),
  status               text NOT NULL DEFAULT 'queued' CONSTRAINT email_outbox_status_chk CHECK (status IN ('queued','sending','sent','failed','cancelled')),
  attempt_count        smallint NOT NULL DEFAULT 0,
  next_attempt_at      timestamptz NOT NULL DEFAULT now(),
  sent_at              timestamptz,
  provider             text,
  provider_message_id  text,
  last_error           text,
  invitation_id        uuid REFERENCES hr.interview_invitations (id) ON DELETE SET NULL,
  reminder_id          uuid REFERENCES hr.interview_reminders (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_outbox_due_ix ON hr.email_outbox (next_attempt_at) WHERE status IN ('queued','failed');
CREATE INDEX IF NOT EXISTS email_outbox_to_ix ON hr.email_outbox (to_email);
CREATE INDEX IF NOT EXISTS email_outbox_invitation_ix ON hr.email_outbox (invitation_id) WHERE invitation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_outbox_reminder_ix ON hr.email_outbox (reminder_id) WHERE reminder_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr.contact_requests (
  id          uuid PRIMARY KEY DEFAULT hr.new_id(),
  legacy_id   text UNIQUE,
  full_name   text,
  email       hr.email_address NOT NULL,
  company     text,
  message     text NOT NULL,
  handled_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_requests_created_ix ON hr.contact_requests (created_at DESC);

-- ============================================================================================================
-- I. Audit & ops
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS hr.audit_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  legacy_id        uuid UNIQUE,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  actor_user_id    uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  organization_id  uuid REFERENCES hr.organizations (id) ON DELETE SET NULL,
  action           text NOT NULL CONSTRAINT audit_events_action_chk CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  entity_type      text,
  entity_id        uuid,
  ip_hash          text,
  details          jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT audit_events_details_chk CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX IF NOT EXISTS audit_events_org_occurred_ix ON hr.audit_events (organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_action_occurred_ix ON hr.audit_events (action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_ix ON hr.audit_events (actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_events_entity_ix ON hr.audit_events (entity_type, entity_id) WHERE entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_events_occurred_brin ON hr.audit_events USING brin (occurred_at);

CREATE TABLE IF NOT EXISTS hr.llm_usage (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid REFERENCES hr.organizations (id) ON DELETE SET NULL,
  interview_id     uuid REFERENCES hr.interviews (id) ON DELETE SET NULL,
  purpose          text NOT NULL,
  model            text,
  input_tokens     int NOT NULL DEFAULT 0 CONSTRAINT llm_usage_input_chk CHECK (input_tokens >= 0),
  output_tokens    int NOT NULL DEFAULT 0 CONSTRAINT llm_usage_output_chk CHECK (output_tokens >= 0),
  latency_ms       int NOT NULL CONSTRAINT llm_usage_latency_chk CHECK (latency_ms >= 0),
  source           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS llm_usage_org_created_ix ON hr.llm_usage (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS llm_usage_interview_ix ON hr.llm_usage (interview_id) WHERE interview_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS llm_usage_created_brin ON hr.llm_usage USING brin (created_at);

CREATE TABLE IF NOT EXISTS hr.data_deletion_requests (
  id                   uuid PRIMARY KEY DEFAULT hr.new_id(),
  user_id              uuid REFERENCES hr.users (id) ON DELETE SET NULL,
  email_hash           text NOT NULL CONSTRAINT data_deletion_requests_email_hash_chk CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  requested_by         text NOT NULL CONSTRAINT data_deletion_requests_by_chk CHECK (requested_by IN ('self','admin','retention')),
  status               text NOT NULL DEFAULT 'received' CONSTRAINT data_deletion_requests_status_chk
                       CHECK (status IN ('received','purging_files','purging_rows','completed','failed')),
  files_deleted_count  int NOT NULL DEFAULT 0,
  last_error           text,
  requested_at         timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_deletion_requests_status_ix ON hr.data_deletion_requests (status, requested_at);
CREATE INDEX IF NOT EXISTS data_deletion_requests_user_ix ON hr.data_deletion_requests (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS data_deletion_requests_email_hash_ix ON hr.data_deletion_requests (email_hash);

-- ============================================================================================================
-- Triggers
-- ============================================================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','login_failures','organizations','files','organization_members','organization_invitations','subscription_plans',
    'organization_subscriptions','candidate_profiles','candidate_work_experiences','candidate_educations','candidate_profile_items',
    'resumes','talent_pool_entries','jobs','applications','application_assessments','payments','interview_credits',
    'interview_invitations','interview_reminders','interviews','interview_turns','interview_integrity','interview_recordings',
    'interview_reports','email_outbox','data_deletion_requests']
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER %I BEFORE UPDATE ON hr.%I FOR EACH ROW EXECUTE FUNCTION hr.set_updated_at()',
                   t || '_set_updated_at', t);
  END LOOP;
END $$;

-- Full-text vector for talent search: profile text (A/B/C), skills (A), current resume text (D).
CREATE OR REPLACE FUNCTION hr.refresh_candidate_search(p_user_id uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE hr.candidate_profiles cp SET search_vector =
      setweight(to_tsvector('english', coalesce(cp.display_name, '')), 'A')
   || setweight(to_tsvector('english', coalesce((SELECT string_agg(s.name, ' ') FROM hr.candidate_skills cs
                                                 JOIN hr.skills s ON s.id = cs.skill_id
                                                 WHERE cs.candidate_user_id = cp.user_id), '')), 'A')
   || setweight(to_tsvector('english', coalesce(cp.headline, '') || ' ' || array_to_string(cp.preferred_roles, ' ')), 'B')
   || setweight(to_tsvector('english', coalesce(cp.experience_summary, '') || ' ' || coalesce(cp.key_strengths, '')
                                       || ' ' || coalesce(cp.about_me, '')), 'B')
   || setweight(to_tsvector('english', coalesce(cp.location, '')), 'C')
   || setweight(to_tsvector('english', coalesce((SELECT left(r.extracted_text, 20000) FROM hr.resumes r
                                                 WHERE r.id = cp.current_resume_id), '')), 'D')
  WHERE cp.user_id = p_user_id
$$;

CREATE OR REPLACE FUNCTION hr.candidate_search_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'candidate_profiles' THEN
    PERFORM hr.refresh_candidate_search(NEW.user_id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM hr.refresh_candidate_search(OLD.candidate_user_id);
  ELSE
    PERFORM hr.refresh_candidate_search(NEW.candidate_user_id);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER candidate_profiles_search AFTER INSERT OR UPDATE OF
  display_name, headline, preferred_roles, experience_summary, key_strengths, about_me, location, current_resume_id
  ON hr.candidate_profiles FOR EACH ROW EXECUTE FUNCTION hr.candidate_search_trigger();
CREATE OR REPLACE TRIGGER candidate_skills_search AFTER INSERT OR UPDATE OR DELETE
  ON hr.candidate_skills FOR EACH ROW EXECUTE FUNCTION hr.candidate_search_trigger();
CREATE OR REPLACE TRIGGER resumes_search AFTER UPDATE OF extracted_text, is_current
  ON hr.resumes FOR EACH ROW EXECUTE FUNCTION hr.candidate_search_trigger();

-- Erasure guard: a user cannot be deleted while any of their S3 objects is still live (section 3.4).
CREATE OR REPLACE FUNCTION hr.users_block_delete_with_live_files() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM hr.files f WHERE f.owner_user_id = OLD.id AND f.status <> 'deleted') THEN
    RAISE EXCEPTION 'user % still owns live files; purge S3 objects first', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER users_block_delete_with_live_files BEFORE DELETE ON hr.users
  FOR EACH ROW EXECUTE FUNCTION hr.users_block_delete_with_live_files();

-- ============================================================================================================
-- Access rule (owner decision): employer may view a candidate's contact, resume, reports (section 3.3)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION hr.employer_can_view_candidate(p_organization_id uuid, p_candidate_user_id uuid)
  RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM hr.users u
    JOIN hr.candidate_profiles cp ON cp.user_id = u.id
    WHERE u.id = p_candidate_user_id
      AND u.account_type = 'candidate' AND u.status = 'active' AND u.deleted_at IS NULL AND cp.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM hr.organization_members m
                      WHERE m.user_id = u.id AND m.role IN ('owner','admin','recruiter'))
      AND (cp.visibility = 'visible'
           OR EXISTS (SELECT 1 FROM hr.organization_candidate_access a
                      WHERE a.organization_id = p_organization_id AND a.candidate_user_id = u.id))
  )
$$;

-- ============================================================================================================
-- Row-Level Security: policies prepared, NOT enabled (decision D4). Enable per table with
--   ALTER TABLE hr.<t> ENABLE ROW LEVEL SECURITY;  once the data layer sets app.organization_id per transaction.
-- ============================================================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['jobs','applications','interview_invitations','talent_pool_entries','organization_subscriptions']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON hr.%I', t || '_tenant', t);
    EXECUTE format($p$CREATE POLICY %I ON hr.%I USING (
        current_setting('app.bypass_rls', true) = 'on'
        OR organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)$p$, t || '_tenant', t);
  END LOOP;
END $$;
