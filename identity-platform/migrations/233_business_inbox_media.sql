-- Madar Business inbox: pictures and files in a conversation, both ways.
--
-- The file itself stays in WhatsApp's own media store (Meta keeps it for 30 days); a message
-- keeps its id there, what kind of thing it is and its name, and Madar fetches it when someone
-- opens it.

alter table biz_messages add column if not exists media_id varchar(200);
-- image | document | video | audio
alter table biz_messages add column if not exists media_kind varchar(12);
alter table biz_messages add column if not exists media_mime varchar(120);
alter table biz_messages add column if not exists media_name varchar(200);
