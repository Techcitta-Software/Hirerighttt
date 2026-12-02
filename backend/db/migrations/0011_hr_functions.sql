-- ============================================================================================================
-- 0011_hr_functions.sql — conversion helpers (pure, exception-safe)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION hr.sha256_hex(p text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN p IS NULL THEN NULL ELSE encode(sha256(convert_to(p, 'UTF8')), 'hex') END $$;

CREATE OR REPLACE FUNCTION hr.norm_email(p text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT nullif(lower(btrim(p)), '') $$;

-- Decision D6: 10-digit and 91-prefixed 12-digit numbers are Indian; anything else that is not E.164 -> NULL.
CREATE OR REPLACE FUNCTION hr.norm_phone(p text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN d IS NULL OR d = ''                                   THEN NULL
    WHEN p_trim LIKE '+%' AND d ~ '^[1-9][0-9]{6,14}$'          THEN '+' || d
    WHEN d ~ '^[6-9][0-9]{9}$'                                  THEN '+91' || d
    WHEN d ~ '^91[6-9][0-9]{9}$'                                THEN '+' || d
    WHEN d ~ '^0[6-9][0-9]{9}$'                                 THEN '+91' || substr(d, 2)
    ELSE NULL END
  FROM (SELECT btrim(coalesce(p, '')) AS p_trim, regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') AS d) x $$;

CREATE OR REPLACE FUNCTION hr.try_ts(p text) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  RETURN p::timestamptz;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- 'YYYY-MM-DD' | 'YYYY-MM' | 'YYYY' | 'Mon YYYY' -> date (first day), else NULL
CREATE OR REPLACE FUNCTION hr.try_date(p text) RETURNS date LANGUAGE plpgsql STABLE AS $$
DECLARE v text := btrim(coalesce(p, ''));
BEGIN
  IF v = '' OR lower(v) IN ('present','current','now') THEN RETURN NULL; END IF;
  IF v ~ '^\d{4}-\d{2}-\d{2}' THEN RETURN substr(v, 1, 10)::date; END IF;
  IF v ~ '^\d{4}-\d{1,2}$' THEN RETURN to_date(v, 'YYYY-MM'); END IF;
  IF v ~ '^\d{4}$' THEN RETURN to_date(v, 'YYYY'); END IF;
  RETURN to_date(v, 'Mon YYYY');
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION hr.try_num(p text) RETURNS numeric LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN nullif(substring(coalesce(p, '') from '-?[0-9]+(?:[.][0-9]+)?'), '')::numeric;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION hr.score100(p jsonb) RETURNS smallint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'number' THEN greatest(0, least(100, round((p #>> '{}')::numeric)))::smallint END $$;

CREATE OR REPLACE FUNCTION hr.text_array(p jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(btrim(e) ORDER BY o) FILTER (WHERE btrim(e) <> ''), '{}')
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o) $$;

CREATE OR REPLACE FUNCTION hr.ensure_skill(p_name text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_norm text := lower(btrim(p_name));
BEGIN
  IF v_norm IS NULL OR v_norm = '' THEN RETURN NULL; END IF;
  INSERT INTO hr.skills (name, normalized_name) VALUES (left(btrim(p_name), 80), left(v_norm, 80))
  ON CONFLICT (normalized_name) DO NOTHING;
  SELECT id INTO v_id FROM hr.skills WHERE normalized_name = left(v_norm, 80);
  RETURN v_id;
END $$;

