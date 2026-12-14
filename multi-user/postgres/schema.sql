\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA IF NOT EXISTS dsh;
CREATE TABLE IF NOT EXISTS dsh.docker_imports (id uuid PRIMARY KEY);
REVOKE ALL ON SCHEMA dsh FROM PUBLIC;
CREATE TABLE IF NOT EXISTS dsh.accounts (
  owner_id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  slot integer UNIQUE,
  record jsonb NOT NULL,
  CHECK (record->>'uuid' = owner_id::text AND record->>'name' = name)
);
CREATE TABLE IF NOT EXISTS dsh.login_sessions (
  sid text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES dsh.accounts ON DELETE CASCADE,
  record jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS login_owner ON dsh.login_sessions(owner_id);
CREATE TABLE IF NOT EXISTS dsh.settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS dsh.preferences (
  kind text NOT NULL, scope text NOT NULL, value jsonb NOT NULL, PRIMARY KEY(kind,scope)
);
CREATE TABLE IF NOT EXISTS dsh.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid, logged_at timestamptz NOT NULL, action text, record jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_owner_time ON dsh.audit(owner_id,logged_at DESC);
CREATE TABLE IF NOT EXISTS dsh.chat_sessions (
  owner_id uuid NOT NULL REFERENCES dsh.accounts ON DELETE CASCADE,
  session_id text NOT NULL, header jsonb NOT NULL, inherited integer NOT NULL CHECK(inherited >= 0),
  event_count integer NOT NULL DEFAULT 0 CHECK(event_count >= 0),
  PRIMARY KEY(owner_id,session_id), CHECK(header->>'id'=session_id)
);
CREATE TABLE IF NOT EXISTS dsh.chat_events (
  owner_id uuid NOT NULL, session_id text NOT NULL, seq integer NOT NULL CHECK(seq >= 0),
  event_type text NOT NULL, event json NOT NULL CHECK (json_typeof(event)='object'),
  PRIMARY KEY(owner_id,session_id,seq),
  FOREIGN KEY(owner_id,session_id) REFERENCES dsh.chat_sessions ON DELETE CASCADE
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='dsh_user') THEN CREATE ROLE dsh_user NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='dsh_portal') THEN CREATE ROLE dsh_portal LOGIN; END IF;
END $$;
CREATE OR REPLACE FUNCTION dsh.my_owner() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN session_user ~ '^dshu_[0-9a-f]{32}$' THEN substr(session_user,6)::uuid END
$$;
ALTER TABLE dsh.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dsh.chat_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE dsh.chat_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dsh.chat_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS private_session ON dsh.chat_sessions;
CREATE POLICY private_session ON dsh.chat_sessions TO dsh_user
  USING(owner_id=dsh.my_owner()) WITH CHECK(owner_id=dsh.my_owner());
DROP POLICY IF EXISTS private_event ON dsh.chat_events;
CREATE POLICY private_event ON dsh.chat_events TO dsh_user
  USING(owner_id=dsh.my_owner()) WITH CHECK(owner_id=dsh.my_owner());
GRANT USAGE ON SCHEMA dsh TO dsh_user,dsh_portal;
GRANT SELECT,INSERT ON dsh.chat_sessions,dsh.chat_events TO dsh_user;
GRANT UPDATE(event_count) ON dsh.chat_sessions TO dsh_user;
GRANT SELECT,INSERT,UPDATE,DELETE ON dsh.accounts,dsh.login_sessions,dsh.settings,dsh.preferences,dsh.audit TO dsh_portal;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA dsh TO dsh_portal;
CREATE OR REPLACE VIEW dsh.my_account WITH (security_barrier=true) AS
  SELECT owner_id,name,record->>'display' AS display,record->>'status' AS status
    FROM dsh.accounts WHERE owner_id=dsh.my_owner();
CREATE OR REPLACE VIEW dsh.my_audit WITH (security_barrier=true) AS
  SELECT logged_at,action,record->>'result' AS result FROM dsh.audit WHERE owner_id=dsh.my_owner();
GRANT SELECT ON dsh.my_account,dsh.my_audit TO dsh_user;

CREATE TABLE IF NOT EXISTS dsh.account_archives (
  owner_id uuid PRIMARY KEY, name text NOT NULL, archived_at timestamptz DEFAULT now() NOT NULL,
  account jsonb NOT NULL, preferences jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS dsh.archived_sessions (LIKE dsh.chat_sessions INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS dsh.archived_events (LIKE dsh.chat_events INCLUDING INDEXES);
CREATE OR REPLACE FUNCTION dsh.remove_account(owner uuid, archive boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE acct dsh.accounts%ROWTYPE;
BEGIN
  SELECT * INTO STRICT acct FROM dsh.accounts WHERE owner_id=owner FOR UPDATE;
  IF archive THEN
    INSERT INTO dsh.account_archives(owner_id,name,account,preferences)
      SELECT owner,acct.name,acct.record,COALESCE(jsonb_object_agg(kind,value),'{}') FROM dsh.preferences WHERE scope='user/'||acct.name;
    INSERT INTO dsh.archived_sessions SELECT * FROM dsh.chat_sessions WHERE owner_id=owner;
    INSERT INTO dsh.archived_events SELECT * FROM dsh.chat_events WHERE owner_id=owner;
  END IF;
  DELETE FROM dsh.preferences WHERE scope='user/'||acct.name;
  DELETE FROM dsh.accounts WHERE owner_id=owner;
END $$;
REVOKE ALL ON FUNCTION dsh.remove_account(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dsh.remove_account(uuid,boolean) TO dsh_portal;
CREATE OR REPLACE FUNCTION dsh.sync_role_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE role_name text := 'dshu_' || replace(OLD.owner_id::text,'-','');
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname=role_name) THEN
    IF TG_OP='DELETE' OR NEW.record->>'status' <> 'active' THEN
      EXECUTE format('ALTER ROLE %I NOLOGIN',role_name);
      PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename=role_name;
    ELSIF NEW.record->>'status' IS DISTINCT FROM OLD.record->>'status' THEN
      EXECUTE format('ALTER ROLE %I LOGIN',role_name);
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS account_status ON dsh.accounts;
CREATE TRIGGER account_status AFTER UPDATE OR DELETE ON dsh.accounts FOR EACH ROW EXECUTE FUNCTION dsh.sync_role_status();
CREATE OR REPLACE FUNCTION dsh.provision(owner uuid, pw text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE role_name text := 'dshu_' || replace(owner::text,'-','');
BEGIN
  IF NOT EXISTS(SELECT FROM dsh.accounts WHERE owner_id=owner AND record->>'status'='active') OR pw IS NULL OR pw !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid account provisioning request';
  END IF;
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=role_name) THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L IN ROLE dsh_user',role_name,pw);
  ELSE
    EXECUTE format('ALTER ROLE %I PASSWORD %L',role_name,pw);
  END IF;
END $$;
REVOKE ALL ON FUNCTION dsh.provision(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dsh.provision(uuid,text) TO dsh_portal;
COMMIT;
