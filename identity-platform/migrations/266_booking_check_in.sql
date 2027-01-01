-- بوابة التحضير: when the customer of a booking arrived (the staff register it at the door).
-- A visit can be "arrived" while still confirmed, before it is finished and invoiced.
alter table bookings add column if not exists checked_in_at timestamptz;
