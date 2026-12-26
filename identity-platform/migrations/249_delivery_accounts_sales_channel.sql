-- Online orders (the delivery add-on): the customer's own account on a shop's page, and an
-- invoice that says whether it was sold online or at the till.

-- A customer's account on one shop's page. It starts with the phone it was made on (the first
-- order from a browser makes one and hands that browser its secret). Signing in with a code
-- sent to the mobile on WhatsApp proves the number: a proved account shows every order made
-- for that number at this shop, from any device.
create table if not exists delivery_accounts (
  id uuid primary key,
  organization_id uuid not null,
  token varchar(64) not null,
  name varchar(120) not null,
  phone varchar(32) not null,
  -- The number in WhatsApp's form (digits, country code first), once proved.
  phone_key varchar(20),
  verified_at timestamptz,
  -- Where the last delivery went, offered again at the next order.
  address varchar(400),
  latitude numeric(10, 7),
  longitude numeric(10, 7),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create unique index if not exists uq_delivery_accounts_token on delivery_accounts (token);
create index if not exists idx_delivery_accounts_phone_key
  on delivery_accounts (organization_id, phone_key);

alter table delivery_orders add column if not exists account_id uuid;
create index if not exists idx_delivery_orders_account on delivery_orders (account_id);

-- The codes sent. Only a hash is kept. A code lasts a few minutes and a few wrong tries.
create table if not exists delivery_sign_in_codes (
  id uuid primary key,
  organization_id uuid not null,
  phone_key varchar(20) not null,
  code_hash varchar(64) not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_delivery_sign_in_codes_phone
  on delivery_sign_in_codes (organization_id, phone_key);

-- Where an invoice was sold: 'online' for an order from the shop's page, 'offline' for the
-- till and everything else. The invoices already made for online orders are marked (each time
-- this runs, only the ones not yet marked).
alter table pos_invoices add column if not exists sales_channel varchar(10) not null default 'offline';
create index if not exists idx_pos_invoices_channel on pos_invoices (organization_id, sales_channel);

update pos_invoices set sales_channel = 'online'
 where sales_channel <> 'online'
   and id in (select invoice_id from delivery_orders where invoice_id is not null);
