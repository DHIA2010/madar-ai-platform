-- Madar Business -> تحليل العملاء المحتملين: what the AI read in each of a company's potential
-- customers (its stage, the comments, calls, meetings and tasks on its page, and its deals) --
-- a priority, a category, one line on what happened, and a next step. A lead nobody has spoken
-- to yet is sorted by plain rules on every look and is not kept here.
create table if not exists biz_lead_insights (
  organization_id uuid not null,
  lead_id uuid not null,
  -- 1 (act now) to 4 (low).
  priority smallint not null,
  category varchar(40) not null,
  summary text not null,
  next_step text,
  -- What the lead looked like when it was read (stage, last line written, tasks, deals, and how
  -- long since anyone was in touch): a lead that no longer matches has changed since, and is
  -- read again on the next run.
  signature text not null,
  analyzed_at timestamptz not null default now(),
  primary key (organization_id, lead_id)
);

-- A company's one analysis run, and what it last wrote about each priority.
create table if not exists biz_insight_state (
  organization_id uuid primary key,
  status varchar(10) not null default 'idle',
  started_at timestamptz,
  finished_at timestamptz,
  done integer not null default 0,
  total integer not null default 0,
  error text,
  -- { "1": "...", "2": "...", "3": "...", "4": "...", "headline": "..." }
  overview jsonb
);
