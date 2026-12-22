-- Madar Business, Madar's own CRM: the company names its own potential-customer stages too.
--
-- Like the sales pipeline's stages (235): a company on Madar's CRM keeps its own list of the
-- stages a potential customer goes through before sales (add, rename, reorder, delete). A lead
-- says which stage it is in by the stage's name (biz_leads.status_label, the column an outside
-- CRM's own status names already use). The lead's status (new, contacted, mql) stays beside it
-- as the coarse place reports and audiences count by, set from where the stage sits in the list.

create table if not exists biz_lead_stages (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(60) not null,
  position integer not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_lead_stages_org on biz_lead_stages (organization_id, position);
