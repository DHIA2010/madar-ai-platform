-- A business's own wording for one of Madar's customer messages (whatsapp/custom-texts.ts),
-- sent from its own WhatsApp number once Meta approves it. Madar's text stays the default: it
-- is used until the business's text is approved, and again whenever the business removes it.
create table if not exists whatsapp_custom_texts (
  organization_id uuid not null references organizations(id) on delete cascade,
  -- The Madar template it replaces (madar_pos_invoice, madar_repair_ready ...).
  base_name varchar(64) not null,
  -- What the business wrote, with its fields as {اسم العميل}.
  body text not null,
  -- The template made from it on the business's own WhatsApp account, and which of the base
  -- message's values fills each {{n}}, in order.
  template_name varchar(120) not null,
  param_order jsonb not null default '[]'::jsonb,
  -- Meta's answer: PENDING | APPROVED | REJECTED | PAUSED | DISABLED | FAILED
  status varchar(16) not null default 'PENDING',
  rejected_reason text,
  checked_at timestamptz,
  version integer not null default 1,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, base_name)
);
