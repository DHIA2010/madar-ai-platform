-- Madar Business: customers, with everything that happened with each one.
--
-- A customer is the company (or person) behind a deal: read from the CRM's accounts when a CRM
-- is connected, otherwise made by Madar from the deal's company. It becomes a customer proper the
-- day a deal of its is won, an invoice is issued to it or a subscription starts (customer_since).
-- Before that it is a company the team is still selling to.

create table if not exists biz_customers (
  id uuid primary key,
  organization_id uuid not null,
  -- auto (made from a deal), manual (added by hand), or the CRM it was read from.
  origin varchar(16) not null default 'auto',
  external_id varchar(120),
  name varchar(200) not null,
  -- The name lower-cased and trimmed, for matching a deal's company to its customer.
  name_key varchar(200) not null,
  email varchar(254),
  phone varchar(32),
  website varchar(200),
  industry varchar(120),
  city varchar(120),
  owner_name varchar(120),
  -- The group this customer belongs to (a company with several branches or subscriptions).
  parent_id uuid,
  parent_external_id varchar(120),
  -- The parent was chosen in Madar by hand: the CRM's own parent no longer replaces it.
  parent_fixed boolean not null default false,
  notes text,
  customer_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_customers_org_name on biz_customers (organization_id, name_key);
create index if not exists idx_biz_customers_org_external
  on biz_customers (organization_id, external_id);
create index if not exists idx_biz_customers_org_parent on biz_customers (organization_id, parent_id);

-- The people at a customer (a CRM's contacts).
create table if not exists biz_customer_contacts (
  id uuid primary key,
  organization_id uuid not null,
  customer_id uuid,
  origin varchar(16) not null default 'manual',
  external_id varchar(120),
  customer_external_id varchar(120),
  full_name varchar(160),
  title varchar(120),
  email varchar(254),
  phone varchar(32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_customer_contacts_org
  on biz_customer_contacts (organization_id, customer_id);

-- Quotations read from the CRM (the ones written in Madar's own invoicing live there).
create table if not exists biz_quotes (
  id uuid primary key,
  organization_id uuid not null,
  origin varchar(16) not null default 'import',
  external_id varchar(120),
  customer_id uuid,
  deal_id uuid,
  customer_external_id varchar(120),
  deal_external_id varchar(120),
  quote_number varchar(60),
  subject varchar(200),
  customer_name varchar(200),
  amount numeric(14, 2) not null default 0,
  -- draft | sent | accepted | declined | expired
  status varchar(10) not null default 'sent',
  status_label varchar(80),
  issued_at timestamptz not null default now(),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_quotes_org on biz_quotes (organization_id, issued_at);
create index if not exists idx_biz_quotes_org_customer on biz_quotes (organization_id, customer_id);

-- Who was in touch with the customer, and when: calls, meetings, tasks and notes, read from the
-- CRM or written in Madar.
create table if not exists biz_activities (
  id uuid primary key,
  organization_id uuid not null,
  origin varchar(16) not null default 'manual',
  external_id varchar(120),
  customer_id uuid,
  deal_id uuid,
  lead_id uuid,
  -- call | meeting | task | note
  kind varchar(10) not null,
  subject varchar(300),
  body text,
  owner_name varchar(120),
  happened_at timestamptz not null default now(),
  -- The CRM's own ids of what the activity is about (a lead, a contact, an account, a deal),
  -- kept until each is matched to its record here.
  refs jsonb not null default '[]'::jsonb,
  -- A task: the day it was ticked as done (happened_at is the day it is due).
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_activities_org_customer
  on biz_activities (organization_id, customer_id);
create index if not exists idx_biz_activities_org_external
  on biz_activities (organization_id, external_id);
create index if not exists idx_biz_activities_org_lead
  on biz_activities (organization_id, lead_id);

alter table biz_deals add column if not exists customer_id uuid;
-- The CRM's own id of the deal's account.
alter table biz_deals add column if not exists customer_external_id varchar(120);
alter table biz_invoices add column if not exists customer_id uuid;
alter table biz_subscriptions add column if not exists customer_id uuid;
alter table biz_leads add column if not exists customer_id uuid;
