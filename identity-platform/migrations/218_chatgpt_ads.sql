-- ChatGPT Ads (OpenAI's Ads API, https://developers.openai.com/ads): a business connects its ad
-- account by pasting an API key made in ChatGPT Ads Manager → Settings. One key belongs to one
-- ad account, so the account sits on the connection itself. The key is kept encrypted
-- (AES-256-GCM, like every other connector's token). Synced campaigns, ad groups, ads and their
-- daily numbers are kept as raw records, the same shape as tiktok_ads_records, so the campaigns
-- list, dashboard and channels read them alike.

create table if not exists chatgpt_ads_connections (
  id uuid primary key,
  provider text not null default 'chatgpt_ads',
  organization_id uuid not null,
  workspace_id uuid,
  project_id uuid not null,
  -- The ad account the key belongs to (GET /v1/ad_account).
  account_id varchar(120) not null,
  account_name varchar(255),
  currency_code varchar(8),
  time_zone varchar(64),
  encrypted_api_key text not null,
  status varchar(32) not null default 'connected'
    check (status in ('connected', 'paused', 'disconnected', 'error')),
  connection_name varchar(255),
  last_connected_at timestamptz,
  last_disconnected_at timestamptz,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_chatgpt_ads_connections_project
  on chatgpt_ads_connections(project_id) where deleted_at is null;
create index if not exists idx_chatgpt_ads_connections_org
  on chatgpt_ads_connections(organization_id);

create table if not exists chatgpt_ads_sync_runs (
  id uuid primary key,
  connection_id uuid not null,
  organization_id uuid not null,
  workspace_id uuid,
  project_id uuid,
  customer_id varchar(120) not null,
  date_start date not null,
  date_end date not null,
  idempotency_key varchar(200) not null,
  status varchar(16) not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed')),
  metrics jsonb,
  error_code varchar(120),
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_chatgpt_ads_sync_runs_idempotency
  on chatgpt_ads_sync_runs(connection_id, idempotency_key);

-- entity_type: campaigns | ad_groups | ads | campaign_insights | ad_group_insights | ad_insights.
-- An insights row's entity_id is "<campaign|ad group|ad id>:<YYYY-MM-DD>"; payload is the API's
-- own object (spend in major currency units).
create table if not exists chatgpt_ads_records (
  id uuid primary key,
  connection_id uuid not null,
  customer_id varchar(120) not null,
  entity_type varchar(32) not null,
  entity_id varchar(255) not null,
  record_date date,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_chatgpt_ads_records_entity
  on chatgpt_ads_records(connection_id, entity_type, entity_id);
create index if not exists idx_chatgpt_ads_records_type_date
  on chatgpt_ads_records(connection_id, entity_type, record_date);
