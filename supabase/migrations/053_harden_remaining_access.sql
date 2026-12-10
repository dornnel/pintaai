-- is_admin resolves "users" through the caller's search_path, which storage requests do not set to pintae
ALTER FUNCTION pintae.is_admin() SET search_path = pintae, public;
ALTER FUNCTION pintae.recalculate_painter_scores(uuid) SET search_path = pintae, public;

DROP POLICY IF EXISTS "notifications_insert" ON pintae.notifications;
DROP POLICY IF EXISTS "notifications_user_read" ON pintae.notifications;
DROP POLICY IF EXISTS "notifications_user_update" ON pintae.notifications;
CREATE POLICY "notifications_user_read" ON pintae.notifications FOR SELECT
  USING (user_id IN (SELECT id FROM pintae.users WHERE auth_user_id = auth.uid()));
CREATE POLICY "notifications_user_update" ON pintae.notifications FOR UPDATE
  USING (user_id IN (SELECT id FROM pintae.users WHERE auth_user_id = auth.uid()));
DROP POLICY IF EXISTS "notifications_admin" ON pintae.notifications;
CREATE POLICY "notifications_admin" ON pintae.notifications FOR ALL USING (pintae.is_admin());

DROP POLICY IF EXISTS "cv_anon_insert" ON pintae.color_visualizations;
CREATE POLICY "cv_anon_insert" ON pintae.color_visualizations FOR INSERT
  WITH CHECK (user_id IS NULL OR user_id IN (SELECT id FROM pintae.users WHERE auth_user_id = auth.uid()));

DROP POLICY IF EXISTS "messages_anon_insert" ON pintae.messages;
CREATE POLICY "messages_anon_insert" ON pintae.messages FOR INSERT
  WITH CHECK (channel::text = 'web' AND direction::text = 'inbound' AND sender_user_id IS NULL AND service_request_id IS NULL);

DROP POLICY IF EXISTS "public_read_settings" ON pintae.platform_settings;
CREATE POLICY "public_read_settings" ON pintae.platform_settings FOR SELECT
  USING (key NOT IN ('admin_email', 'admin_notification_emails'));

REVOKE EXECUTE ON FUNCTION pintae.recalculate_painter_scores(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pintae.recalculate_painter_scores(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION pintae.guard_painter_privileges()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pintae, public
AS $$
DECLARE
  previous jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR pintae.is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.verification_status::text = 'verified' AND previous ->> 'verification_status' IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'verification is granted by the platform' USING ERRCODE = '42501';
  END IF;
  IF NEW.pro_plan_status::text NOT IN ('none', 'canceled') AND NEW.pro_plan_status::text IS DISTINCT FROM previous ->> 'pro_plan_status' THEN
    RAISE EXCEPTION 'the Pro plan is granted by the platform' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(NEW.pro_granted_by_admin, false) AND previous ->> 'pro_granted_by_admin' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'the Pro plan is granted by the platform' USING ERRCODE = '42501';
  END IF;
  IF NEW.kyc_status NOT IN ('not_started', 'pending') AND NEW.kyc_status IS DISTINCT FROM previous ->> 'kyc_status' THEN
    RAISE EXCEPTION 'identity review is done by the platform' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_painter_privileges ON pintae.painters;
CREATE TRIGGER guard_painter_privileges BEFORE INSERT OR UPDATE ON pintae.painters
  FOR EACH ROW EXECUTE FUNCTION pintae.guard_painter_privileges();

CREATE OR REPLACE FUNCTION pintae.guard_ad_approval()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pintae, public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT pintae.is_admin() AND NEW.status = 'active'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    RAISE EXCEPTION 'ads are approved by the platform' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_ad_approval ON pintae.partner_ads;
CREATE TRIGGER guard_ad_approval BEFORE INSERT OR UPDATE ON pintae.partner_ads
  FOR EACH ROW EXECUTE FUNCTION pintae.guard_ad_approval();

DROP POLICY IF EXISTS "Admins can upload agent docs" ON storage.objects;
CREATE POLICY "Admins can upload agent docs" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'agent-docs' AND pintae.is_admin());
DROP POLICY IF EXISTS "Admins can delete agent docs" ON storage.objects;
CREATE POLICY "Admins can delete agent docs" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'agent-docs' AND pintae.is_admin());

INSERT INTO storage.buckets (id, name, public) VALUES ('pintae-kyc', 'pintae-kyc', false) ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "kyc_owner_or_admin" ON storage.objects;
CREATE POLICY "kyc_owner_or_admin" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'pintae-kyc' AND (pintae.is_admin() OR (storage.foldername(name))[1] IN (
    SELECT p.id::text FROM pintae.painters p JOIN pintae.users u ON u.id = p.user_id WHERE u.auth_user_id = auth.uid())))
  WITH CHECK (bucket_id = 'pintae-kyc' AND (pintae.is_admin() OR (storage.foldername(name))[1] IN (
    SELECT p.id::text FROM pintae.painters p JOIN pintae.users u ON u.id = p.user_id WHERE u.auth_user_id = auth.uid())));

CREATE OR REPLACE FUNCTION pintae.my_painter_private()
RETURNS TABLE (cpf text, full_address text, document_photo_url text, selfie_with_doc_url text, kyc_rejection_reason text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pintae, public
AS $$
  SELECT p.cpf::text, p.full_address::text, p.document_photo_url::text, p.selfie_with_doc_url::text, p.kyc_rejection_reason::text
  FROM pintae.painters p JOIN pintae.users u ON u.id = p.user_id
  WHERE u.auth_user_id = auth.uid()
$$;
REVOKE EXECUTE ON FUNCTION pintae.my_painter_private() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pintae.my_painter_private() TO authenticated;
