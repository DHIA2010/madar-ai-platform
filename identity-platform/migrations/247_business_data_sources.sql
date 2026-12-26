-- Madar Business: data sources.
--
-- A data source is an address on the company's own system that answers a question about one
-- thing (an order, a booking, a balance, a shipment) when given what identifies it. The company
-- writes it once. A conversation flow asks it in a step, and the AI asks it by itself when a
-- customer's question needs it. Each asking is kept, so the company sees what was asked and
-- what came back.

create table if not exists biz_data_sources (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(80) not null,
  -- What it answers, in the company's words (the AI reads this to know when to ask it).
  purpose varchar(400) not null default '',
  -- GET | POST
  method varchar(4) not null default 'GET',
  url varchar(600) not null,
  -- The secret sent with every asking, kept unreadable.
  secret_enc text,
  -- What it must be given: [{ "key", "label" }]
  inputs jsonb not null default '[]'::jsonb,
  -- The names of what it answered the last time it found something.
  fields jsonb not null default '[]'::jsonb,
  -- The AI may ask it by itself, outside any flow.
  ai_enabled boolean not null default true,
  -- Asked only for a customer the company's records know.
  known_only boolean not null default false,
  enabled boolean not null default true,
  -- found | not_found | failed
  last_outcome varchar(12),
  last_detail varchar(200),
  last_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_biz_data_sources_org on biz_data_sources (organization_id);

create table if not exists biz_data_source_calls (
  id uuid primary key,
  organization_id uuid not null,
  source_id uuid not null,
  conversation_id uuid,
  -- flow | ai | test
  asked_by varchar(8) not null,
  outcome varchar(12) not null,
  detail varchar(200),
  took_ms integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_data_source_calls_org
  on biz_data_source_calls (organization_id, created_at);
create index if not exists idx_biz_data_source_calls_source
  on biz_data_source_calls (source_id, created_at);
