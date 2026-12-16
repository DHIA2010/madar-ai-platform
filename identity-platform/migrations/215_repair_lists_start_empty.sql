-- Device repair (صيانة الأجهزة): a business switching the add-on on now starts with EMPTY lists
-- of device types, faults, accessories and brands and builds its own (repair/service.ts reads
-- NULL as an empty list). The businesses already using it keep the lists they had -- the
-- built-in ones, unless they changed them -- written in here so nothing disappears for them.

insert into repair_settings (organization_id)
select organization_id from organization_plugins where plugin = 'repair' and enabled = true
on conflict (organization_id) do nothing;

insert into repair_settings (organization_id)
select distinct organization_id from repair_tickets
on conflict (organization_id) do nothing;

update repair_settings
   set device_types = '["phone","tablet","laptop","computer","watch","console","other"]'::jsonb
 where device_types is null;

update repair_settings
   set fault_types = '["screen","battery","charging","software","water","camera","audio","buttons","motherboard","other"]'::jsonb
 where fault_types is null;

update repair_settings
   set accessories = '["charger","cable","case","sim","memory_card","stylus","box"]'::jsonb
 where accessories is null;

update repair_settings
   set brands = '["Apple","Samsung","Huawei","Xiaomi","Oppo","Honor","Lenovo","HP","Dell","Asus","Sony"]'::jsonb
 where brands is null;
