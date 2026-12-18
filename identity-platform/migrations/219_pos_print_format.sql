-- The paper the cashier prints a sale's invoice on (Settings -> الكاشير -> الطباعة): a thermal
-- receipt (80/58mm roll) or a full A4 page. Default thermal -- what every store printed so far.
-- The invoices page offers both whatever this says; it only decides the cashier's own print.
alter table pos_settings add column if not exists print_format text not null default 'thermal';
alter table pos_settings drop constraint if exists pos_settings_print_format_check;
alter table pos_settings add constraint pos_settings_print_format_check
  check (print_format in ('thermal', 'a4'));
