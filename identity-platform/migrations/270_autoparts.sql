-- The Auto parts plugin (قطع غيار السيارات): a sector plugin of the cashier for shops that sell
-- car parts, oils and the like. Nothing here replaces the catalogue: a part IS a product (its
-- stock, purchases and invoices are the product's), and these tables only add what such a shop
-- needs beside it.

-- What a car part carries beside the product: its numbers, its maker, the cars it fits, where it
-- sits on the shelves and how long it is guaranteed.
create table if not exists autoparts_parts (
  organization_id uuid not null,
  product_id uuid not null,
  part_number varchar(80),
  -- Other numbers the same part is known by (another maker's, the old number): ["04465-33450"].
  alt_numbers jsonb not null default '[]'::jsonb,
  brand varchar(80),
  -- original (وكالة) | commercial (تجاري) | used (مستعمل)
  quality varchar(20),
  shelf varchar(60),
  warranty_days integer,
  -- The cars it fits: [{"make": "تويوتا", "model": "كامري", "yearFrom": 2018, "yearTo": 2023}].
  -- An empty model is every model of the make; a missing year is an open end.
  fitments jsonb not null default '[]'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, product_id)
);

-- A customer's car, known by its plate within the business.
create table if not exists autoparts_vehicles (
  id uuid primary key,
  organization_id uuid not null,
  customer_name varchar(160),
  customer_phone varchar(40),
  plate varchar(40),
  -- The plate without spaces or dashes, in one case: what two spellings of one plate share.
  plate_key varchar(40),
  make varchar(80),
  model varchar(80),
  year integer,
  vin varchar(40),
  odometer integer,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_autoparts_vehicles_org
  on autoparts_vehicles(organization_id, updated_at);
create index if not exists idx_autoparts_vehicles_plate
  on autoparts_vehicles(organization_id, plate_key);

-- Each time the car was served at the counter: the invoice, and what its odometer read.
create table if not exists autoparts_visits (
  id uuid primary key,
  organization_id uuid not null,
  vehicle_id uuid not null,
  invoice_number varchar(60),
  odometer integer,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_autoparts_visits_vehicle
  on autoparts_visits(organization_id, vehicle_id, created_at);

-- The next oil change a car is due: by a date, by an odometer reading, or both. The staff send
-- the customer the reminder and mark it.
create table if not exists autoparts_reminders (
  id uuid primary key,
  organization_id uuid not null,
  vehicle_id uuid not null,
  visit_id uuid,
  -- YYYY-MM-DD
  due_date varchar(10),
  due_odometer integer,
  -- pending | sent | done
  status varchar(16) not null default 'pending',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_autoparts_reminders_org
  on autoparts_reminders(organization_id, status, due_date);

create table if not exists autoparts_settings (
  organization_id uuid primary key,
  oil_interval_km integer not null default 5000,
  oil_interval_months integer not null default 3,
  -- The business's own wording of the reminder; Madar's when empty.
  reminder_text text,
  updated_at timestamptz not null default now()
);
