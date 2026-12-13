-- The Device repair plugin (صيانة الأجهزة): a free add-on to the cashier (organization_plugins,
-- plugin "repair"). A device is received on a ticket, checked, priced, approved by the customer,
-- repaired and collected. Spare parts are the business's own products: they leave the branch's
-- stock on the ticket's tax invoice (POS invoice, ZATCA), issued when the customer collects. A
-- deposit at intake goes onto the customer's account and pays part of that invoice.

create table if not exists repair_settings (
  organization_id uuid primary key,
  -- The repair (labour) price the staff enter includes VAT.
  prices_include_tax boolean not null default true,
  -- Days from intake to the promised ready date.
  turnaround_days integer not null default 3,
  -- Warranty on a repair, in days (0 = none), printed on the receipt and the invoice note.
  warranty_days integer not null default 30,
  -- A device ready this many days and not collected counts as unclaimed.
  unclaimed_days integer not null default 14,
  -- Send the WhatsApp messages on their own (received, price to approve, ready) when the
  -- business can (the WhatsApp messaging app).
  auto_messages boolean not null default true,
  -- Printed at the bottom of the intake receipt.
  receipt_terms text,
  updated_at timestamptz not null default now()
);

create table if not exists repair_tickets (
  id uuid primary key,
  organization_id uuid not null,
  workspace_id uuid,
  ticket_number varchar(20) not null,
  customer_id uuid,
  customer_name varchar(160),
  customer_phone varchar(32),
  -- phone | tablet | laptop | computer | watch | console | other
  device_type varchar(16) not null default 'phone',
  brand varchar(60),
  model varchar(80),
  serial_number varchar(80),
  color varchar(40),
  -- The screen lock code, only when the customer chose to give it.
  passcode varchar(60),
  -- What came with the device (charger, case, SIM card ...).
  accessories jsonb not null default '[]'::jsonb,
  -- Scratches, a cracked screen ... as received.
  device_condition text,
  -- The customer's complaint, and the fault kind for the reports.
  issue text not null,
  fault_type varchar(24),
  -- What the technician found.
  diagnosis text,
  -- received | diagnosing | awaiting_approval | repairing | ready | delivered | cancelled
  status varchar(20) not null default 'received',
  -- The device goes back without the repair (the customer declined or it could not be fixed).
  unrepaired boolean not null default false,
  technician_user_id uuid,
  technician_name varchar(160),
  -- The price told at intake, and the final repair price (labour) and parts, VAT included.
  estimate numeric(12,2),
  labor_amount numeric(12,2) not null default 0,
  parts_total numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  -- none | pending | approved | declined
  approval_status varchar(12) not null default 'none',
  approval_via varchar(16),
  approved_at timestamptz,
  deposit_amount numeric(12,2) not null default 0,
  invoice_id uuid,
  invoice_number varchar(30),
  warranty_days integer not null default 0,
  warranty_until timestamptz,
  notes text,
  promised_at timestamptz,
  ready_at timestamptz,
  delivered_at timestamptz,
  received_notified_at timestamptz,
  approval_notified_at timestamptz,
  ready_notified_at timestamptz,
  reminded_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_repair_tickets_org_status on repair_tickets(organization_id, status);
create index if not exists idx_repair_tickets_org_created on repair_tickets(organization_id, created_at);
create unique index if not exists idx_repair_tickets_number on repair_tickets(organization_id, ticket_number);

-- Spare parts used, from the business's products (or a part typed by hand, without stock).
create table if not exists repair_ticket_parts (
  id uuid primary key,
  ticket_id uuid not null,
  product_id uuid,
  variant_id uuid,
  name varchar(200) not null,
  quantity numeric(12,3) not null,
  -- The price shown to the customer, VAT included.
  unit_price numeric(12,2) not null,
  line_total numeric(12,2) not null,
  position integer not null default 0
);
create index if not exists idx_repair_ticket_parts_ticket on repair_ticket_parts(ticket_id);

-- Everything that happened to a ticket, in order: stages, price, approval, payments, messages.
create table if not exists repair_ticket_events (
  id uuid primary key,
  ticket_id uuid not null,
  kind varchar(24) not null,
  detail jsonb not null default '{}'::jsonb,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_repair_ticket_events_ticket on repair_ticket_events(ticket_id);

create table if not exists repair_ticket_counters (
  organization_id uuid primary key,
  next_number integer not null default 1
);
