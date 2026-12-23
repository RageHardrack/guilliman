-- DB-3 (S11): split Guilliman's PostgreSQL privileges into two least-privilege
-- roles. The bootstrap superuser stays for administration and backups.
--
--   guilliman_migrator: LOGIN, owns DDL (tables, _prisma_migrations, sequences,
--                       enum types) and creates future objects with migrations.
--   guilliman_app:      LOGIN, DML only (SELECT/INSERT/UPDATE/DELETE on tables,
--                       USAGE/SELECT on sequences), no CREATE on schema public.
--
-- Run as the bootstrap superuser against the Guilliman database:
--
--   docker exec -i \
--     -e GUILLIMAN_MIGRATOR_DB_PASSWORD \
--     -e GUILLIMAN_APP_DB_PASSWORD \
--     lascar-postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
--     -v ON_ERROR_STOP=1 < split-roles.sql
--
-- Passwords are read from the psql process environment with `\getenv` (no
-- `-v` value on argv, no value in shell history) and interpolated with `:'name'`,
-- which quotes them safely; they are never echoed. Both docker `-e NAME` flags
-- copy the variable from the host environment without putting the value in
-- argv. Generate URL-safe hex passwords with `openssl rand -hex 32`, because
-- compose embeds them in DATABASE_URL and MIGRATION_DATABASE_URL.
--
-- The script is idempotent and safe to re-run: it creates/updates only
-- guilliman_migrator and guilliman_app, moves ownership of every existing
-- public table (including _prisma_migrations when present), sequence and enum
-- type to guilliman_migrator, grants the app role DML and default privileges
-- for future migrator-created tables/sequences, and revokes CREATE on schema
-- public from PUBLIC. It never alters the bootstrap superuser or the metrics
-- role, and it changes no data.

\set ON_ERROR_STOP on

-- Passwords come from the psql process environment (docker exec -e NAME).
\getenv migrator_password GUILLIMAN_MIGRATOR_DB_PASSWORD
\getenv app_password GUILLIMAN_APP_DB_PASSWORD

\if :{?migrator_password}
\else
  \echo 'ERROR: GUILLIMAN_MIGRATOR_DB_PASSWORD is required in the psql process environment'
  DO $$ BEGIN RAISE EXCEPTION 'GUILLIMAN_MIGRATOR_DB_PASSWORD is required in the psql process environment'; END $$;
\endif

\if :{?app_password}
\else
  \echo 'ERROR: GUILLIMAN_APP_DB_PASSWORD is required in the psql process environment'
  DO $$ BEGIN RAISE EXCEPTION 'GUILLIMAN_APP_DB_PASSWORD is required in the psql process environment'; END $$;
\endif

SELECT (:'migrator_password' = '') AS migrator_password_empty \gset
\if :migrator_password_empty
  \echo 'ERROR: GUILLIMAN_MIGRATOR_DB_PASSWORD must not be empty'
  DO $$ BEGIN RAISE EXCEPTION 'GUILLIMAN_MIGRATOR_DB_PASSWORD must not be empty'; END $$;
\endif

SELECT (:'app_password' = '') AS app_password_empty \gset
\if :app_password_empty
  \echo 'ERROR: GUILLIMAN_APP_DB_PASSWORD must not be empty'
  DO $$ BEGIN RAISE EXCEPTION 'GUILLIMAN_APP_DB_PASSWORD must not be empty'; END $$;
\endif

-- 1. Create the roles only when missing, then enforce least-privilege
--    attributes and set their passwords on every run (idempotent).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'guilliman_migrator') THEN
    CREATE ROLE guilliman_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'guilliman_app') THEN
    CREATE ROLE guilliman_app LOGIN;
  END IF;
END
$$;

ALTER ROLE guilliman_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'migrator_password';
ALTER ROLE guilliman_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';

-- 2. Database CONNECT for both roles (the database name is the current one, so
--    the script never hard-codes production's name).
DO $$
DECLARE
  db name := current_database();
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO guilliman_migrator, guilliman_app', db);
END
$$;

-- 3. Schema privileges: no PUBLIC CREATE; the migrator may create objects, the
--    app may only use the schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO guilliman_migrator;
REVOKE CREATE ON SCHEMA public FROM guilliman_app;
GRANT USAGE ON SCHEMA public TO guilliman_app;

-- 4. Transfer ownership of every existing public object Prisma uses: tables
--    (including _prisma_migrations when it already exists), sequences and enum
--    types. Tables are re-owned before their sequences so linked serial/identity
--    sequences stay consistent.
DO $$
DECLARE
  obj record;
BEGIN
  FOR obj IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO guilliman_migrator', obj.relname);
  END LOOP;

  FOR obj IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO guilliman_migrator', obj.relname);
  END LOOP;

  FOR obj IN
    SELECT t.typname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typtype = 'e'
    ORDER BY t.typname
  LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO guilliman_migrator', obj.typname);
  END LOOP;
END
$$;

-- 5. DML for the app role on everything that exists today.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO guilliman_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO guilliman_app;

-- 6. Default privileges so future migration-created tables/sequences are
--    granted to the app automatically (migrations run as guilliman_migrator).
ALTER DEFAULT PRIVILEGES FOR ROLE guilliman_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO guilliman_app;
ALTER DEFAULT PRIVILEGES FOR ROLE guilliman_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO guilliman_app;

-- 7. Verification block: prints role attributes, object owners and app
--    privileges only. It never selects password hashes or any secret.
\echo '--- Role attributes (no passwords) ---'
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_roles
WHERE rolname IN ('guilliman_migrator', 'guilliman_app')
ORDER BY rolname;

\echo '--- Database and schema privileges ---'
SELECT
  has_database_privilege('guilliman_app', current_database(), 'CONNECT') AS app_connect,
  has_database_privilege('guilliman_migrator', current_database(), 'CONNECT') AS migrator_connect,
  has_schema_privilege('guilliman_app', 'public', 'USAGE') AS app_usage,
  has_schema_privilege('guilliman_app', 'public', 'CREATE') AS app_create,
  has_schema_privilege('guilliman_migrator', 'public', 'USAGE') AS migrator_usage,
  has_schema_privilege('guilliman_migrator', 'public', 'CREATE') AS migrator_create;

\echo '--- Public table owners ---'
SELECT tablename, tableowner
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

\echo '--- Public sequence owners ---'
SELECT c.relname AS sequencename, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY c.relname;

\echo '--- Public enum type owners ---'
SELECT t.typname AS typename, pg_get_userbyid(t.typowner) AS owner
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public' AND t.typtype = 'e'
ORDER BY t.typname;

\echo '--- guilliman_app privileges on public tables ---'
SELECT
  c.relname AS tablename,
  has_table_privilege('guilliman_app', c.oid, 'SELECT') AS can_select,
  has_table_privilege('guilliman_app', c.oid, 'INSERT') AS can_insert,
  has_table_privilege('guilliman_app', c.oid, 'UPDATE') AS can_update,
  has_table_privilege('guilliman_app', c.oid, 'DELETE') AS can_delete,
  has_table_privilege('guilliman_app', c.oid, 'TRUNCATE') AS can_truncate
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

\echo '--- Default privileges for future guilliman_migrator objects ---'
SELECT
  pg_get_userbyid(d.defaclrole) AS owner,
  d.defaclobjtype,
  a.privilege_type,
  pg_get_userbyid(a.grantee) AS grantee
FROM pg_default_acl d
JOIN pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) a
WHERE n.nspname = 'public'
  AND pg_get_userbyid(d.defaclrole) = 'guilliman_migrator'
ORDER BY d.defaclobjtype, a.privilege_type;
