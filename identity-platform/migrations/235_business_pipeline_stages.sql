-- Madar Business, Madar's own CRM: the company names its own sales pipeline stages.
--
-- Until now the open deals moved through three fixed steps. A company on Madar's CRM now keeps
-- its own list (add, rename, reorder, delete). A deal says which stage it is in by the stage's
-- name (biz_deals.stage_label, the column an outside CRM's own stage names already use), so
-- the board draws both the same way. The three fixed steps stay on the deal as the coarse place
-- reports count by, set from where the stage sits in the list.

create table if not exists biz_pipeline_stages (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(60) not null,
  position integer not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_pipeline_stages_org
  on biz_pipeline_stages (organization_id, position);
