-- A store's automatic WhatsApp messages (30 December 2026), sent from the store's own number
-- with templates Meta approved on the store's own account (business/store-messages.ts): an
-- order was received, shipped, delivered, and a reminder of a cart left behind.

-- Which messages a store switched on. No row means off.
create table if not exists biz_store_messages (
  organization_id uuid not null,
  -- order_confirmed | order_shipped | order_delivered | cart_reminder
  kind varchar(32) not null,
  enabled boolean not null default false,
  -- A cart reminder waits this long after the cart was left.
  delay_minutes integer not null default 60,
  -- Only orders and carts made after this are messaged, so switching a message on never
  -- writes to the customers of old orders.
  enabled_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, kind)
);

-- Every message sent (or not sent, with why), once per order or cart and kind.
create table if not exists biz_store_message_log (
  id uuid primary key,
  organization_id uuid not null,
  kind varchar(32) not null,
  -- The order or cart it is about, as "<platform>:<id>".
  ref text not null,
  phone text,
  -- sent | failed | skipped
  status varchar(16) not null,
  detail text,
  wa_message_id text,
  created_at timestamptz not null default now()
);
create unique index if not exists biz_store_message_log_once_idx
  on biz_store_message_log (organization_id, kind, ref);
create index if not exists biz_store_message_log_org_idx
  on biz_store_message_log (organization_id, created_at desc);

-- Carts customers left without paying, as the store's platform announced them.
create table if not exists biz_store_carts (
  id uuid primary key,
  organization_id uuid not null,
  -- salla | zid
  platform varchar(16) not null,
  cart_id text not null,
  phone text,
  customer_name text,
  total numeric(12, 2),
  -- What is in it, in a line.
  items text,
  checkout_url text,
  -- open | reminded | purchased | recovered | skipped
  status varchar(16) not null default 'open',
  -- The order that followed a reminder, and what it was worth.
  recovered_order text,
  recovered_amount numeric(12, 2),
  left_at timestamptz not null default now(),
  reminded_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists biz_store_carts_once_idx
  on biz_store_carts (organization_id, platform, cart_id);
create index if not exists biz_store_carts_due_idx
  on biz_store_carts (status, left_at);
