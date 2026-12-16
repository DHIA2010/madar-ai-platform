-- Device repair (صيانة الأجهزة): the business's own saved parts and jobs, each with its price
-- (e.g. "تبديل شاشة iPhone 13", 450), to pick on a ticket next to its products in stock.
-- [{"name": ..., "price": ...}]; NULL means none saved yet.
alter table repair_settings add column if not exists saved_parts jsonb;
