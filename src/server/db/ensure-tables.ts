import type Database from 'better-sqlite3'

// Keep in sync with schema.ts; ensure-tables.test.ts compares the two.
const CREATE_MISSING_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS install_metadata (
  key text PRIMARY KEY NOT NULL,
  value text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS github_sessions (
  id text PRIMARY KEY NOT NULL,
  github_user_id text NOT NULL,
  access_token_encrypted text NOT NULL,
  refresh_token_encrypted text,
  expires_at text,
  locale text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS connected_repositories (
  id text PRIMARY KEY NOT NULL,
  owner_type text NOT NULL,
  owner_login text NOT NULL,
  repo_id text NOT NULL,
  repo_name text NOT NULL,
  full_name text NOT NULL,
  installation_id text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS cli_sessions (
  id text PRIMARY KEY NOT NULL,
  last_locale text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS repository_variable_locks (
  id text PRIMARY KEY NOT NULL,
  repository text NOT NULL,
  scope text NOT NULL,
  environment_name text DEFAULT '' NOT NULL,
  variable_name text NOT NULL,
  created_at text NOT NULL
);
`

/** Creates missing tables only. Existing tables and rows are never changed. */
export function ensureTables(sqlite: Database.Database) {
  sqlite.exec(CREATE_MISSING_TABLES_SQL)
}
