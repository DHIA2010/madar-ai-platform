-- Madar Business is sold as ONE plan, monthly only: 9,000 SAR a month (decided 20 December
-- 2026). It is a package of the Ad Campaigns application (the application Madar Business runs
-- on), marked with the entitlement "businessEdition": only Madar Business is shown it and may
-- buy it, and Madar One never sees it (pricing/service.ts). Its price and wording are edited in
-- Madar Admin like any package afterwards.
--
-- Migrations re-run on every deploy, so the package is added only while the launch row is
-- missing.

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '6f0b7c1e-2a4d-4f3b-9c58-b1d0a5e2c7f4',
  'advertising',
  'مدار للأعمال',
  'ربط منصاتك الإعلانية بعملائك المحتملين وصفقاتك وفواتيرك في اشتراك واحد',
  '["كل المنصات الإعلانية: ميتا، جوجل، سناب شات، تيك توك", "أداء كل منصة وحملة وإعلان حتى الصفقة والإيراد", "العملاء المحتملون والصفقات وفريق المبيعات", "عروض الأسعار وفواتير المبيعات والمحاسبة", "أدوار وصلاحيات لفريقك"]'::jsonb,
  900000,
  null,
  true,
  true,
  90,
  1,
  '{"businessEdition": true, "customRoles": true, "invoicing": true}'::jsonb
where not exists (select 1 from platform_launches where key = 'madar_business_plan');

insert into platform_launches (key) values ('madar_business_plan')
on conflict (key) do nothing;
