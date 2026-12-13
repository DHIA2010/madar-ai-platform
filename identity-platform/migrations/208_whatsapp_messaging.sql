-- The WhatsApp messaging app (مراسلة واتساب, application "whatsapp"): its basic package opens the
-- automatic invoice sending from the merchant's own number and the custom daily and ads reports,
-- its advanced package adds WhatsApp campaigns (entitlement whatsappCampaigns). It replaces the
-- daily report's paid add-on, which stops being sold here -- an add-on still running keeps
-- working as the basic package until its period ends (whatsapp/messaging-plan.ts).
--
-- Migrations re-run on every deploy, so the one-time steps below run only while the launch row
-- (inserted last) is missing.

create table if not exists platform_launches (
  key varchar(64) primary key,
  launched_at timestamptz not null default now()
);

-- Merchants already sending from their own number or running campaigns before the app existed
-- keep both free for 30 days, with a notice, then need the app.
create table if not exists whatsapp_messaging_grace (
  organization_id uuid primary key references organizations(id) on delete cascade,
  until timestamptz not null,
  created_at timestamptz not null default now()
);

insert into whatsapp_messaging_grace (organization_id, until)
select distinct organization_id, now() + interval '30 days'
  from (
    select organization_id from whatsapp_merchant_connections
     where send_mode = 'business' and status = 'connected'
    union
    select organization_id from whatsapp_offers
    union
    select organization_id from whatsapp_campaigns
  ) used
 where not exists (select 1 from platform_launches where key = 'whatsapp_messaging')
on conflict (organization_id) do nothing;

-- Madar Complete includes every app, so it includes the campaigns too.
update platform_packages
   set entitlements = coalesce(entitlements, '{}'::jsonb) || '{"whatsappCampaigns": true}'::jsonb
 where application = 'madarComplete'
   and not exists (select 1 from platform_launches where key = 'whatsapp_messaging');

-- The add-on is no longer sold: the app's basic package takes its place.
update platform_addons
   set is_active = false, updated_at = now()
 where code = 'whatsapp_daily_report'
   and not exists (select 1 from platform_launches where key = 'whatsapp_messaging');

insert into platform_launches (key) values ('whatsapp_messaging')
on conflict (key) do nothing;
