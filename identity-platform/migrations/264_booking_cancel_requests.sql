-- A customer asking to cancel after the time for cancelling online has passed: the booking
-- stands until the staff answer. requested = waiting for the staff; rejected = the staff kept
-- the booking. Null: nothing was asked.
alter table bookings add column if not exists cancel_request varchar(12);
alter table bookings add column if not exists cancel_request_note text;
alter table bookings add column if not exists cancel_requested_at timestamptz;
