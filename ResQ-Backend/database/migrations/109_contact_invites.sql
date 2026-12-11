-- 109_contact_invites.sql  (Day 3)
-- Free phone verification through the trusted circle: the user's phone texts a contact an invite link (from the
-- user's own SIM, free). Whoever opens it in their signed-in ResQ app proves they received an SMS at that number,
-- so the number becomes VERIFIED on their account (source INVITE_SMS) and the contact's consent becomes ACCEPTED.
-- Push matching (fn/dispatch: users.phone + phone_verified_at) then reaches them without paid OTP.
-- No new tables: one live invite per contact, kept on the contact row. Tokens are stored only as SHA-256 hashes.
-- Known limit (documented): a forwarded invite text can be claimed by someone else. Single use, 72 h, and the
-- inviter is told who joined.

-- ------------------------------------------------------------ 1. columns
ALTER TABLE users ADD COLUMN phone_verified_via VARCHAR(12)
  CHECK (phone_verified_via IS NULL OR phone_verified_via IN ('FIREBASE','INVITE_SMS'));
UPDATE users SET phone_verified_via = 'FIREBASE' WHERE phone_verified_at IS NOT NULL AND phone_verified_via IS NULL;

ALTER TABLE emergency_contacts
  ADD COLUMN invite_token_hash   CHAR(64) CHECK (invite_token_hash IS NULL OR invite_token_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN invite_expires_at   TIMESTAMPTZ,
  ADD COLUMN invite_sent_at      TIMESTAMPTZ,
  ADD COLUMN invite_window_start TIMESTAMPTZ,
  ADD COLUMN invite_window_count SMALLINT NOT NULL DEFAULT 0 CHECK (invite_window_count >= 0),
  ADD COLUMN accepted_user_id    TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN accepted_at         TIMESTAMPTZ;
CREATE UNIQUE INDEX ux_contacts_invite_token ON emergency_contacts (invite_token_hash) WHERE invite_token_hash IS NOT NULL;
CREATE INDEX ix_contacts_accepted_user ON emergency_contacts (accepted_user_id);

-- Firebase-verified numbers are labelled as such (same rules as before).
CREATE OR REPLACE FUNCTION fn_mark_phone_verified(p_uid TEXT, p_phone TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE phone = p_phone AND phone_verified_at IS NOT NULL AND user_id <> p_uid) THEN
    RAISE EXCEPTION 'RESQ_PHONE_TAKEN: this number is verified on another account';
  END IF;
  UPDATE users SET phone = p_phone, phone_verified_at = COALESCE(phone_verified_at, now()), phone_verified_via = 'FIREBASE'
   WHERE user_id = p_uid AND account_status = 'ACTIVE';
  RETURN FOUND;
END $$;

-- ------------------------------------------------------------ 2. create (owner of the contact)
-- A new invite replaces the previous one. At most 5 per contact per 24 h. The raw token never reaches the database.
CREATE FUNCTION fn_create_contact_invite(p_contact_id UUID, p_token_hash TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); c emergency_contacts%ROWTYPE; v_count SMALLINT; v_start TIMESTAMPTZ; v_name TEXT;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: bad token hash'; END IF;
  SELECT * INTO c FROM emergency_contacts WHERE contact_id = p_contact_id AND user_id = v_uid AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: Contact not found'; END IF;
  IF c.consent_status = 'ACCEPTED' AND c.accepted_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'RESQ_INVITE_ACCEPTED: % already accepted and uses ResQ', c.contact_name;
  END IF;
  IF c.invite_window_start IS NOT NULL AND c.invite_window_start > now() - interval '24 hours' THEN
    IF c.invite_window_count >= 5 THEN RAISE EXCEPTION 'RESQ_RATE_LIMIT: You can send at most 5 invites to one contact per day'; END IF;
    v_start := c.invite_window_start; v_count := c.invite_window_count + 1;
  ELSE
    v_start := now(); v_count := 1;
  END IF;
  UPDATE emergency_contacts SET invite_token_hash = p_token_hash, invite_expires_at = now() + interval '72 hours', invite_sent_at = now(),
         invite_window_start = v_start, invite_window_count = v_count
   WHERE contact_id = c.contact_id;
  SELECT split_part(btrim(full_name), ' ', 1) INTO v_name FROM users WHERE user_id = v_uid;
  PERFORM fn_audit(v_uid, 'contact.invite_create', 'emergency_contact', c.contact_id::text, NULL);
  RETURN jsonb_build_object('contactId', c.contact_id, 'expiresAt', now() + interval '72 hours', 'inviterFirstName', COALESCE(v_name, 'Someone'));
END $$;

-- ------------------------------------------------------------ 3. public view (service only): first name, nothing else
CREATE FUNCTION fn_view_contact_invite(p_token_hash TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('inviterFirstName', split_part(btrim(u.full_name), ' ', 1), 'expiresAt', c.invite_expires_at)
    FROM emergency_contacts c JOIN users u ON u.user_id = c.user_id
   WHERE c.invite_token_hash = p_token_hash AND c.invite_expires_at > now() AND c.deleted_at IS NULL AND u.account_status = 'ACTIVE'
$$;

-- ------------------------------------------------------------ 4. accept (the signed-in invitee)
CREATE FUNCTION fn_accept_contact_invite(p_token_hash TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); c emergency_contacts%ROWTYPE; me users%ROWTYPE; v_inviter TEXT; v_first TEXT;
BEGIN
  SELECT * INTO c FROM emergency_contacts WHERE invite_token_hash = p_token_hash AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR c.invite_expires_at <= now() THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: This invite is not valid, was already used, or has expired'; END IF;
  IF c.user_id = v_uid THEN RAISE EXCEPTION 'RESQ_SELF_CONFIRMATION: You cannot accept your own invite'; END IF;
  SELECT * INTO me FROM users WHERE user_id = v_uid AND account_status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: Finish creating your ResQ account first'; END IF;
  IF me.phone_verified_at IS NOT NULL AND me.phone IS DISTINCT FROM c.phone THEN
    RAISE EXCEPTION 'RESQ_PHONE_MISMATCH: This invite was sent to a different number than the one verified on your account';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE phone = c.phone AND phone_verified_at IS NOT NULL AND user_id <> v_uid) THEN
    RAISE EXCEPTION 'RESQ_PHONE_TAKEN: this number is verified on another account';
  END IF;
  -- receiving the SMS at this number proves control of it: verify it (keep an earlier Firebase verification label)
  UPDATE users SET phone = c.phone, phone_verified_at = COALESCE(phone_verified_at, now()),
         phone_verified_via = CASE WHEN phone_verified_at IS NOT NULL THEN COALESCE(phone_verified_via, 'FIREBASE') ELSE 'INVITE_SMS' END
   WHERE user_id = v_uid;
  UPDATE emergency_contacts SET invite_token_hash = NULL, consent_status = 'ACCEPTED', accepted_user_id = v_uid, accepted_at = now()
   WHERE contact_id = c.contact_id;                                                   -- single use
  v_first := split_part(btrim(me.full_name), ' ', 1);
  SELECT split_part(btrim(full_name), ' ', 1) INTO v_inviter FROM users WHERE user_id = c.user_id;
  PERFORM fn_notify(c.user_id, 'SYSTEM', v_first || ' joined your circle on ResQ',
                    v_first || ' accepted your invite for ' || c.contact_name || '. Your SOS alerts now also reach their ResQ app.');
  PERFORM fn_audit(v_uid, 'contact.invite_accept', 'emergency_contact', c.contact_id::text, jsonb_build_object('inviter', c.user_id));
  RETURN jsonb_build_object('contactId', c.contact_id, 'inviterFirstName', COALESCE(v_inviter, 'Someone'), 'phone', c.phone);
END $$;

-- A changed number must be invited (and consent) again: drop the old invite and the link to the old account.
CREATE FUNCTION fn_contact_phone_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    NEW.invite_token_hash := NULL; NEW.invite_expires_at := NULL; NEW.accepted_user_id := NULL; NEW.accepted_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_contacts_phone_changed BEFORE UPDATE OF phone ON emergency_contacts FOR EACH ROW EXECUTE FUNCTION fn_contact_phone_changed();

REVOKE EXECUTE ON FUNCTION fn_create_contact_invite(UUID, TEXT), fn_accept_contact_invite(TEXT), fn_view_contact_invite(TEXT) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION fn_create_contact_invite(UUID, TEXT), fn_accept_contact_invite(TEXT) TO authenticated;
-- fn_view_contact_invite: service only (public page goes through the API's service connection)
