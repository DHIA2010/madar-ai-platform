-- Reels for Madar's Instagram: the agent also writes short upright videos each week. A reel is a
-- post row with format 'reel': its design (the cinematic scene, a hook and two benefit lines) is
-- drawn in Madar Admin and stitched into a 10-second MP4 by the server (instagram/reel-video.ts).
-- image_url holds the reel's cover.
alter table instagram_posts add column if not exists format varchar(8) not null default 'post';
alter table instagram_posts add column if not exists video_url text;
-- rendering | ready | failed (null before the first render).
alter table instagram_posts add column if not exists video_status varchar(12);
alter table instagram_posts add column if not exists video_error text;

alter table instagram_settings add column if not exists reels_per_week smallint not null default 2;
