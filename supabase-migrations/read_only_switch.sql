-- Read-only switch for the move to EdZee
-- (EdZee: docs/CTO/cloudflare-rebuild/90-data-migration-and-cutover.md §3 and §5).
--
-- When site_settings.read_only is true, every insert, update and delete by
-- the app's roles (authenticated, anon, and service_role, which the API
-- routes and webhooks use) is refused with "EduBerry is read-only while the
-- school moves to EdZee". Reading keeps working. The database owner (the SQL
-- editor, pg_cron) is not affected: that is how the switch is turned off,
-- and the final import only reads.
--
-- Installing this changes nothing until the switch is turned on:
--   on:   insert into public.site_settings (key, value) values ('read_only', 'true'::jsonb)
--         on conflict (key) do update set value = excluded.value;
--   off:  update public.site_settings set value = 'false'::jsonb where key = 'read_only';
-- (in the Supabase SQL editor, which runs as the owner)

CREATE OR REPLACE FUNCTION public.is_read_only()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((SELECT value = 'true'::jsonb FROM public.site_settings WHERE key = 'read_only'), false);
$$;

CREATE OR REPLACE FUNCTION public.refuse_writes_when_read_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon', 'service_role') AND public.is_read_only() THEN
    RAISE EXCEPTION 'EduBerry is read-only: the school now uses EdZee at muthamilpublicschool.edzee.org.'
      USING ERRCODE = '25006', HINT = 'Make changes in the new app, https://muthamilpublicschool.edzee.org';
  END IF;
  RETURN NULL;
END;
$$;

-- One statement-level trigger per table: one check per statement, not per row.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zz_read_only ON public.%I', t.tablename);
    EXECUTE format('CREATE TRIGGER zz_read_only BEFORE INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_writes_when_read_only()', t.tablename);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.is_read_only() TO anon, authenticated, service_role;
