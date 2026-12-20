-- Madar Business: one sales flow for every CRM (business/crm/flow.ts).
--
-- A company keeps its customers either in Madar's own CRM (the default: leads and deals are
-- written in Madar) or in a system outside it (Zoho first), which Madar then reads.

-- Where an open deal stands in the flow: qualification, proposal or negotiation. Null on a
-- closed deal, and on deals saved before the step existed (read as qualification).
alter table biz_deals add column if not exists step varchar(16);

-- The company's CRM: which system, the sign-in Madar reads it with (sealed), what the company
-- chose its own stage names to mean, and how the last read went.
create table if not exists biz_crm (
  organization_id uuid primary key,
  provider varchar(16) not null default 'madar',
  sealed_refresh_token text,
  -- Where that company's data lives (the CRM answers from a per-region address).
  api_domain varchar(160),
  accounts_server varchar(160),
  -- Who signed in, as the CRM names them.
  account_label varchar(200),
  -- The company's own stage names -> Madar's flow: {"lead": {...}, "deal": {...}}.
  stage_map jsonb not null default '{}'::jsonb,
  -- The stage names seen in that CRM, for the matching page: {"lead": [...], "deal": [...]}.
  labels jsonb not null default '{}'::jsonb,
  connected_at timestamptz,
  synced_at timestamptz,
  -- Records changed after this moment are read next time.
  cursor_at timestamptz,
  problem varchar(20),
  detail varchar(300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The sign-in in progress: ties the CRM's answer back to the organization that asked.
create table if not exists biz_crm_states (
  state varchar(64) primary key,
  organization_id uuid not null,
  user_id uuid not null,
  provider varchar(16) not null,
  -- The address the CRM was told to send the person back to (it must be repeated exactly).
  redirect_uri varchar(300) not null,
  created_at timestamptz not null default now()
);
