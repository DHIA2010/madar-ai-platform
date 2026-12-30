-- Madar Booking is a product of its own (the Booking portal: its own sign-up, sign-in and menu),
-- so the Booking app leaves Madar One's apps page. Once: Madar Admin can show it again from the
-- prices page, and an account already on it keeps it and renews it.
update platform_app_pricing
set is_visible = false, updated_at = now()
where application = 'booking'
  and not exists (select 1 from platform_launches where key = 'booking_portal');

insert into platform_launches (key) values ('booking_portal')
on conflict (key) do nothing;
