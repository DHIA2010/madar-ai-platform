-- The cashier's add-on «التوصيل والطلب أونلاين» (plugin "delivery").
--
-- A shop shares one link. Its customers see the shop's products with their prices and what is
-- in stock in the branch that serves them, fill a cart, and send an order with their name,
-- mobile and location, for delivery or for pickup. The order arrives in the shop's board. It is
-- paid at the door or at pickup, and paying it makes the cashier's tax invoice, which takes the
-- stock out of the branch.

create table if not exists delivery_settings (
  organization_id uuid primary key,
  slug varchar(60) not null,
  published boolean not null default false,
  display_name varchar(120),
  tagline varchar(200),
  logo_url text,
  accent_color varchar(9) not null default '#0f766e',
  phone varchar(32),
  whatsapp varchar(32),
  notice varchar(300),
  -- Switched off by the shop for a while (busy, closed): the page stays, ordering stops.
  accepting_orders boolean not null default true,
  delivery_enabled boolean not null default true,
  pickup_enabled boolean not null default true,
  delivery_fee numeric(12, 2) not null default 0,
  -- An order of this value or more is delivered free (null: never).
  free_delivery_from numeric(12, 2),
  min_order numeric(12, 2) not null default 0,
  -- What the customer is told about when it arrives ("خلال 45 دقيقة").
  delivery_time_note varchar(120),
  -- Shows how many are left of each product.
  show_stock boolean not null default false,
  -- Products with nothing left are not shown at all (otherwise shown as sold out).
  hide_sold_out boolean not null default false,
  -- The branches that take online orders (empty: the first branch).
  workspace_ids jsonb not null default '[]'::jsonb,
  hidden_products jsonb not null default '[]'::jsonb,
  hidden_categories jsonb not null default '[]'::jsonb,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_delivery_settings_slug on delivery_settings (slug);

create table if not exists delivery_orders (
  id uuid primary key,
  organization_id uuid not null,
  workspace_id uuid not null,
  order_number integer not null,
  -- The secret in the customer's own link to the order.
  token varchar(40) not null,
  -- delivery | pickup
  order_type varchar(10) not null,
  -- new | preparing | ready | out | completed | rejected | cancelled
  status varchar(12) not null default 'new',
  customer_name varchar(120) not null,
  customer_phone varchar(32) not null,
  customer_id uuid,
  -- Where it goes: the point the customer's phone gave, and the words they added.
  latitude numeric(10, 7),
  longitude numeric(10, 7),
  address varchar(400),
  note varchar(400),
  -- How the customer means to pay at the door: cash | card
  pay_with varchar(8) not null default 'cash',
  subtotal numeric(12, 2) not null default 0,
  delivery_fee numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  items_count numeric(12, 3) not null default 0,
  driver_name varchar(120),
  reject_reason varchar(300),
  invoice_id uuid,
  invoice_number varchar(40),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  ready_at timestamptz,
  out_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_delivery_orders_token on delivery_orders (token);
create unique index if not exists uq_delivery_orders_number
  on delivery_orders (organization_id, order_number);
create index if not exists idx_delivery_orders_org_status
  on delivery_orders (organization_id, status);

create table if not exists delivery_order_items (
  id uuid primary key,
  order_id uuid not null,
  product_id uuid,
  name varchar(300) not null,
  unit varchar(40),
  image_url text,
  -- As the customer read it: VAT included.
  unit_price numeric(12, 2) not null,
  -- The VAT inside that price, as a fraction (0.15).
  tax_rate numeric(6, 4) not null default 0,
  quantity numeric(12, 3) not null,
  position integer not null default 0
);
create index if not exists idx_delivery_order_items_order on delivery_order_items (order_id);
