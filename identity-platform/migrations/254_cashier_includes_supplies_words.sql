-- Migration 253's words for the cashier's packages, for lists that also carry the free WhatsApp
-- daily report line (the live packages): suppliers, purchases and expenses on الأساسي, not
-- repeated on نمو, and business invoices on احترافي. Only a list still exactly as it was is
-- changed, once.

update platform_packages
set features = '["فرع واحد (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في الفرع", "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)", "العمل بدون إنترنت", "إدارة الورديات وحركات النقد وتقاريرها", "إدارة المخزون والعملاء", "الموردون والمشتريات والمصروفات", "التقارير الجاهزة", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
    updated_at = now()
where application = 'pos' and legacy_plan_tier = 'starter'
  and features = '["فرع واحد (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في الفرع", "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)", "العمل بدون إنترنت", "إدارة الورديات وحركات النقد وتقاريرها", "إدارة المخزون والعملاء", "التقارير الجاهزة", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies_words');

update platform_packages
set features = '["كل مزايا الأساسي", "فرعان (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "الأدوار والصلاحيات المخصصة", "قارئ فواتير المشتريات بالذكاء الاصطناعي", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
    updated_at = now()
where application = 'pos' and legacy_plan_tier = 'growth'
  and features = '["كل مزايا الأساسي", "فرعان (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "الأدوار والصلاحيات المخصصة", "الموردون والمشتريات والمصروفات", "قارئ فواتير المشتريات بالذكاء الاصطناعي", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies_words');

update platform_packages
set features = '["كل مزايا النمو", "3 فروع (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "التقارير المخصصة", "فواتير الأعمال وعروض الأسعار", "دعم بأولوية", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
    updated_at = now()
where application = 'pos' and legacy_plan_tier = 'pro'
  and features = '["كل مزايا النمو", "3 فروع (فروع إضافية بـ 99 ر.س/شهر)", "أجهزة كاشير غير محدودة في كل فرع", "التقارير المخصصة", "دعم بأولوية", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)", "تطبيق الفواتير وعروض الأسعار"]'::jsonb
  and not exists (select 1 from platform_launches where key = 'cashier_includes_supplies_words');

insert into platform_launches (key) values ('cashier_includes_supplies_words')
on conflict (key) do nothing;
