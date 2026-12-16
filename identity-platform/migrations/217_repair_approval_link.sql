-- Device repair (صيانة الأجهزة): the customer's own link to the repair price
-- (app.madar.my/rp/<public_token>), where they approve or decline it without signing in, like a
-- quotation's link. Made the first time the ticket is read; approval_via 'link' marks an answer
-- given there.
alter table repair_tickets add column if not exists public_token varchar(64);
create unique index if not exists idx_repair_tickets_public_token on repair_tickets(public_token);
