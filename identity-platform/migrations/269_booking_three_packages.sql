-- Madar Booking is sold as three packages (decided 2 January 2027; one package before that):
--   الأساسية    249 a month / 2,499 a year: 10 service providers, 1 branch
--   المتقدمة    549 / 5,499: 25 service providers, 3 branches (the recommended one)
--   الاحترافية  1,449 / 14,499: any number of service providers, 5 branches
-- Every package has the whole product; they differ by service providers, branches, Madar
-- Assistant's messages and the AI's WhatsApp conversations a month. The package that was there
-- becomes the first one (its subscribers stay on it, at the lower price). Matches
-- pricing/defaults.ts. The two new rows carry fixed ids (pg-mem, the test harness, has no
-- gen_random_uuid()). Applied once per environment: afterwards Madar Admin's edits stay.
update platform_packages set name = 'الأساسية', monthly_price_halalas = 24900,
  yearly_price_halalas = 249900, included_branches = 1, extra_branch_monthly_halalas = 9900,
  extra_branch_yearly_halalas = 99900, is_recommended = false, is_active = true, sort_order = 0,
  entitlements = '{"shiftCash": true, "customRoles": true, "customReports": true, "bookingProviders": 10, "assistantMessages": 300, "aiConversations": 500}'::jsonb,
  features = '["حتى 10 مقدّمي خدمة", "فرع واحد (فروع إضافية بـ 99 ر.س/شهر أو 999 ر.س/سنة)", "مساعد مدار: 300 رسالة شهريًا", "رد الذكاء الاصطناعي على واتساب: 500 محادثة شهريًا", "صفحة حجز باسم نشاطك يحفظها العميل على جواله كتطبيق", "تقويم يومي وشهري يمنع تعارض المواعيد، مع قائمة الانتظار وطلبات الإلغاء وتغيير الموعد", "الدفع أونلاين عند الحجز: عربون أو كامل المبلغ", "كاشير الحجوزات: فاتورة ضريبية واحدة معتمدة من هيئة الزكاة للخدمات والمنتجات، مع الورديات", "تأكيد وتذكير وطلب تقييم على واتساب، وحملات واتساب لعملائك", "العروض والكوبونات والباقات وبطاقات الهدايا", "الولاء والمحاسبة والمصروفات مشمولة", "بوابة التحضير وتقارير الحجوزات وتذكير الحجوزات غير المكتملة", "الظهور في دليل «احجز مع مدار» وأدوات محركات البحث وبكسلات الإعلانات", "أدوار وصلاحيات مخصصة وتقارير مخصصة", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
  updated_at = now()
where application = 'booking'
  and id = (select id from platform_packages where application = 'booking'
            order by sort_order, created_at limit 1)
  and not exists (select 1 from platform_pricing_revisions where id = '2027-01-booking-three-packages');

insert into platform_packages (id, application, name, description, features,
  monthly_price_halalas, yearly_price_halalas, is_recommended, is_active, sort_order,
  legacy_plan_tier, extra_branch_monthly_halalas, extra_branch_yearly_halalas, included_branches,
  entitlements)
select 'b0031e00-0000-4000-8000-000000000002'::uuid, 'booking', 'المتقدمة', '',
  '["حتى 25 مقدّم خدمة", "3 فروع", "مساعد مدار: 1,000 رسالة شهريًا", "رد الذكاء الاصطناعي على واتساب: 1,500 محادثة شهريًا", "صفحة حجز باسم نشاطك يحفظها العميل على جواله كتطبيق", "تقويم يومي وشهري يمنع تعارض المواعيد، مع قائمة الانتظار وطلبات الإلغاء وتغيير الموعد", "الدفع أونلاين عند الحجز: عربون أو كامل المبلغ", "كاشير الحجوزات: فاتورة ضريبية واحدة معتمدة من هيئة الزكاة للخدمات والمنتجات، مع الورديات", "تأكيد وتذكير وطلب تقييم على واتساب، وحملات واتساب لعملائك", "العروض والكوبونات والباقات وبطاقات الهدايا", "الولاء والمحاسبة والمصروفات مشمولة", "بوابة التحضير وتقارير الحجوزات وتذكير الحجوزات غير المكتملة", "الظهور في دليل «احجز مع مدار» وأدوات محركات البحث وبكسلات الإعلانات", "أدوار وصلاحيات مخصصة وتقارير مخصصة", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
  54900, 549900, true, true, 1, null, 9900, 99900, 3,
  '{"shiftCash": true, "customRoles": true, "customReports": true, "bookingProviders": 25, "assistantMessages": 1000, "aiConversations": 1500}'::jsonb
where exists (select 1 from platform_app_pricing where application = 'booking')
  and not exists (select 1 from platform_pricing_revisions where id = '2027-01-booking-three-packages');

insert into platform_packages (id, application, name, description, features,
  monthly_price_halalas, yearly_price_halalas, is_recommended, is_active, sort_order,
  legacy_plan_tier, extra_branch_monthly_halalas, extra_branch_yearly_halalas, included_branches,
  entitlements)
select 'b0031e00-0000-4000-8000-000000000003'::uuid, 'booking', 'الاحترافية', '',
  '["عدد غير محدود من مقدّمي الخدمة", "5 فروع", "مساعد مدار: 3,000 رسالة شهريًا", "رد الذكاء الاصطناعي على واتساب: 4,000 محادثة شهريًا", "صفحة حجز باسم نشاطك يحفظها العميل على جواله كتطبيق", "تقويم يومي وشهري يمنع تعارض المواعيد، مع قائمة الانتظار وطلبات الإلغاء وتغيير الموعد", "الدفع أونلاين عند الحجز: عربون أو كامل المبلغ", "كاشير الحجوزات: فاتورة ضريبية واحدة معتمدة من هيئة الزكاة للخدمات والمنتجات، مع الورديات", "تأكيد وتذكير وطلب تقييم على واتساب، وحملات واتساب لعملائك", "العروض والكوبونات والباقات وبطاقات الهدايا", "الولاء والمحاسبة والمصروفات مشمولة", "بوابة التحضير وتقارير الحجوزات وتذكير الحجوزات غير المكتملة", "الظهور في دليل «احجز مع مدار» وأدوات محركات البحث وبكسلات الإعلانات", "أدوار وصلاحيات مخصصة وتقارير مخصصة", "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"]'::jsonb,
  144900, 1449900, false, true, 2, null, 9900, 99900, 5,
  '{"shiftCash": true, "customRoles": true, "customReports": true, "assistantMessages": 3000, "aiConversations": 4000}'::jsonb
where exists (select 1 from platform_app_pricing where application = 'booking')
  and not exists (select 1 from platform_pricing_revisions where id = '2027-01-booking-three-packages');

-- More than one package to choose from now.
update platform_app_pricing set pricing_mode = 'packages', updated_at = now()
where application = 'booking' and not exists (select 1 from platform_pricing_revisions where id = '2027-01-booking-three-packages');

insert into platform_pricing_revisions (id) values ('2027-01-booking-three-packages') on conflict (id) do nothing;
