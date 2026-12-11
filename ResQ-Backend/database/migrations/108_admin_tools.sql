-- 108_admin_tools.sql  (admin dashboard, presentation slide 32)
-- "Admin input never reaches the database directly: the API checks the role, then writes the data and the audit row."
-- Each function checks the permission itself (second gate after the API guard) and writes the audit row in the same transaction.

-- Add or edit a help zone. p_place_id NULL = new place.
CREATE FUNCTION fn_admin_save_place(p_place_id BIGINT, p_name TEXT, p_category TEXT, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION,
                                    p_address TEXT, p_phone TEXT, p_is_24h BOOLEAN, p_verified BOOLEAN, p_active BOOLEAN)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_cat SMALLINT; v_id BIGINT; v_old places%ROWTYPE;
BEGIN
  IF NOT fn_has_permission('place.manage') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: place.manage is required'; END IF;
  IF length(btrim(COALESCE(p_name, ''))) < 2 THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: name is required'; END IF;
  SELECT category_id INTO v_cat FROM place_categories WHERE code = upper(p_category);
  IF v_cat IS NULL THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown category %', p_category; END IF;
  IF p_place_id IS NULL THEN
    INSERT INTO places (category_id, name, location, address, phone, is_24h, verification_status, verified_by, verified_at, source, is_active)
    VALUES (v_cat, btrim(p_name), fn_make_point(p_lat, p_lng), NULLIF(btrim(p_address), ''), NULLIF(btrim(p_phone), ''), COALESCE(p_is_24h, false),
            CASE WHEN p_verified THEN 'VERIFIED' ELSE 'UNVERIFIED' END, CASE WHEN p_verified THEN v_uid END, CASE WHEN p_verified THEN now() END,
            'MANUAL', COALESCE(p_active, true))
    RETURNING place_id INTO v_id;
    PERFORM fn_audit(v_uid, 'place.create', 'places', v_id::text, jsonb_build_object('name', p_name, 'category', upper(p_category), 'verified', p_verified));
  ELSE
    SELECT * INTO v_old FROM places WHERE place_id = p_place_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: place not found'; END IF;
    UPDATE places SET category_id = v_cat, name = btrim(p_name),
           location = COALESCE(fn_make_point(p_lat, p_lng), location),
           address = NULLIF(btrim(p_address), ''), phone = NULLIF(btrim(p_phone), ''), is_24h = COALESCE(p_is_24h, is_24h),
           is_active = COALESCE(p_active, is_active),
           verification_status = CASE WHEN p_verified THEN 'VERIFIED' ELSE 'UNVERIFIED' END,
           verified_by = CASE WHEN p_verified THEN COALESCE(CASE WHEN v_old.verification_status = 'VERIFIED' THEN v_old.verified_by END, v_uid) END,
           verified_at = CASE WHEN p_verified THEN COALESCE(CASE WHEN v_old.verification_status = 'VERIFIED' THEN v_old.verified_at END, now()) END
     WHERE place_id = p_place_id;
    v_id := p_place_id;
    PERFORM fn_audit(v_uid, 'place.update', 'places', v_id::text,
      jsonb_build_object('name', p_name, 'verified', p_verified, 'active', p_active, 'was_verified', v_old.verification_status = 'VERIFIED'));
  END IF;
  RETURN v_id;
END $$;

-- Tune the safety weights: a NEW version of the configuration is created and activated (old versions stay for history,
-- route_options keep pointing at the version they were computed with). Weights must total 100 (deferred trigger).
CREATE FUNCTION fn_admin_set_weights(p_items JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_old safety_weight_configs%ROWTYPE; v_new SMALLINT; v_ver INT; v_sum NUMERIC;
BEGIN
  IF NOT fn_has_permission('config.manage') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: config.manage is required'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: items must be a non-empty array'; END IF;
  SELECT COALESCE(sum((x->>'weight')::numeric), 0) INTO v_sum FROM jsonb_array_elements(p_items) x;
  IF v_sum <> 100 THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: weights add up to %, they must total 100', v_sum; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE NOT EXISTS (SELECT 1 FROM safety_factors f WHERE f.code = x->>'code')) THEN
    RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown factor code';
  END IF;
  SELECT * INTO v_old FROM safety_weight_configs WHERE is_active FOR UPDATE;
  SELECT COALESCE(max(version), 0) + 1 INTO v_ver FROM safety_weight_configs WHERE name = COALESCE(v_old.name, 'default');
  INSERT INTO safety_weight_configs (name, version, is_active, created_by) VALUES (COALESCE(v_old.name, 'default'), v_ver, false, v_uid) RETURNING config_id INTO v_new;
  INSERT INTO safety_weight_config_items (config_id, factor_id, weight)
  SELECT v_new, f.factor_id, (x->>'weight')::numeric FROM jsonb_array_elements(p_items) x JOIN safety_factors f ON f.code = x->>'code';
  UPDATE safety_weight_configs SET is_active = false WHERE is_active;
  UPDATE safety_weight_configs SET is_active = true WHERE config_id = v_new;
  PERFORM fn_audit(v_uid, 'safety.weights', 'safety_weight_configs', v_new::text, jsonb_build_object('version', v_ver, 'items', p_items));
  RETURN jsonb_build_object('configId', v_new, 'version', v_ver);
END $$;

REVOKE EXECUTE ON FUNCTION fn_admin_save_place(BIGINT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN), fn_admin_set_weights(JSONB) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION fn_admin_save_place(BIGINT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN), fn_admin_set_weights(JSONB) TO authenticated;
