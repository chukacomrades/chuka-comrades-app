alter table public.cit_messages add column if not exists poll jsonb;
alter table public.cit_messages drop constraint if exists cit_messages_kind_check;
alter table public.cit_messages add constraint cit_messages_kind_check check (kind in ('text','sticker','image','video','file','poll'));
