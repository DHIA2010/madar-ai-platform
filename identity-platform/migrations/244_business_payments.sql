-- Madar Business: payments of subscriptions.
--
-- A payment is recorded by a person, or sent by the platform of the company through the billing
-- address (one secret key per company). It carries how it was treated the day it came in: the
-- tax invoice issued for it (if the company chose that), and over how many months its revenue
-- is spread (if the company chose that). The accounting pass reads this table.

create table if not exists biz_payments (
  id uuid primary key,
  organization_id uuid not null,
  -- api | manual
  origin varchar(10) not null default 'manual',
  -- The number the platform has for this payment (one payment per number).
  external_id varchar(120),
  subscription_id uuid,
  lead_id uuid,
  customer_name varchar(200),
  plan_name varchar(160),
  -- What was paid, VAT included, and the VAT in it.
  amount numeric(14, 2) not null default 0,
  tax numeric(14, 2) not null default 0,
  -- cash | card | bank
  method varchar(10) not null default 'bank',
  -- pending (waits for an employee) | paid | refunded | rejected (never reached the books)
  status varchar(10) not null default 'paid',
  -- The platform reported a refund that an employee has not judged yet.
  refund_pending boolean not null default false,
  reviewed_by uuid,
  reviewed_at timestamptz,
  paid_at timestamptz not null default now(),
  refunded_at timestamptz,
  -- The time this payment covers.
  period_start date,
  period_end date,
  -- Over how many months the revenue is earned (0 or 1: on the day it was paid).
  spread_months integer not null default 0,
  -- The tax invoice issued for it and the credit note of its refund (sales_invoices).
  invoice_id uuid,
  credit_note_id uuid,
  -- Why no invoice could be issued although the company asked for one.
  invoice_error varchar(300),
  notes varchar(500),
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_biz_payments_external
  on biz_payments (organization_id, external_id);
create index if not exists idx_biz_payments_org on biz_payments (organization_id, paid_at);
create index if not exists idx_biz_payments_subscription
  on biz_payments (organization_id, subscription_id);

create table if not exists biz_billing_settings (
  organization_id uuid primary key,
  -- The secret key of the billing address, kept as its hash, and its last characters to show.
  api_key_hash varchar(64),
  api_key_hint varchar(8),
  -- What the platform sends waits for an employee to approve it before it reaches the books.
  review_first boolean not null default false,
  -- Each payment gets a tax invoice by itself.
  auto_invoice boolean not null default false,
  -- A plan paid for several months ahead is earned a month at a time.
  spread_revenue boolean not null default false,
  vat_rate numeric(5, 2) not null default 15,
  -- The amounts sent already hold the VAT.
  prices_include_vat boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_billing_settings_key on biz_billing_settings (api_key_hash);

-- Every message the billing address took in: once each, and what became of it.
create table if not exists biz_billing_events (
  id uuid primary key,
  organization_id uuid not null,
  event_id varchar(160) not null,
  type varchar(40) not null,
  -- done | held (a person must look) | error
  status varchar(8) not null default 'done',
  detail varchar(300),
  payload jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_biz_billing_events_event
  on biz_billing_events (organization_id, event_id);
create index if not exists idx_biz_billing_events_org
  on biz_billing_events (organization_id, created_at);
