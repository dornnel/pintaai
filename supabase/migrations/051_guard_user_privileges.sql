-- RLS cannot restrict columns, and users may insert/update their own row, so privilege fields need a trigger.

CREATE OR REPLACE FUNCTION pintae.is_super_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pintae, public
AS $$
  SELECT EXISTS (SELECT 1 FROM pintae.users WHERE auth_user_id = auth.uid() AND is_super_admin)
$$;

CREATE OR REPLACE FUNCTION pintae.guard_user_privileges()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pintae, public
AS $$
DECLARE
  was_admin boolean := false;
  was_super boolean := false;
  was_member boolean := false;
  had_credits int := 0;
  wants_admin boolean;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    was_admin := COALESCE(OLD.role::text = 'admin', false) OR COALESCE('admin' = ANY(OLD.roles::text[]), false);
    was_super := COALESCE(OLD.is_super_admin, false);
    was_member := COALESCE(OLD.is_club_member, false);
    had_credits := COALESCE(OLD.club_credits, 0);
  END IF;
  wants_admin := COALESCE(NEW.role::text = 'admin', false) OR COALESCE('admin' = ANY(NEW.roles::text[]), false);

  IF wants_admin AND NOT was_admin AND NOT pintae.is_admin() THEN
    RAISE EXCEPTION 'only an admin can grant the admin role' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(NEW.is_super_admin, false) AND NOT was_super AND NOT pintae.is_super_admin() THEN
    RAISE EXCEPTION 'only a super admin can grant super admin' USING ERRCODE = '42501';
  END IF;

  IF NOT pintae.is_admin() AND (
    (COALESCE(NEW.is_club_member, false) AND NOT was_member) OR COALESCE(NEW.club_credits, 0) > had_credits
  ) THEN
    RAISE EXCEPTION 'club membership and credits are granted by the platform' USING ERRCODE = '42501';
  END IF;

  -- leads and history are shown to whoever holds the matching e-mail, so it must be the verified one
  IF NOT pintae.is_admin() AND NEW.email IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.email IS DISTINCT FROM OLD.email)
     AND lower(NEW.email) <> lower(COALESCE(auth.jwt() ->> 'email', '')) THEN
    RAISE EXCEPTION 'the e-mail must be the signed-in one' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status::text = 'banned' AND NEW.status::text IS DISTINCT FROM 'banned' AND NOT pintae.is_admin() THEN
    RAISE EXCEPTION 'a banned account cannot restore itself' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS guard_user_privileges ON pintae.users;
CREATE TRIGGER guard_user_privileges
  BEFORE INSERT OR UPDATE ON pintae.users
  FOR EACH ROW EXECUTE FUNCTION pintae.guard_user_privileges();
