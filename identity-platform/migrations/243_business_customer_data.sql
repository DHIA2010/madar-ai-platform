-- Madar Business: the AI of the chat reads the record of the customer it talks to.
--
-- The platform of the company tells Madar who is signed in and a few facts about them
-- (the identify call of the website code): one row per person here. The company
-- chooses which kinds of its records the AI may read (data_kinds: profile, sales,
-- subscription, invoices, tickets, history, platform -- none to begin with). A customer writing
-- from a number the records do not know can prove theirs with a code sent to it on WhatsApp,
-- and the proven number then stays with the conversation for a while.

create table if not exists biz_platform_profiles (
  id uuid primary key,
  organization_id uuid not null,
  -- The person, once: c: and the number the platform has for them, else p: and the mobile,
  -- else e: and the email.
  ident varchar(260) not null,
  customer_ref varchar(120),
  phone_key varchar(20),
  email_key varchar(254),
  name varchar(160),
  -- The facts the platform chose to send, by the names it gave them.
  fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_biz_platform_profiles_ident
  on biz_platform_profiles (organization_id, ident);
create index if not exists idx_biz_platform_profiles_phone
  on biz_platform_profiles (organization_id, phone_key);

alter table biz_agent_settings add column if not exists data_kinds text;
alter table biz_agent_settings
  add column if not exists verify_other_number boolean not null default false;

-- A number the customer proved theirs, and until when it stays with this conversation.
alter table biz_conversations add column if not exists linked_phone varchar(20);
alter table biz_conversations add column if not exists linked_until timestamptz;
-- The AI asked for the registered number at this time.
alter table biz_conversations add column if not exists verify_asked_at timestamptz;
-- The code awaited (kept as its hash), the number it went to, and its tries.
alter table biz_conversations add column if not exists verify_code varchar(64);
alter table biz_conversations add column if not exists verify_phone varchar(20);
alter table biz_conversations add column if not exists verify_expires_at timestamptz;
alter table biz_conversations add column if not exists verify_tries integer not null default 0;
-- How many codes this conversation was sent on that day.
alter table biz_conversations add column if not exists verify_sent integer not null default 0;
alter table biz_conversations add column if not exists verify_sent_day varchar(10);
