-- Booking's automatic offers: a discount on a visit's price that needs no code. It applies by
-- itself to the services it names (or all of them) on the days it runs, in the staff's booking
-- window and on the public page alike. The best one wins, and a coupon still works on top.
create table if not exists booking_promotions (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  -- percent: value is a percentage. fixed: value is an amount off each person's visit.
  kind varchar(8) not null default 'percent',
  value numeric(12, 2) not null,
  max_discount numeric(12, 2),
  -- The days of the visit it runs on (not the day the booking is made).
  starts_on date,
  ends_on date,
  -- 0 is Sunday. Empty means every day of the week.
  days_of_week jsonb not null default '[]'::jsonb,
  -- Empty means every service.
  service_ids jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_booking_promotions_org on booking_promotions(organization_id);

-- What an offer took off a booking (part of its discount), kept by name for the reports even
-- after the offer is deleted.
alter table bookings add column if not exists promotion_id uuid;
alter table bookings add column if not exists promotion_name text;
alter table bookings add column if not exists promotion_discount numeric(12, 2) not null default 0;
