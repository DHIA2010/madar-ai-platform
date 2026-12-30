-- When a customer waiting for a person was last told so by the AI: what it cannot answer gets
-- one short line again only after a while, never silence without end and never a line per message.
alter table biz_conversations add column if not exists waiting_told_at timestamptz;
