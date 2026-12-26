-- Madar Business: which of the two products of Madar a lead came for.
--
-- Only the account Madar itself sells from has these: its leads arrive from the forms and the
-- sign-ups of both products. Until now the product was only the first words of the note. The
-- leads already there take it from those words (each time this runs, only where it is still
-- empty, so a product set since is never written over).

alter table biz_leads add column if not exists product varchar(10);
create index if not exists idx_biz_leads_product on biz_leads (organization_id, product);

update biz_leads set product = 'business'
 where product is null and notes like 'مدار للأعمال:%';
update biz_leads set product = 'one'
 where product is null and notes like 'مدار ون:%';
