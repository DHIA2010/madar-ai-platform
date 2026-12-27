-- The WhatsApp messaging app (Madar One) gets a third package, decided 27 December 2026: the AI
-- package, 5,999 SAR a year (no monthly price; first 12,000, lowered by the user the same day). It has everything in the advanced package, and
-- the chat inbox where the AI answers the store's customers from their Salla and Zid orders,
-- the products and their stock, and their bookings, with conversation flows (entitlement
-- whatsappAi). Its AI answers 500 conversations a month (aiConversations), to keep the AI's
-- cost under the price; a store buys 1,000 more for the month when it needs them.
--
-- The app's two packages are written on its first read after a deploy (pricing/service.ts's
-- seeding), not here: this package is added beside them, after them in order. Migrations re-run
-- on every deploy: it is added only while the launch row (inserted last) is missing.

insert into platform_packages (
  id, application, name, description, features, monthly_price_halalas, yearly_price_halalas,
  is_recommended, is_active, sort_order, included_branches, entitlements
)
select
  '4d8b6f32-9e3c-4a74-bc5d-7fa02b3c4d01',
  'whatsapp',
  'الذكاء الاصطناعي',
  'مساعد ذكي ومكتب دعم: يرد على عملائك في واتساب وماسنجر وإنستغرام، ويفتح التذاكر ويتابعها',
  '["كل مزايا المتقدمة", "صندوق محادثات واتساب وماسنجر وإنستغرام لفريقك", "مساعد ذكي يرد على العملاء على مدار الساعة", "يجيب عن حالة الطلب من سلة وزد ومنتجاتك وأسعارها والمتوفر منها", "يعرض المواعيد المتاحة ورابط الحجز لعملاء الحجوزات", "التذاكر ودعم العملاء وأتمتة التذاكر", "مصادر البيانات: المساعد يسأل نظامك عن الطلب أو الحجز", "مسارات المحادثة بالأزرار والقوائم", "يحوّل المحادثة لموظف عند الحاجة", "500 محادثة آلية شهريًا، ومحادثات إضافية عند الحاجة"]'::jsonb,
  null,
  599900,
  false,
  true,
  2,
  1,
  '{"whatsappCampaigns": true, "whatsappAi": true, "aiConversations": 500}'::jsonb
where not exists (select 1 from platform_launches where key = 'whatsapp_ai_package');

insert into platform_launches (key) values ('whatsapp_ai_package')
on conflict (key) do nothing;
