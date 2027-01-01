-- What the blog agent writes about. 'all' = every Madar app; otherwise one blog section
-- (booking, pos, ...), so the week's articles all aim at that product's Google searches.
-- Starts on booking (asked 2 January 2027): Madar Booking is the product being pushed.
alter table blog_settings add column if not exists focus text not null default 'booking';
