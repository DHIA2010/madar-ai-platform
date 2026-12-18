-- The Electronic Menu app (its own subscription, menuEnabled): a restaurant's or coffee shop's
-- menu on the customer's phone, opened by scanning a QR code. The business builds the menu
-- (sections, items, pictures, sizes and extras), prints a QR code for each table, and -- when it
-- chooses to -- takes orders from the table or for pickup and follows each one to its end.

-- One row per organization: the menu page's address, its look, and how it takes orders.
create table if not exists menu_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  -- The page's address: /m/<slug>. Empty until the business chooses one.
  slug varchar(60),
  -- Whether customers can open the page at all.
  published boolean not null default false,
  display_name text,
  display_name_en text,
  tagline text,
  tagline_en text,
  logo_url text,
  cover_url text,
  accent_color varchar(9) not null default '#c2410c',
  theme varchar(8) not null default 'light',
  -- list: a row per item with its picture beside it. grid: two picture cards a row.
  layout varchar(8) not null default 'list',
  default_language varchar(2) not null default 'ar',
  -- Whether the page offers English beside Arabic.
  english_enabled boolean not null default true,
  phone text,
  whatsapp text,
  address text,
  map_url text,
  instagram text,
  wifi_name text,
  wifi_password text,
  -- A line across the top of the page (an offer, a notice), when set.
  notice text,
  notice_en text,
  -- Opening hours, a row per weekday (0 = Sunday): [{ day, closed, open, close }]. Null: not shown.
  hours jsonb,
  -- view: the menu is read only. madar: orders come to Madar's orders board. whatsapp: the cart
  -- is sent as a WhatsApp message to the business.
  ordering_mode varchar(10) not null default 'view',
  dine_in_enabled boolean not null default true,
  pickup_enabled boolean not null default true,
  -- A pause for a busy kitchen: the menu stays open, new orders wait.
  accepting_orders boolean not null default true,
  -- An order goes straight to "preparing" without waiting for the staff to accept it.
  auto_accept boolean not null default false,
  call_waiter_enabled boolean not null default true,
  show_calories boolean not null default true,
  -- Minutes an order usually takes, told to the customer. Null: nothing is promised.
  prep_minutes integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_menu_settings_slug on menu_settings(slug);

create table if not exists menu_sections (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  name_en text,
  -- A section served only part of the day (breakfast): "HH:MM" both, or neither.
  available_from varchar(5),
  available_to varchar(5),
  is_visible boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_menu_sections_org on menu_sections(organization_id);

create table if not exists menu_items (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  section_id uuid not null references menu_sections(id) on delete cascade,
  -- The cashier product this item sells, when it was made from one: an order's invoice line
  -- carries the product, so its stock and sales reports follow.
  product_id uuid,
  name text not null,
  name_en text,
  description text,
  description_en text,
  -- As the customer reads it: VAT included.
  price numeric(12, 2) not null default 0,
  -- The price before an offer, shown struck through.
  compare_price numeric(12, 2),
  image_url text,
  calories integer,
  -- Codes from the app's own lists (menu/catalog.ts).
  allergens jsonb not null default '[]'::jsonb,
  tags jsonb not null default '[]'::jsonb,
  -- Sizes and extras: [{ id, name, nameEn, type: single|multi, required, max,
  --   choices: [{ id, name, nameEn, price }] }].
  option_groups jsonb not null default '[]'::jsonb,
  is_visible boolean not null default true,
  -- false: shown as sold out, cannot be ordered.
  is_available boolean not null default true,
  sort_order integer not null default 0,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_menu_items_org on menu_items(organization_id);
create index if not exists idx_menu_items_section on menu_items(section_id);

-- A table (or any spot with its own QR code: a counter, a car window). The code is what its
-- QR carries, so an order knows where it came from.
create table if not exists menu_tables (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  area text,
  code varchar(16) not null,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_menu_tables_code on menu_tables(code);
create index if not exists idx_menu_tables_org on menu_tables(organization_id);

-- Order numbers start again at 1 every day, as a kitchen calls them out.
create table if not exists menu_order_counters (
  organization_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  next_number integer not null default 1,
  primary key (organization_id, day)
);

create table if not exists menu_orders (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  order_number integer not null,
  -- The secret in the customer's own link to this order.
  token varchar(40) not null,
  order_type varchar(10) not null,
  table_id uuid,
  table_name text,
  customer_name text,
  customer_phone text,
  note text,
  language varchar(2) not null default 'ar',
  -- new -> preparing -> ready -> completed; rejected by the staff, cancelled by the customer.
  status varchar(12) not null default 'new',
  reject_reason text,
  total numeric(12, 2) not null default 0,
  items_count integer not null default 0,
  invoice_id uuid,
  invoice_number text,
  rating integer,
  feedback text,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  ready_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_menu_orders_token on menu_orders(token);
create index if not exists idx_menu_orders_org_day on menu_orders(organization_id, day);
create index if not exists idx_menu_orders_org_status on menu_orders(organization_id, status);

create table if not exists menu_order_items (
  id uuid primary key,
  order_id uuid not null references menu_orders(id) on delete cascade,
  item_id uuid,
  product_id uuid,
  name text not null,
  name_en text,
  -- One unit with its chosen options, VAT included.
  unit_price numeric(12, 2) not null,
  quantity integer not null,
  -- What was chosen: [{ group, groupEn, choice, choiceEn, price }].
  options jsonb not null default '[]'::jsonb,
  note text,
  position integer not null default 0
);
create index if not exists idx_menu_order_items_order on menu_order_items(order_id);

-- A table asking for the waiter or the bill.
create table if not exists menu_calls (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  table_id uuid not null,
  table_name text not null,
  kind varchar(8) not null,
  status varchar(6) not null default 'open',
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists idx_menu_calls_org_status on menu_calls(organization_id, status);

-- How many times the menu was opened each day.
create table if not exists menu_daily_views (
  organization_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  views integer not null default 0,
  primary key (organization_id, day)
);

-- Madar Complete includes every app, the ones added later too: organizations already on the
-- bundle get the menu switched on. Migrations re-run on every deploy, so this runs only while
-- the launch row (inserted last) is missing. A bundle still on its free trial is left alone:
-- its apps each carry the trial's end date, which this step cannot give the new one.
update organizations
   set settings = coalesce(settings, '{}'::jsonb) || '{"menuEnabled": true}'::jsonb
 where id in (
         select organization_id from organization_subscriptions
          where application = 'madarComplete' and status = 'active'
       )
   and not exists (select 1 from platform_launches where key = 'electronic_menu');

insert into platform_launches (key) values ('electronic_menu')
on conflict (key) do nothing;
