-- The Electronic Menu, third step: a table order can ask for the customer's name and mobile
-- (never required), so the business collects its customers from the tables too. An order also
-- gains a step between "ready" and its payment: 'served' (handed to the customer), kept in
-- menu_orders.status like the others.
alter table menu_settings add column if not exists ask_table_customer boolean not null default true;
alter table menu_orders add column if not exists served_at timestamptz;

-- The phone that asked to be told about one order (web push), until the order ends.
create table if not exists menu_order_push (
  order_id uuid primary key references menu_orders(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
