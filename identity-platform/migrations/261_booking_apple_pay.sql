-- Apple Pay on a business's booking payments. Apple shows its button only on a website it has
-- verified for that business, so each business pays on an address of its own (its page address
-- in front of the platform's booking-sites domain). The business registers that address in its
-- Moyasar account and Moyasar hands it a verification file, which Madar serves at that address.
alter table booking_settings add column if not exists apple_pay_enabled boolean not null default false;
-- The verification file's contents, as downloaded from Moyasar.
alter table booking_settings add column if not exists apple_pay_file text;
-- The address it was switched on for: a page address changed later needs registering again.
alter table booking_settings add column if not exists apple_pay_host text;
