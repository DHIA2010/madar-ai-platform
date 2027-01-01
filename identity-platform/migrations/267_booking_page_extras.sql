-- A booking page's search-engine wording and its advertising pixels. The title and description
-- are what Google shows for the page; each pixel id makes the page report its visits and its
-- bookings to that advertising platform, so the business's ads can be measured.
alter table booking_settings add column if not exists seo_title text;
alter table booking_settings add column if not exists seo_description text;
alter table booking_settings add column if not exists pixel_meta varchar(32);
alter table booking_settings add column if not exists pixel_snap varchar(64);
alter table booking_settings add column if not exists pixel_tiktok varchar(40);
alter table booking_settings add column if not exists pixel_ga varchar(24);
alter table booking_settings add column if not exists pixel_gtm varchar(24);
