-- Madar Business: WhatsApp campaigns to the potential customers and customers of the sales flow.
-- The campaigns themselves are the ones of migration 202. Here a recipient can be a lead, and a
-- lead who asked for no more offers is remembered.

alter table biz_leads add column if not exists marketing_opt_out_at timestamptz;
alter table whatsapp_campaign_recipients add column if not exists lead_id uuid;
create index if not exists idx_whatsapp_campaign_recipients_lead
  on whatsapp_campaign_recipients (organization_id, lead_id);
