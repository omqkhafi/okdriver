create table tenants (id uuid primary key, name text not null, created_at timestamptz not null default now());
create table users (id bigint generated always as identity primary key, tenant_id uuid not null, email text not null unique, name text, role text not null default 'member', profile jsonb not null default '{}', tags text[] not null default '{}', deleted_at timestamptz, created_at timestamptz not null default now());
create table orders (id bigint generated always as identity primary key, tenant_id uuid not null, user_id bigint not null references users, status text not null, total numeric(12,2) not null, version integer not null default 0, created_at timestamptz not null default now());
create table order_items (id bigint generated always as identity primary key, order_id bigint not null references orders, sku text not null, quantity integer not null, price numeric(12,2) not null);
create table jobs (id bigint generated always as identity primary key, queue text not null, key text unique, payload jsonb not null, status text not null default 'ready', attempts integer not null default 0, claimed_by text, run_at timestamptz not null default now(), tenant_id uuid);
create table idempotency (key text primary key, tenant_id uuid, status text not null, claim text, response jsonb, expires_at timestamptz not null);
create table documents (id bigint generated always as identity primary key, tenant_id uuid not null, title text not null, body text not null, embedding double precision[], search tsvector, updated_at timestamptz not null default now());
create schema audit;
create table audit.entries (seq bigint generated always as identity primary key, actor text not null, action text not null, at timestamptz not null default now());
