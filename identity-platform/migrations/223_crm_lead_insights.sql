-- Madar Admin -> تحليل العملاء المحتملين: what the AI read in each form lead (its stage and the
-- comments, calls and messages logged on it) -- a priority, a category, one line on what
-- happened, and a next step. Leads nobody has spoken to yet are sorted by plain rules on every
-- look and are not kept here.
create table if not exists crm_lead_insights (
  lead_id uuid primary key references crm_leads(id) on delete cascade,
  -- 1 (act now) to 4 (low).
  priority smallint not null,
  category varchar(40) not null,
  summary text not null,
  next_step text,
  -- What the lead looked like when it was read (stage, last activity, how many): a lead that
  -- no longer matches has changed since, and is read again on the next run.
  signature text not null,
  analyzed_at timestamptz not null default now()
);

-- The one analysis run and what it last wrote about each priority.
create table if not exists crm_insight_state (
  id smallint primary key,
  status varchar(10) not null default 'idle',
  started_at timestamptz,
  finished_at timestamptz,
  done integer not null default 0,
  total integer not null default 0,
  error text,
  -- { "1": "...", "2": "...", "3": "...", "4": "...", "headline": "..." }
  overview jsonb
);
