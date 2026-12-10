-- service_role bypasses RLS, so the "service" policies below only ever opened these tables to the public key.
DROP POLICY IF EXISTS "pt_service_insert" ON pintae.payment_transactions;
DROP POLICY IF EXISTS "pt_service_update" ON pintae.payment_transactions;
DROP POLICY IF EXISTS "pm_service_insert" ON pintae.payment_milestones;
DROP POLICY IF EXISTS "sa_service_insert" ON pintae.service_appointments;
DROP POLICY IF EXISTS "sa_service_update" ON pintae.service_appointments;
DROP POLICY IF EXISTS "moderation_service_insert" ON pintae.moderation_flags;
DROP POLICY IF EXISTS "media_anon_insert" ON pintae.service_media;

DROP POLICY IF EXISTS "audit_service_insert" ON pintae.audit_logs;
CREATE POLICY "audit_signed_in_insert" ON pintae.audit_logs FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "lead_history_insert" ON pintae.lead_history;
CREATE POLICY "lead_history_insert" ON pintae.lead_history FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "users_anon_insert" ON pintae.users;
CREATE POLICY "users_own_insert" ON pintae.users FOR INSERT TO authenticated WITH CHECK (auth_user_id = auth.uid());

-- Visitors save their own chat without being able to read anyone's.
CREATE OR REPLACE FUNCTION pintae.save_chat_session(
  p_session_id text, p_user_identifier text, p_state text, p_data jsonb, p_role text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pintae, public
AS $$
  INSERT INTO pintae.conversation_sessions
    (session_id, user_identifier, channel, role_detected, current_state, collected_data, updated_at)
  VALUES (p_session_id, p_user_identifier, 'web', p_role, p_state, p_data, now())
  ON CONFLICT (session_id) DO UPDATE SET
    user_identifier = EXCLUDED.user_identifier,
    role_detected = COALESCE(EXCLUDED.role_detected, conversation_sessions.role_detected),
    current_state = EXCLUDED.current_state,
    collected_data = EXCLUDED.collected_data,
    updated_at = now()
  WHERE conversation_sessions.channel = 'web'
$$;

GRANT EXECUTE ON FUNCTION pintae.save_chat_session(text, text, text, jsonb, text) TO anon, authenticated;

DROP POLICY IF EXISTS "sessions_anon_all" ON pintae.conversation_sessions;
DROP POLICY IF EXISTS "sessions_admin" ON pintae.conversation_sessions;
CREATE POLICY "sessions_admin" ON pintae.conversation_sessions FOR ALL USING (pintae.is_admin());

-- Only Edge Functions use these helpers; without this they are callable with the public key.
REVOKE EXECUTE ON FUNCTION pintae.increment_painter_lead_count(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION pintae.merge_session_collected_data(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pintae.increment_painter_lead_count(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION pintae.merge_session_collected_data(text, jsonb) TO service_role;
