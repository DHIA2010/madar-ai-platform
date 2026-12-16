-- Laundry (المغسلة): how the customer messages are sent, as in repair (212): 'auto' (on their
-- own, only ever from the business's own WhatsApp number, never Madar's) or 'whatsapp' (the staff
-- open WhatsApp and send from their own number). NULL until chosen: 'auto' when the business has
-- its own number connected.
alter table laundry_settings add column if not exists message_channel varchar(12);
