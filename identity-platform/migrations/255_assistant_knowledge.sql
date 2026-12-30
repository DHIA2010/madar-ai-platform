-- What the chat assistant learns from (30 December 2026). Until now it knew one box of text the
-- company typed. A company now gives it sources: its website (read page by page), files (PDF,
-- Excel, CSV, text), notes, and questions with their answers. Each source is kept as passages.
-- the assistant is handed the passages that bear on the customer's question
-- (business/knowledge.ts).

create table if not exists biz_knowledge_sources (
  id uuid primary key,
  organization_id uuid not null,
  -- website | file | text | qa
  kind varchar(16) not null,
  -- A page's or file's name, a note's title, or the question of a question-and-answer.
  title text not null,
  -- A website's address.
  url text,
  file_name text,
  -- reading (being read in the background) | ready | failed
  status varchar(16) not null default 'ready',
  -- Why it failed, or a line about what was read ("12 pages").
  detail text,
  chars integer not null default 0,
  pages integer not null default 0,
  -- Switched off, the assistant leaves it out without it being removed.
  enabled boolean not null default true,
  -- learned: written from a conversation (a person's answer, or a question the assistant could
  -- not answer). null: added on the knowledge page.
  origin varchar(16),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists biz_knowledge_sources_org_idx
  on biz_knowledge_sources (organization_id, created_at desc);

create table if not exists biz_knowledge_chunks (
  id uuid primary key,
  source_id uuid not null,
  organization_id uuid not null,
  position integer not null default 0,
  -- The page or heading the passage sits under.
  heading text not null default '',
  body text not null
);
create index if not exists biz_knowledge_chunks_org_idx
  on biz_knowledge_chunks (organization_id, source_id, position);

-- Questions the assistant handed to a person because nothing it knows answers them. The company
-- writes the answer once (it becomes a question-and-answer source) or dismisses the question.
create table if not exists biz_knowledge_gaps (
  id uuid primary key,
  organization_id uuid not null,
  conversation_id uuid,
  question text not null,
  -- The question without spaces, marks or letter variants, so the same one is kept once.
  question_key text not null,
  -- How many times customers asked it.
  asked integer not null default 1,
  -- open | answered | dismissed
  status varchar(16) not null default 'open',
  source_id uuid,
  created_at timestamptz not null default now(),
  last_asked_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists biz_knowledge_gaps_key_idx
  on biz_knowledge_gaps (organization_id, question_key);

-- How the assistant presents itself and speaks.
alter table biz_agent_settings add column if not exists assistant_name text not null default '';
-- friendly | formal
alter table biz_agent_settings add column if not exists tone varchar(16) not null default 'friendly';
-- It helps the customer buy: the fitting product with its price and link, instead of handing a
-- buying customer to a person.
alter table biz_agent_settings add column if not exists sells boolean not null default true;
