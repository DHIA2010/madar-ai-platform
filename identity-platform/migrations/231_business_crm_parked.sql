-- Madar Business: one CRM's records show only while that CRM is the connected one.
--
-- When a company switches from one outside CRM to another, what was read from the first is
-- set aside, not deleted: its rows move to a "parked" id that no page reads, and come back as
-- they were if the company connects that CRM again.

create table if not exists biz_crm_parked (
  organization_id uuid not null,
  provider varchar(16) not null,
  -- The id the provider's rows are kept under while it is not the connected CRM.
  parked_id uuid not null,
  parked_at timestamptz not null default now(),
  primary key (organization_id, provider)
);
