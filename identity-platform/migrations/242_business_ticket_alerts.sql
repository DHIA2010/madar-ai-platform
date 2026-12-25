-- Madar Business tickets: the team hears of a new ticket by email.
-- alert_emails: the addresses the company wrote ("a@x.sa, b@x.sa"); empty means everyone on its
-- team.
alter table biz_ticket_settings add column if not exists alert_team boolean not null default true;
alter table biz_ticket_settings add column if not exists alert_emails text;
