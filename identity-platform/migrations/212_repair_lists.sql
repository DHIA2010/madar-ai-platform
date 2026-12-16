-- Device repair (صيانة الأجهزة): each business keeps its own lists of device types, fault types,
-- accessories and brands (repair settings). NULL means the built-in list. An entry is either a built-in
-- code (phone, screen, charger ...), shown in the person's language, or the business's own name
-- for it ("طابعة", "سوفت وير آيفون" ...), which is why the ticket columns now take longer text.

alter table repair_settings add column if not exists device_types jsonb;
alter table repair_settings add column if not exists fault_types jsonb;
alter table repair_settings add column if not exists accessories jsonb;
alter table repair_settings add column if not exists brands jsonb;
-- How the customer messages are sent: 'auto' (on their own, only ever from the business's own
-- WhatsApp number) or 'whatsapp' (the staff open WhatsApp and send from their own number).
-- NULL until chosen: 'auto' when the business has its own number connected.
alter table repair_settings add column if not exists message_channel varchar(12);

alter table repair_tickets alter column device_type type varchar(60);
alter table repair_tickets alter column fault_type type varchar(60);
