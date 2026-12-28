-- The cashier brings more of the business with it (decided 28 December 2026): suppliers,
-- purchases and expenses are part of every cashier package, and business invoices of its
-- احترافي package (migration 166). They are no longer apps of their own, so the apps page hides
-- them; an account that already has one keeps it. The Blue Friday offer is taken off sale.
--
-- Migrations re-run on every deploy: this runs once, while its launch row (inserted last) is
-- missing, so what Madar Admin changes afterwards stays.

-- The cashier's الأساسي package opens suppliers, purchases and expenses
-- (subscriptions/entitlements.ts also opens them for every cashier subscription, whatever its
-- package).
update platform_packages
set entitlements = entitlements || '{"procurement": true}'::jsonb, updated_at = now()
where application = 'pos' and legacy_plan_tier = 'starter'
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

-- The packages' words, where they are still Madar's own (one Madar Admin edited is left alone).
update platform_packages
set features = '["فرع واحد (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في الفرع", "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)", "العمل بدون إنترنت", "إدارة الورديات وحركات النقد وتقاريرها", "إدارة المخزون والعملاء", "الموردون والمشتريات والمصروفات", "التقارير الجاهزة"]'::jsonb, updated_at = now()
where application = 'pos' and legacy_plan_tier = 'starter'
  and features = '["فرع واحد (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في الفرع", "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)", "العمل بدون إنترنت", "إدارة الورديات وحركات النقد وتقاريرها", "إدارة المخزون والعملاء", "التقارير الجاهزة"]'::jsonb
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

-- نمو says "everything in الأساسي", which now has them.
update platform_packages
set features = '["كل مزايا الأساسي", "فرعان (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "الأدوار والصلاحيات المخصصة", "قارئ فواتير المشتريات بالذكاء الاصطناعي"]'::jsonb, updated_at = now()
where application = 'pos' and legacy_plan_tier = 'growth'
  and features = '["كل مزايا الأساسي", "فرعان (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "الأدوار والصلاحيات المخصصة", "الموردون والمشتريات والمصروفات", "قارئ فواتير المشتريات بالذكاء الاصطناعي"]'::jsonb
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

-- Business invoices are a part of the cashier now, not an app (migration 166 added the line at
-- the end; a new environment's defaults have it before the support line).
update platform_packages
set features = '["كل مزايا النمو", "3 فروع (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "التقارير المخصصة", "فواتير الأعمال وعروض الأسعار", "دعم بأولوية"]'::jsonb, updated_at = now()
where application = 'pos' and legacy_plan_tier = 'pro'
  and features in (
    '["كل مزايا النمو", "3 فروع (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "التقارير المخصصة", "دعم بأولوية", "تطبيق الفواتير وعروض الأسعار"]'::jsonb,
    '["كل مزايا النمو", "3 فروع (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "التقارير المخصصة", "تطبيق الفواتير وعروض الأسعار", "دعم بأولوية"]'::jsonb
  )
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

-- Hidden from the apps page (Madar Admin → الأسعار can show them again).
update platform_app_pricing
set is_visible = false, updated_at = now()
where application in ('procurement', 'expenses', 'invoicing')
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

-- Blue Friday off sale (Madar Admin → العروض can switch it back on).
update platform_offers
set is_active = false, updated_at = now()
where id = 'b0f00000-0000-4000-8000-000000000001'
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies');

insert into platform_launches (key) values ('cashier_includes_supplies')
on conflict (key) do nothing;
