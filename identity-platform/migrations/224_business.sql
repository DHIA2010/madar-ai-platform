-- Madar Business (مدار للأعمال): for companies that buy ads to get leads and close them in a
-- CRM. Their leads, deals and invoices are kept here -- from a file exported from any CRM, from
-- the website form (the capture address), by hand, and later from the CRM itself (Zoho, HubSpot)
-- -- so the ad spend Madar already reads can be set against the leads, deals and money each
-- campaign really brought. Every row belongs to one organization.

create table if not exists biz_settings (
  organization_id uuid primary key,
  -- The public key of the capture address and the website script: names the organization
  -- without a sign-in.
  capture_key varchar(40) not null,
  -- The CRMs this organization asked to be told about (comma list: zoho,hubspot...).
  crm_interest varchar(200) not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_biz_settings_capture_key on biz_settings (capture_key);

create table if not exists biz_leads (
  id uuid primary key,
  organization_id uuid not null,
  -- Where the row came from: import | form | manual | sample | zoho | hubspot
  origin varchar(16) not null default 'manual',
  -- The row's own id in the system it came from, to update it instead of adding it twice.
  external_id varchar(120),
  full_name varchar(160),
  company varchar(160),
  email varchar(254),
  phone varchar(32),
  -- Matching keys: the email lowercased, the phone as digits (Saudi mobiles as 9665XXXXXXXX).
  email_key varchar(254),
  phone_key varchar(20),
  -- new | contacted | qualified | unqualified | converted
  status varchar(16) not null default 'new',
  -- The status in the CRM's own words, as it arrived.
  status_label varchar(80),
  owner_name varchar(120),
  utm_source varchar(200),
  utm_medium varchar(200),
  utm_campaign varchar(200),
  utm_content varchar(200),
  utm_term varchar(200),
  -- utm_campaign in its matchable form (tracking/utm.ts normalizeUtmValue).
  campaign_key varchar(120),
  click_id varchar(300),
  -- google | meta | snapchat | tiktok | microsoft | x
  click_id_type varchar(20),
  landing_page varchar(300),
  referrer varchar(200),
  -- Where the lead came from, worked out from the fields above:
  -- google_ads | meta_ads | snapchat_ads | tiktok_ads | chatgpt_ads | organic | social | email |
  -- referral | direct | other | unknown
  platform varchar(16) not null default 'unknown',
  notes text,
  -- When the lead was created in its own system (not when it reached Madar).
  lead_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- When the lead was first contacted: stamped the moment its status leaves 'new' inside Madar, or
-- taken from the import file when it has that column. Empty when nobody knows.
alter table biz_leads add column if not exists first_contact_at timestamptz;

create index if not exists idx_biz_leads_org_lead_at on biz_leads (organization_id, lead_at);
create index if not exists idx_biz_leads_org_platform on biz_leads (organization_id, platform);
create index if not exists idx_biz_leads_org_external on biz_leads (organization_id, external_id);

create table if not exists biz_deals (
  id uuid primary key,
  organization_id uuid not null,
  origin varchar(16) not null default 'manual',
  external_id varchar(120),
  -- The lead the deal came from, when it could be found.
  lead_id uuid,
  title varchar(200) not null,
  company varchar(160),
  contact_email varchar(254),
  contact_phone varchar(32),
  -- open | won | lost
  stage varchar(8) not null default 'open',
  -- The stage in the CRM's own words.
  stage_label varchar(80),
  amount numeric(14, 2) not null default 0,
  owner_name varchar(120),
  lost_reason varchar(200),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_biz_deals_org_opened on biz_deals (organization_id, opened_at);
create index if not exists idx_biz_deals_org_lead on biz_deals (organization_id, lead_id);
create index if not exists idx_biz_deals_org_external on biz_deals (organization_id, external_id);

create table if not exists biz_invoices (
  id uuid primary key,
  organization_id uuid not null,
  origin varchar(16) not null default 'import',
  external_id varchar(120),
  deal_id uuid,
  lead_id uuid,
  invoice_number varchar(60),
  customer_name varchar(160),
  customer_email varchar(254),
  amount numeric(14, 2) not null default 0,
  -- draft | sent | paid | overdue | void
  status varchar(8) not null default 'sent',
  issued_at timestamptz not null default now(),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_biz_invoices_org_issued on biz_invoices (organization_id, issued_at);
create index if not exists idx_biz_invoices_org_lead on biz_invoices (organization_id, lead_id);
create index if not exists idx_biz_invoices_org_external on biz_invoices (organization_id, external_id);

-- A company's own Google Search Console: the person signs in with Google and allows read-only
-- access. The refresh token is kept sealed; site_url is the property that person picked.
create table if not exists biz_search_console (
  organization_id uuid primary key,
  sealed_refresh_token text,
  google_email varchar(320),
  site_url varchar(320),
  connected_at timestamptz,
  updated_at timestamptz not null default now()
);

-- A Google sign-in on its way: the state Google hands back names the organization. Short-lived.
create table if not exists biz_google_states (
  state varchar(64) primary key,
  organization_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now()
);

-- The searches a company follows day by day in its Search Console page.
create table if not exists biz_search_keywords (
  id uuid primary key,
  organization_id uuid not null,
  keyword varchar(200) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_biz_search_keywords_org on biz_search_keywords (organization_id);

-- The subscriptions a company sells to its own customers (Madar keeps the book, it does not
-- collect the money): who is subscribed, to what, for how much, when it renews, who left.
create table if not exists biz_plans (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(120) not null,
  -- The price of one billing interval.
  amount numeric(14, 2) not null default 0,
  -- month | quarter | half | year
  billing_interval varchar(8) not null default 'month',
  created_at timestamptz not null default now()
);

create index if not exists idx_biz_plans_org on biz_plans (organization_id);

create table if not exists biz_subscriptions (
  id uuid primary key,
  organization_id uuid not null,
  -- import | manual | sample
  origin varchar(16) not null default 'manual',
  external_id varchar(120),
  -- The lead this subscriber first was: where the ad that brought them is read from.
  lead_id uuid,
  customer_name varchar(160) not null,
  customer_email varchar(254),
  customer_phone varchar(32),
  plan_name varchar(120),
  -- What one billing interval costs.
  amount numeric(14, 2) not null default 0,
  billing_interval varchar(8) not null default 'month',
  -- trial | active | past_due | paused | cancelled
  status varchar(12) not null default 'active',
  started_at timestamptz not null default now(),
  -- A renewal date on record; a running subscription rolls forward from it by its interval.
  renews_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason varchar(200),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_biz_subscriptions_org on biz_subscriptions (organization_id, status);
create index if not exists idx_biz_subscriptions_org_lead on biz_subscriptions (organization_id, lead_id);
