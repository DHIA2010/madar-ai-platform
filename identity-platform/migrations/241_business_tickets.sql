-- Madar Business -> التذاكر: customer support on top of the conversations inbox.
--
-- A ticket is one thing a customer needs help with. It comes in by one of three doors, and
-- says which: a chat on the company's own channels (the AI read the conversation as support),
-- the company's website, or the company's own platform (both through the website code), or a
-- person on the team wrote it down.

create table if not exists biz_tickets (
  id uuid primary key,
  organization_id uuid not null,
  -- The number the team and the customer call it by; counts up inside each company.
  number integer not null,
  -- chat | website | platform | manual
  source varchar(12) not null,
  -- whatsapp | messenger | instagram, when it came from a chat.
  channel varchar(16),
  conversation_id uuid,
  -- The potential customer already known by that mobile or email, when there is one.
  lead_id uuid,
  contact_name varchar(160),
  contact_phone varchar(32),
  contact_email varchar(254),
  subject varchar(200) not null,
  -- What the customer needs, in a line or two.
  summary text not null default '',
  -- complaint | technical | billing | order | account | request | question | other
  category varchar(16) not null default 'other',
  -- urgent | high | normal | low
  priority varchar(8) not null default 'normal',
  -- new | open | waiting (for the customer) | resolved | closed
  status varchar(10) not null default 'new',
  owner_name varchar(120),
  -- ai | rule | customer | agent
  opened_by varchar(10) not null default 'agent',
  -- The page it was sent from, the customer's own number in the company's platform, an order.
  meta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- When the first answer is due, by the priority.
  due_at timestamptz,
  first_response_at timestamptz,
  last_customer_at timestamptz,
  resolved_at timestamptz
);
create unique index if not exists uq_biz_tickets_number on biz_tickets (organization_id, number);
create index if not exists idx_biz_tickets_org_created on biz_tickets (organization_id, created_at);
create index if not exists idx_biz_tickets_conversation on biz_tickets (conversation_id);

-- What happened on a ticket, oldest first: the customer's words (a website or platform ticket),
-- the team's answers and notes among themselves, and every change of hands or state.
create table if not exists biz_ticket_events (
  id uuid primary key,
  organization_id uuid not null,
  ticket_id uuid not null,
  -- created | customer | reply | note | status | assign | priority
  kind varchar(10) not null,
  body text not null default '',
  author_name varchar(120),
  -- How an answer went out: email | manual
  via varchar(10),
  created_at timestamptz not null default now()
);
create index if not exists idx_biz_ticket_events_ticket on biz_ticket_events (ticket_id, created_at);

create table if not exists biz_ticket_settings (
  organization_id uuid primary key,
  -- A chat read as support opens a ticket by itself.
  chat_auto boolean not null default false,
  -- The customer is told the ticket's number in the same chat.
  acknowledge boolean not null default true,
  -- Who a new ticket goes to (nobody when empty).
  default_owner varchar(120),
  updated_at timestamptz not null default now()
);

-- What the conversation is about, as last read: sales | support | other.
alter table biz_conversations add column if not exists intent varchar(10);
