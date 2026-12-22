-- Madar Business: the conversations inbox, and the AI that answers in it.
--
-- A conversation is one person writing to the company's own WhatsApp number (other channels
-- later). Every message in and out is kept, the person becomes a potential customer, and when
-- the company turns it on an AI answers from what the company wrote about itself, handing over
-- to a person when it should.

create table if not exists biz_conversations (
  id uuid primary key,
  organization_id uuid not null,
  -- whatsapp (instagram and messenger later)
  channel varchar(16) not null default 'whatsapp',
  -- The person's address on that channel: a WhatsApp number as digits.
  contact_key varchar(64) not null,
  contact_name varchar(160),
  lead_id uuid,
  -- open: the AI may answer. handoff: waiting for a person. closed: done.
  status varchar(12) not null default 'open',
  ai_enabled boolean not null default true,
  unread integer not null default 0,
  last_text text,
  last_message_at timestamptz not null default now(),
  -- The person's last message: the channel lets the company answer freely for 24 hours after it.
  last_inbound_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_biz_conversations_contact
  on biz_conversations (organization_id, channel, contact_key);
create index if not exists idx_biz_conversations_org_last
  on biz_conversations (organization_id, last_message_at);

create table if not exists biz_messages (
  id uuid primary key,
  organization_id uuid not null,
  conversation_id uuid not null,
  -- in: from the person. out: from the company.
  direction varchar(4) not null,
  -- customer | ai | agent
  sender varchar(10) not null,
  sender_name varchar(120),
  body text not null,
  -- The channel's own id of the message, to take each one once and to follow its delivery.
  external_id varchar(200),
  -- sent | delivered | read | failed (out), received (in)
  status varchar(12) not null default 'sent',
  error text,
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_messages_conversation
  on biz_messages (conversation_id, created_at);
create unique index if not exists uq_biz_messages_external
  on biz_messages (organization_id, external_id);

-- How the company wants its AI to answer.
create table if not exists biz_agent_settings (
  organization_id uuid primary key,
  enabled boolean not null default false,
  -- What the AI knows about the company: services, prices, hours, location, common questions.
  business_info text not null default '',
  -- How it should speak and what it must not do, in the company's own words.
  instructions text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now()
);
