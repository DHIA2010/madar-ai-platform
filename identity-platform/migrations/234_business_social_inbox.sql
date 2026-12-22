-- Madar Business inbox: Facebook Messenger and Instagram messages, beside WhatsApp.
--
-- A company connects one Facebook Page (and the Instagram account linked to it) by signing in
-- to Facebook. Messages people send to the Page or the Instagram account then land in the same
-- inbox, and the answers go out with the Page's own access.

create table if not exists biz_social_channels (
  organization_id uuid primary key,
  page_id varchar(64) not null,
  page_name varchar(200),
  page_token_encrypted text not null,
  -- The Instagram professional account linked to the Page, when there is one.
  instagram_id varchar(64),
  instagram_username varchar(120),
  connected_by uuid,
  connected_at timestamptz not null default now(),
  -- What Meta refused while connecting (subscribing the Page to messages), to show.
  last_error text
);
-- A Page's messages go to one company.
create unique index if not exists uq_biz_social_channels_page on biz_social_channels (page_id);
create index if not exists idx_biz_social_channels_instagram
  on biz_social_channels (instagram_id);

-- A sign-in in progress. When the person manages several Pages, they are kept here (sealed)
-- until one is chosen.
create table if not exists biz_social_signins (
  state varchar(80) primary key,
  organization_id uuid not null,
  user_id uuid not null,
  pages_encrypted text,
  expires_at timestamptz not null
);
create index if not exists idx_biz_social_signins_org on biz_social_signins (organization_id);

-- A picture or file that came with its own address (Messenger, Instagram) rather than an id in
-- WhatsApp's store.
alter table biz_messages add column if not exists media_url text;
