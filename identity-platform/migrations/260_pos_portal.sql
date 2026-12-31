-- Madar POS is a product of its own (the POS portal: its own sign-up, sign-in and menu), so the
-- cashier leaves Madar One's apps page. Once: Madar Admin can show it again from the prices
-- page, and an account already on it keeps it and renews it. Its prices stay on Madar's website
-- (portals.ts).
update platform_app_pricing
set is_visible = false, updated_at = now()
where application = 'pos'
  and not exists (select 1 from platform_launches where key = 'pos_portal');

insert into platform_launches (key) values ('pos_portal')
on conflict (key) do nothing;
