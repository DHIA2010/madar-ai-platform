-- Madar Business is sold per user in three packages, monthly and yearly (decided 23 December
-- 2026), in place of the one 9,000 SAR plan:
--
--   الأساسية    99 a user a month,  948 a year, from 1 user:  the CRM alone
--   الاحترافية  249 a user a month, 2,388 a year, from 3 users: + ads, WhatsApp, inbox, automation,
--               custom reports, goals, outside CRMs (entitlement businessPro)
--   المؤسسات    449 a user a month, 4,308 a year, from 5 users: + AI replies (businessAi), roles
--
-- A package sold per user says so in its entitlements (perUser, with minUsers): its prices are
-- for ONE user, and the subscription keeps how many were paid for (seats). Large teams pay less
-- for every user (pricing/seats.ts). Prices and wording are edited in Madar Admin afterwards.
--
-- Migrations re-run on every deploy: the one-time steps run only while the launch row (inserted
-- last) is missing.

alter table organization_subscriptions add column if not exists seats integer;
alter table billing_moyasar_payments add column if not exists seats integer;

-- The one-price plan is no longer sold. Whoever is on it keeps it, with everything it had: it
-- is given the new switches so nothing closes for them. (The whole value is written, not merged
-- with "||": the tests' database cannot merge json on a row that exists.)
update platform_packages
   set is_active = false,
       is_recommended = false,
       entitlements = '{"businessEdition": true, "customRoles": true, "invoicing": true, "customReports": true, "businessPro": true, "businessAi": true}'::jsonb,
       updated_at = now()
 where id = '6f0b7c1e-2a4d-4f3b-9c58-b1d0a5e2c7f4'
   and not exists (select 1 from platform_launches where key = 'madar_business_user_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a01',
  'advertising',
  'الأساسية',
  'إدارة عملائك وصفقاتك في مكان واحد',
  '["العملاء المحتملون ومسار المبيعات والصفقات", "صفحة لكل عميل: تعليقات ومكالمات واجتماعات ومهام", "استيراد العملاء من ملف", "التقارير الجاهزة", "عروض الأسعار والفواتير"]'::jsonb,
  9900,
  94800,
  false,
  true,
  91,
  1,
  '{"businessEdition": true, "invoicing": true, "perUser": true, "minUsers": 1}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_user_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a02',
  'advertising',
  'الاحترافية',
  'المبيعات والإعلانات وواتساب في نظام واحد',
  '["كل ما في الأساسية", "أداء الحملات الإعلانية حتى الصفقة والإيراد", "حملات واتساب وصندوق المحادثات", "الأتمتة", "التقارير المخصصة والأهداف", "ربط HubSpot أو Zoho"]'::jsonb,
  24900,
  238800,
  true,
  true,
  92,
  1,
  '{"businessEdition": true, "invoicing": true, "customReports": true, "businessPro": true, "perUser": true, "minUsers": 3}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_user_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a03',
  'advertising',
  'المؤسسات',
  'للفرق الكبيرة: ذكاء اصطناعي وصلاحيات ودعم مخصص',
  '["كل ما في الاحترافية", "رد الذكاء الاصطناعي في المحادثات", "أدوار وصلاحيات مخصصة", "دعم مخصص ومساعدة في الإعداد", "أولوية في المزايا الجديدة"]'::jsonb,
  44900,
  430800,
  false,
  true,
  93,
  1,
  '{"businessEdition": true, "invoicing": true, "customReports": true, "customRoles": true, "businessPro": true, "businessAi": true, "perUser": true, "minUsers": 5}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_user_packages');

insert into platform_launches (key) values ('madar_business_user_packages')
on conflict (key) do nothing;
