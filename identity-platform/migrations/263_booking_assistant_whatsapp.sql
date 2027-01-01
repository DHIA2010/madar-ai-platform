-- «مساعد مدار» on WhatsApp: a member of the staff links their own WhatsApp number (proved with
-- a code sent to it), then writes to Madar's number and the assistant answers there, with that
-- person's permissions. One number per person per business; a number belongs to one person.
create table if not exists booking_assistant_phones (
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  -- In WhatsApp's form: digits only, with the country code.
  phone varchar(20) not null,
  -- The code still to be typed, hashed, until when, and the wrong tries so far.
  code_hash varchar(64),
  code_expires_at timestamptz,
  code_attempts integer not null default 0,
  code_sent_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index if not exists idx_booking_assistant_phones_phone on booking_assistant_phones(phone);

-- Meta may deliver one message twice: each is answered once.
create table if not exists booking_assistant_whatsapp_seen (
  message_id varchar(200) primary key,
  seen_at timestamptz not null default now()
);
