-- Madar Business: automations.
--
-- A company writes a rule once -- when this happens (a new potential customer, a stage reached,
-- a deal won, a subscription about to renew), do these steps in order (wait, send a WhatsApp
-- offer, send an email, add a task, move the stage...) -- and Madar carries it out for every
-- record the rule meets from the moment it is switched on. Each record goes through a rule once
-- (a subscription: once per renewal).

create table if not exists biz_automations (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(120) not null,
  -- What the rule is for, as the company sorts its list: welcome | followup | reminder |
  -- qualify | renewal | other
  category varchar(12) not null default 'other',
  -- What starts it: { "type": "lead_created" | "lead_stage" | "lead_idle" | "deal_created" |
  -- "deal_stage" | "deal_won" | "deal_lost" | "subscription_ending", ... }
  trigger jsonb not null,
  -- What it does, in order.
  steps jsonb not null default '[]'::jsonb,
  -- A record that moved on by itself (handed to sales, closed) leaves the rule.
  stop_when_moved boolean not null default true,
  -- The person wrote back on WhatsApp: the rest is left to the team.
  stop_on_reply boolean not null default false,
  enabled boolean not null default false,
  -- When it was last switched on: only what happens after that enters it.
  activated_at timestamptz,
  -- How far the records were read for it (the time of the last one taken in).
  read_through timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_biz_automations_org on biz_automations (organization_id);

-- One record going through one rule.
create table if not exists biz_automation_runs (
  id uuid primary key,
  organization_id uuid not null,
  automation_id uuid not null,
  -- lead | deal | subscription
  subject_kind varchar(12) not null,
  subject_id uuid not null,
  -- Empty for a rule a record enters once; a subscription's renewal day otherwise.
  entry_key varchar(20) not null default '',
  lead_id uuid,
  deal_id uuid,
  subject_name varchar(200),
  -- The step it does next.
  step_index integer not null default 0,
  -- active | done | stopped | failed
  status varchar(10) not null default 'active',
  -- Why it stopped, in a word: moved | replied | gone | off
  stop_reason varchar(12),
  next_at timestamptz not null default now(),
  claimed_at timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index if not exists uq_biz_automation_runs_entry
  on biz_automation_runs (automation_id, subject_id, entry_key);
create index if not exists idx_biz_automation_runs_due on biz_automation_runs (status, next_at);
create index if not exists idx_biz_automation_runs_org
  on biz_automation_runs (organization_id, automation_id);

-- What each step did, for the rule's numbers and its history.
create table if not exists biz_automation_log (
  id uuid primary key,
  organization_id uuid not null,
  automation_id uuid not null,
  run_id uuid not null,
  -- whatsapp | email | task | note | lead_stage | deal_stage | to_sales | assign
  step_type varchar(12) not null,
  -- done | skipped | failed
  status varchar(8) not null,
  detail varchar(300),
  -- A WhatsApp offer with a button: the link's own key, the offer it opens, and its taps.
  token varchar(16),
  offer_id uuid,
  clicks integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_automation_log_org
  on biz_automation_log (organization_id, automation_id, created_at);
create index if not exists idx_biz_automation_log_token on biz_automation_log (token);
