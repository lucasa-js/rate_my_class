/**
 * Test harness: runs the real Supabase migrations inside PGlite (Postgres
 * compiled to WASM) with a minimal stand-in for Supabase's auth and storage
 * schemas, so business rules, RLS and aggregation can be tested locally
 * without Docker or a hosted project.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

const MIGRATIONS = path.resolve(__dirname, '../../supabase/migrations')

const SUPABASE_STUB = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant execute on all functions in schema auth to anon, authenticated, service_role;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`

export async function createDb() {
  const db = new PGlite({ extensions: { pg_trgm } })
  await db.exec(SUPABASE_STUB)
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(path.join(MIGRATIONS, file), 'utf8'))
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`)
    }
  }
  return db
}

export type Db = Awaited<ReturnType<typeof createDb>>

/** Run statements as a given API role (and optional signed-in user). */
export async function as<T = Record<string, unknown>>(
  db: Db,
  who: { role: 'anon' | 'authenticated' | 'service_role'; uid?: string },
  sql: string,
  params: unknown[] = [],
) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who.uid ?? ''}', false);`)
  await db.exec(`set role ${who.role}`)
  try {
    return await db.query<T>(sql, params)
  } finally {
    await db.exec('reset role')
  }
}

export async function createUser(db: Db, email: string, opts: { confirmed?: boolean; username?: string } = {}) {
  const res = await db.query<{ id: string }>(
    `insert into auth.users (email, email_confirmed_at, raw_user_meta_data)
     values ($1, $2, $3) returning id`,
    [email, opts.confirmed === false ? null : new Date().toISOString(), { username: opts.username }],
  )
  return res.rows[0].id
}
