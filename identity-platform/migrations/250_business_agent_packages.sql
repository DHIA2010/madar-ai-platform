-- Madar Business is sold around its AI agent (decided 27 December 2026), in place of the
-- per-user packages:
--
--   three AI agent packages, a year:  7,900 / 12,000 / 17,000 (a month: 790 / 1,200 / 1,700)
--     each is the whole agent (inbox, AI replies, conversation flows). They differ in size --
--     users and AI conversations a month -- and in what comes with them: tickets, automation
--     and data sources from the second, roles and custom reports in the third.
--   modules, bought on top of any package: Sales, Ads and marketing, Accounting, 2,000 a year
--     each (platform_addons: business_sales, business_ads, business_accounting).
--   a customer without the AI agent takes the small base package (2,900 a year) with at least
--     one module: the first module comes to 4,900, each further one 2,000.
--   Madar Business Complete: everything, 21,000 a year.
--   each user beyond the package's own: 600 a year. A pack of 1,000 more AI conversations for
--     the month it is bought in: 1,500 (business_ai_pack).
--
-- Prices, wording and what each package holds are edited in Madar Admin afterwards. Migrations
-- re-run on every deploy: the one-time steps run only while the launch row (inserted last) is
-- missing.

alter table billing_moyasar_payments add column if not exists addons jsonb;

-- What each AI reply cost, by its tokens, and which conversation it was in: the month's
-- conversations are counted from here.
create table if not exists biz_ai_usage (
  id uuid primary key,
  organization_id uuid not null,
  conversation_id uuid not null,
  -- reply | flow
  kind varchar(8) not null default 'reply',
  model varchar(60),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_ai_usage_org_time on biz_ai_usage (organization_id, created_at);

-- More AI conversations bought for one month (YYYY-MM, on Riyadh's clock).
create table if not exists biz_ai_packs (
  id uuid primary key,
  organization_id uuid not null,
  month varchar(7) not null,
  conversations integer not null,
  -- payment | grant
  source varchar(10) not null default 'payment',
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_ai_packs_org_month on biz_ai_packs (organization_id, month);

-- The per-user packages are no longer sold. Whoever is on one keeps it.
update platform_packages
   set is_active = false, is_recommended = false, updated_at = now()
 where id in ('2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a01', '2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a02',
              '2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a03')
   and not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '3c7a5e21-8d2b-4f63-ab4c-6e9f1a2b3c01',
  'advertising',
  'المساعد الذكي - الأساسية',
  'مساعد ذكي يرد على عملائكم في المحادثات على مدار الساعة',
  '["صندوق محادثات واحد لواتساب وإنستغرام وماسنجر (قناتان من اختياركم)", "رد المساعد الذكي على العملاء على مدار الساعة", "مسارات المحادثة بالأزرار والقوائم", "المساعد يعرف العميل من سجلاته ويحوّل لموظف عند الحاجة", "3 مستخدمين و500 محادثة آلية شهريًا"]'::jsonb,
  79000,
  790000,
  false,
  true,
  101,
  1,
  '{"businessEdition": true, "businessAgent": true, "businessAi": true, "sellsModules": true, "includedUsers": 3, "aiConversations": 500, "maxChannels": 2, "extraUserMonthlyHalalas": 6000, "extraUserYearlyHalalas": 60000}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '3c7a5e21-8d2b-4f63-ab4c-6e9f1a2b3c02',
  'advertising',
  'المساعد الذكي - الاحترافية',
  'المساعد الذكي مع إدارة دعم العملاء والتذاكر والأتمتة',
  '["كل ما في الأساسية، وكل القنوات", "التذاكر وإدارة دعم العملاء", "أتمتة التذاكر والمحادثات: إسناد وتصعيد وتنبيهات", "مصادر البيانات: المساعد يجيب من نظامكم مباشرة", "7 مستخدمين و1,500 محادثة آلية شهريًا"]'::jsonb,
  120000,
  1200000,
  true,
  true,
  102,
  1,
  '{"businessEdition": true, "businessAgent": true, "businessAi": true, "businessSupport": true, "sellsModules": true, "includedUsers": 7, "aiConversations": 1500, "extraUserMonthlyHalalas": 6000, "extraUserYearlyHalalas": 60000}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '3c7a5e21-8d2b-4f63-ab4c-6e9f1a2b3c03',
  'advertising',
  'المساعد الذكي - المؤسسات',
  'للفرق الكبيرة: حجم أكبر وصلاحيات وتقارير ودعم مخصص',
  '["كل ما في الاحترافية", "أدوار وصلاحيات مخصصة", "تقارير مخصصة", "دعم مخصص ومساعدة في الإعداد", "15 مستخدمًا و4,000 محادثة آلية شهريًا"]'::jsonb,
  170000,
  1700000,
  false,
  true,
  103,
  1,
  '{"businessEdition": true, "businessAgent": true, "businessAi": true, "businessSupport": true, "customRoles": true, "customReports": true, "sellsModules": true, "includedUsers": 15, "aiConversations": 4000, "extraUserMonthlyHalalas": 6000, "extraUserYearlyHalalas": 60000}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '3c7a5e21-8d2b-4f63-ab4c-6e9f1a2b3c04',
  'advertising',
  'المنصة بدون المساعد الذكي',
  'اختاروا وحدة أو أكثر: المبيعات، الإعلانات والتسويق، المحاسبة',
  '["الوحدة الأولى ضمن 4,900 ر.س سنويًا، وكل وحدة إضافية 2,000", "3 مستخدمين", "يمكن إضافة المساعد الذكي لاحقًا"]'::jsonb,
  29000,
  290000,
  false,
  true,
  104,
  1,
  '{"businessEdition": true, "modulesOnly": true, "sellsModules": true, "includedUsers": 3, "extraUserMonthlyHalalas": 6000, "extraUserYearlyHalalas": 60000}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '3c7a5e21-8d2b-4f63-ab4c-6e9f1a2b3c05',
  'advertising',
  'مدار للأعمال الكاملة',
  'كل شيء في اشتراك واحد: المساعد الذكي والمبيعات والإعلانات والمحاسبة',
  '["المساعد الذكي بباقة المؤسسات", "المبيعات: العملاء المحتملون ومسار المبيعات والصفقات", "الإعلانات والتسويق: أداء الحملات وحملات واتساب والتقارير", "المحاسبة: الفواتير والاشتراكات والمدفوعات والقيود", "15 مستخدمًا و4,000 محادثة آلية شهريًا"]'::jsonb,
  210000,
  2100000,
  false,
  true,
  105,
  1,
  '{"businessEdition": true, "businessAgent": true, "businessAi": true, "businessSupport": true, "businessSales": true, "businessAds": true, "businessAccounting": true, "invoicing": true, "customRoles": true, "customReports": true, "includedUsers": 15, "aiConversations": 4000, "extraUserMonthlyHalalas": 6000, "extraUserYearlyHalalas": 60000}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_agent_packages');

insert into platform_addons (code, monthly_price_halalas, yearly_price_halalas)
values ('business_sales', 20000, 200000),
       ('business_ads', 20000, 200000),
       ('business_accounting', 20000, 200000),
       ('business_ai_pack', 150000, 150000)
on conflict (code) do nothing;

insert into platform_launches (key) values ('madar_business_agent_packages')
on conflict (key) do nothing;
