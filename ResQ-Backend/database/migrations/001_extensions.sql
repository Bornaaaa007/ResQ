-- 001_extensions.sql
-- PostGIS + pgcrypto live in the `extensions` schema (Supabase convention).
-- The runner sets: SET search_path = public, extensions
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis  WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Supabase already provides these roles. They are only created on a plain
-- PostgreSQL server (CI / local) so the same migrations run everywhere.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')          THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')  THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

GRANT USAGE ON SCHEMA public, extensions TO anon, authenticated, service_role;

-- The database must expose auth.jwt() (provided by Supabase). RLS policies read the Firebase UID
-- from the verified JWT `sub` claim through public.fn_uid(). On a plain PostgreSQL server load
-- database/scripts/local_supabase_shim.sql first.
DO $$
BEGIN
  IF to_regprocedure('auth.jwt()') IS NULL THEN
    RAISE EXCEPTION 'auth.jwt() not found. Run on Supabase, or load database/scripts/local_supabase_shim.sql for local development.';
  END IF;
END $$;
