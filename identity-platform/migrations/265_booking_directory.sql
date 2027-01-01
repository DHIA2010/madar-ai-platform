-- «احجز مع مدار»: Madar's public directory of the businesses that take bookings through Madar
-- Booking. A business asks to be listed (its city and kind), and shows once Madar approves it.
alter table booking_settings add column if not exists directory_listed boolean not null default false;
-- pending | approved | rejected. Null while the business has not asked.
alter table booking_settings add column if not exists directory_status varchar(12);
alter table booking_settings add column if not exists directory_city text;
-- salon | barber | clinic | spa | sports | other
alter table booking_settings add column if not exists directory_category varchar(20);
alter table booking_settings add column if not exists directory_requested_at timestamptz;
