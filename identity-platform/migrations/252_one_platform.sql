-- One platform (decided 27 December 2026): Madar Business is part of Madar One. Its CRM is the
-- new CRM app (its packages are written on the first read after this deploy, by
-- pricing/service.ts's seeding); its support desk and AI agent come with the WhatsApp app's AI
-- package. Madar Business's own packages are taken off sale (Madar Admin shows them stopped); an
-- account still on one keeps what it opened (subscriptions/entitlements.ts).
--
-- Migrations re-run on every deploy: this runs once, while its launch row (inserted last) is
-- missing, so a package Madar Admin turns back on later stays on.

update platform_packages
set is_active = false, updated_at = now()
where entitlements->>'businessEdition' = 'true'
  and not exists (select 1 from platform_launches where key = 'one_platform');

-- The WhatsApp app's AI package is the support desk too: its words say so (once, like the rest).
update platform_packages
set description = 'مساعد ذكي ومكتب دعم: يرد على عملائك في واتساب وماسنجر وإنستغرام، ويفتح التذاكر ويتابعها',
    features = '["كل مزايا المتقدمة", "صندوق محادثات واتساب وماسنجر وإنستغرام لفريقك", "مساعد ذكي يرد على العملاء على مدار الساعة", "يجيب عن حالة الطلب من سلة وزد ومنتجاتك وأسعارها والمتوفر منها", "يعرض المواعيد المتاحة ورابط الحجز لعملاء الحجوزات", "التذاكر ودعم العملاء وأتمتة التذاكر", "مصادر البيانات: المساعد يسأل نظامك عن الطلب أو الحجز", "مسارات المحادثة بالأزرار والقوائم", "يحوّل المحادثة لموظف عند الحاجة", "500 محادثة آلية شهريًا، ومحادثات إضافية عند الحاجة"]'::jsonb,
    updated_at = now()
where id = '4d8b6f32-9e3c-4a74-bc5d-7fa02b3c4d01'
  and not exists (select 1 from platform_launches where key = 'one_platform');

insert into platform_launches (key) values ('one_platform')
on conflict (key) do nothing;
