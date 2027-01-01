-- «مساعد مدار» in Madar Booking: the chat between a member of the staff and the assistant.
-- One running conversation per person per business. An assistant message may carry an action
-- it prepared (book a customer, add a service, change a booking's state): nothing changes until
-- the person confirms it, and the row keeps what became of it.
create table if not exists booking_assistant_messages (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  -- user | assistant
  role varchar(12) not null,
  content text not null default '',
  -- The prepared action: { kind, input, view }. Null on an ordinary message.
  action jsonb,
  -- pending | done | declined | failed
  action_status varchar(12),
  -- What came of it: the booking or service made, or why it could not be done.
  action_result jsonb,
  -- The message's place in the person's conversation (two messages can share an instant).
  seq bigint not null default 0,
  -- Put away when the person starts the conversation over. Kept, so the month's count stands.
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_booking_assistant_messages_person
  on booking_assistant_messages(organization_id, user_id, seq);
