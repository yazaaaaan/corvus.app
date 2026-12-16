// Local Postgres (PGlite/WASM) harness that emulates the Supabase auth surface
// so migrations, RLS policies and RPCs can be tested without Docker.
// Tags: AC-12 AC-14 SEC-RLS (PRD §17 Authorization tests)
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
// Storage buckets + realtime publication only exist on a real Supabase stack.
const SUPABASE_ONLY = /storage_realtime/

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  create table auth.users (
    id uuid primary key, email text, email_confirmed_at timestamptz,
    raw_user_meta_data jsonb default '{}'::jsonb
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
  -- Supabase Vault, minus the encryption (same functions and view).
  create schema vault;
  create table vault.secrets (
    id uuid primary key default gen_random_uuid(), name text unique, description text not null default '',
    secret text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
  );
  create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
  returns uuid language sql as $$
    insert into vault.secrets (secret, name, description) values (new_secret, new_name, coalesce(new_description, '')) returning id
  $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null,
    new_description text default null, new_key_id uuid default null)
  returns void language sql as $$
    update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
      description = coalesce(new_description, description), updated_at = now() where id = secret_id
  $$;
  revoke all on schema vault from public;
`

export type Db = Awaited<ReturnType<typeof createDb>>

/** @param beforeMigration runs before each migration file (seed data the way production had it). */
export async function createDb({ beforeMigration }: { beforeMigration?: (file: string, pg: PGlite) => Promise<void> } = {}) {
  const pg = new PGlite()
  await pg.exec(SUPABASE_STUB)
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    if (SUPABASE_ONLY.test(file)) continue
    await beforeMigration?.(file, pg)
    await pg.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  }

  /** Create an auth user (fires the profile trigger). */
  async function createUser(email: string, fullName = email.split('@')[0]) {
    const id = randomUUID()
    await pg.query(
      `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)`,
      [id, email, JSON.stringify({ full_name: fullName })],
    )
    return { id, email }
  }

  /** Run a statement as a role, optionally impersonating a user (like PostgREST does). */
  async function as<T = Record<string, unknown>>(
    who: { id: string; email?: string } | 'anon' | 'service_role',
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const role = who === 'anon' ? 'anon' : who === 'service_role' ? 'service_role' : 'authenticated'
    const sub = typeof who === 'object' ? who.id : ''
    const claims = typeof who === 'object' ? JSON.stringify({ sub: who.id, email: who.email, role }) : '{}'
    return pg.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [sub, claims])
      await tx.exec(`set local role ${role}`)
      const res = await tx.query<T>(sql, params)
      return res.rows
    })
  }

  /** Superuser query (test setup / assertions only). */
  async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    return (await pg.query<T>(text, params)).rows
  }

  /** Create an org with an admin, a reviewer and two members. */
  async function seedOrg(name = 'Acme', timezone = 'Asia/Kolkata') {
    const admin = await createUser(`admin-${randomUUID().slice(0, 8)}@acme.test`, 'Ada Admin')
    const reviewer = await createUser(`rev-${randomUUID().slice(0, 8)}@acme.test`, 'Rhea Reviewer')
    const member = await createUser(`mem-${randomUUID().slice(0, 8)}@acme.test`, 'Max Member')
    const member2 = await createUser(`mem2-${randomUUID().slice(0, 8)}@acme.test`, 'Mia Member')
    const [org] = await as<{ id: string }>('service_role', `select id from public.bootstrap_organization($1, $2, $3)`, [name, timezone, admin.id])
    await sql(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'reviewer'), ($1, $3, 'member'), ($1, $4, 'member')`,
      [org.id, reviewer.id, member.id, member2.id])
    return { orgId: org.id, admin, reviewer, member, member2 }
  }

  return { pg, createUser, as, sql, seedOrg }
}

/** Assert a promise rejects with a given SQLSTATE. */
export async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p
  } catch (e) {
    const actual = (e as { code?: string }).code
    if (actual !== code) throw new Error(`expected ${code}, got ${actual}: ${(e as Error).message}`)
    return
  }
  throw new Error(`expected failure ${code}, but call succeeded`)
}
