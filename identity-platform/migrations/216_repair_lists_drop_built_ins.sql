-- Device repair (صيانة الأجهزة): no business keeps Madar's built-in list entries any more (the
-- owner's decision, 17 Dec 2026). Migration 215 had written them into the lists of the businesses
-- already using the add-on; here they come out of every list (jsonb - text[] removes the matching
-- entries and keeps the rest in order), leaving only what each business added itself. Older
-- tickets keep the type or fault they were saved with.

update repair_settings
   set device_types = device_types
       - array['phone', 'tablet', 'laptop', 'computer', 'watch', 'console', 'other']::text[]
 where device_types is not null;

update repair_settings
   set fault_types = fault_types
       - array['screen', 'battery', 'charging', 'software', 'water', 'camera', 'audio', 'buttons',
               'motherboard', 'other']::text[]
 where fault_types is not null;

update repair_settings
   set accessories = accessories
       - array['charger', 'cable', 'case', 'sim', 'memory_card', 'stylus', 'box']::text[]
 where accessories is not null;

update repair_settings
   set brands = brands
       - array['Apple', 'Samsung', 'Huawei', 'Xiaomi', 'Oppo', 'Honor', 'Lenovo', 'HP', 'Dell',
               'Asus', 'Sony']::text[]
 where brands is not null;
