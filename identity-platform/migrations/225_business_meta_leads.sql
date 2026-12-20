-- Madar Business: leads read from Meta's instant forms (business/meta-leads.ts). One row per
-- organization: when the forms were last read, and why the last read could not be done.
create table if not exists biz_meta_leads (
  organization_id uuid primary key,
  synced_at timestamptz,
  -- not_connected | no_permission | meta_refused
  problem varchar(20),
  detail varchar(300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
