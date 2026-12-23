-- The Booking app: a review asked for by itself, and a reminder that is tried again.
--
-- After a finished visit the customer can be sent a WhatsApp message with the link to review it
-- (booking_settings.whatsapp_review, off until the business switches it on). A booking keeps when
-- it was finished and when that message went, so it goes once. A reminder that could not be sent
-- (the gateway refused it for a moment) is tried again a few times instead of being lost.

alter table booking_settings add column if not exists whatsapp_review boolean not null default false;
alter table bookings add column if not exists completed_at timestamptz;
alter table bookings add column if not exists review_request_sent_at timestamptz;
alter table bookings add column if not exists reminder_tries integer not null default 0;
