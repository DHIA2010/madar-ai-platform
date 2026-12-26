-- Madar Business: conversation flows.
--
-- A flow is a path the company draws for its conversations (say this, ask that with choices,
-- ask for a detail, open a ticket, hand over to a person). A run is one conversation going
-- through one flow: where it waits, and what the customer answered so far.

create table if not exists biz_chat_flows (
  id uuid primary key,
  organization_id uuid not null,
  name varchar(120) not null,
  -- What starts it: { "type": "new_chat" | "keyword" | "manual", ... }
  trigger jsonb not null,
  -- What it does, in order.
  steps jsonb not null default '[]'::jsonb,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_biz_chat_flows_org on biz_chat_flows (organization_id);

create table if not exists biz_chat_flow_runs (
  id uuid primary key,
  organization_id uuid not null,
  flow_id uuid not null,
  conversation_id uuid not null,
  -- The step it waits at for the customer.
  step_id varchar(40),
  -- active | done | stopped
  status varchar(10) not null default 'active',
  -- Why it stopped, in a word: person | offpath | replaced | off | loop
  stop_reason varchar(12),
  -- What the customer answered so far: [{ "label", "value", "choice" }]
  answers jsonb not null default '[]'::jsonb,
  -- How many messages in a row were not an answer to the waiting question.
  misses integer not null default 0,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_chat_flow_runs_conversation
  on biz_chat_flow_runs (organization_id, conversation_id, status);
create index if not exists idx_biz_chat_flow_runs_flow
  on biz_chat_flow_runs (organization_id, flow_id);
