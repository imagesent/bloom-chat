alter table public.conversations
  add column conversation_type text not null default 'direct',
  add column name text;

alter table public.conversations
  alter column user_low drop not null,
  alter column user_high drop not null;

alter table public.conversations
  drop constraint if exists conversations_ordered_pair,
  drop constraint if exists conversations_creator_in_pair,
  drop constraint if exists conversations_pair_unique;

alter table public.conversations
  add constraint conversations_type_check
    check (conversation_type in ('direct', 'group')),
  add constraint conversations_pair_by_type_check
    check (
      (conversation_type = 'direct' and user_low is not null and user_high is not null and user_low < user_high)
      or (conversation_type = 'group' and user_low is null and user_high is null)
    ),
  add constraint conversations_creator_by_type_check
    check (conversation_type = 'group' or created_by in (user_low, user_high)),
  add constraint conversations_name_by_type_check
    check (
      (conversation_type = 'direct' and name is null)
      or (
        conversation_type = 'group'
        and name is not null
        and char_length(btrim(name)) between 1 and 50
      )
    );

create unique index conversations_direct_pair_unique
  on public.conversations (user_low, user_high)
  where conversation_type = 'direct';

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

insert into public.conversation_members (conversation_id, user_id, role)
select c.id, participant.user_id,
       case when participant.user_id = c.created_by then 'admin' else 'member' end
from public.conversations c
cross join lateral (values (c.user_low), (c.user_high)) as participant(user_id)
where c.conversation_type = 'direct'
on conflict (conversation_id, user_id) do nothing;

create index conversation_members_user_conversation_idx
  on public.conversation_members (user_id, conversation_id);

create function public.validate_profile_avatar_path()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_url is not null
    and left(new.avatar_url, char_length(new.id::text || '/')) <> (new.id::text || '/') then
    raise exception using errcode = '22023', message = 'Profile photos must be stored in your own folder.';
  end if;
  return new;
end;
$$;

create trigger profiles_validate_avatar_path
  before insert or update of avatar_url on public.profiles
  for each row execute procedure public.validate_profile_avatar_path();

alter table public.conversation_members enable row level security;

create function public.can_access_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.conversation_members cm
    join public.conversations c on c.id = cm.conversation_id
    where cm.conversation_id = p_conversation_id
      and cm.user_id = auth.uid()
      and (
        c.conversation_type = 'group'
        or public.can_users_chat(c.user_low, c.user_high)
      )
  );
$$;

revoke all on function public.can_access_conversation(uuid) from public, anon;
grant execute on function public.can_access_conversation(uuid) to authenticated;

drop policy if exists "Friends can view their direct conversations" on public.conversations;
create policy "Participants can view accessible conversations"
  on public.conversations for select
  to authenticated
  using (public.can_access_conversation(id));

create policy "Participants can view conversation members"
  on public.conversation_members for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.can_access_conversation(conversation_id)
  );

grant select on public.conversation_members to authenticated;

drop policy if exists "Friends can read direct messages" on public.messages;
create policy "Participants can read accessible messages"
  on public.messages for select
  to authenticated
  using (public.can_access_conversation(conversation_id));

alter table public.messages
  alter column body drop not null,
  add column message_type text not null default 'text',
  add column media_path text,
  add column media_mime_type text,
  add column media_name text,
  add column media_size bigint;

alter table public.messages
  drop constraint if exists messages_body_check,
  add constraint messages_body_length_check
    check (
      char_length(coalesce(btrim(body), '')) <= 4000
      and (message_type <> 'text' or char_length(coalesce(btrim(body), '')) between 1 and 4000)
    ),
  add constraint messages_type_check
    check (message_type in ('text', 'image', 'video', 'file')),
  add constraint messages_media_fields_check
    check (
      (message_type = 'text' and media_path is null and media_mime_type is null and media_name is null and media_size is null)
      or (
        message_type <> 'text'
        and media_path is not null
        and media_mime_type is not null
        and media_name is not null
        and media_size between 1 and 26214400
      )
    );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']),
  ('chat-media', 'chat-media', false, 26214400, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
    'video/mp4', 'video/webm', 'video/quicktime',
    'audio/webm', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/wav',
    'application/pdf', 'text/plain'
  ])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Avatar owners can upload" on storage.objects;
drop policy if exists "Visible profiles can view avatars" on storage.objects;
drop policy if exists "Avatar owners can delete" on storage.objects;
create policy "Visible profiles can view avatars"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars'
    and public.can_view_profile((storage.foldername(name))[1]::uuid)
  );
create policy "Users can upload their own avatars"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users can delete their own avatars"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Conversation members can read chat media" on storage.objects;
drop policy if exists "Conversation members can upload chat media" on storage.objects;
drop policy if exists "Uploaders can delete their chat media" on storage.objects;
create policy "Conversation members can read chat media"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'chat-media'
    and public.can_access_conversation((storage.foldername(name))[1]::uuid)
  );
create policy "Conversation members can upload chat media"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'chat-media'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and public.can_access_conversation((storage.foldername(name))[1]::uuid)
  );
create policy "Uploaders can delete their chat media"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'chat-media'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and public.can_access_conversation((storage.foldername(name))[1]::uuid)
  );

create or replace function public.get_or_create_direct_conversation(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  pair_low uuid;
  pair_high uuid;
  conversation_id uuid;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if target_user_id is null or target_user_id = current_user_id then
    raise exception using errcode = '22023', message = 'Choose another member.';
  end if;
  if not public.can_users_chat(current_user_id, target_user_id) then
    raise exception using errcode = '42501', message = 'You can chat after the friend request is accepted.';
  end if;

  pair_low := least(current_user_id, target_user_id);
  pair_high := greatest(current_user_id, target_user_id);

  insert into public.conversations (user_low, user_high, created_by)
  values (pair_low, pair_high, current_user_id)
  on conflict (user_low, user_high) where conversation_type = 'direct' do nothing;

  select c.id into conversation_id
  from public.conversations c
  where c.conversation_type = 'direct'
    and c.user_low = pair_low
    and c.user_high = pair_high;

  insert into public.conversation_members (conversation_id, user_id, role)
  values
    (conversation_id, pair_low, case when pair_low = current_user_id then 'admin' else 'member' end),
    (conversation_id, pair_high, case when pair_high = current_user_id then 'admin' else 'member' end)
  on conflict (conversation_id, user_id) do nothing;

  return conversation_id;
end;
$$;

create function public.create_group_conversation(group_name text, member_user_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  clean_name text := btrim(coalesce(group_name, ''));
  new_conversation_id uuid;
  invited_user_id uuid;
  groups_this_hour integer;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if char_length(clean_name) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Group names must be 1–50 characters.';
  end if;
  if coalesce(cardinality(member_user_ids), 0) not between 1 and 19 then
    raise exception using errcode = '22023', message = 'Choose 1–19 friends for this group.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('group-create:' || current_user_id::text, 0));
  select count(*) into groups_this_hour
  from public.conversations c
  where c.created_by = current_user_id
    and c.conversation_type = 'group'
    and c.created_at > now() - interval '1 hour';
  if groups_this_hour >= 5 then
    raise exception using errcode = '22023', message = 'You have reached the group-creation limit. Try again in an hour.';
  end if;

  for invited_user_id in
    select distinct requested.user_id
    from unnest(member_user_ids) as requested(user_id)
  loop
    if invited_user_id is null or invited_user_id = current_user_id
      or not public.can_users_chat(current_user_id, invited_user_id) then
      raise exception using errcode = '42501', message = 'Groups can include only friends you can chat with.';
    end if;
  end loop;

  insert into public.conversations (user_low, user_high, created_by, conversation_type, name)
  values (null, null, current_user_id, 'group', clean_name)
  returning id into new_conversation_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (new_conversation_id, current_user_id, 'admin');

  insert into public.conversation_members (conversation_id, user_id, role)
  select new_conversation_id, requested.user_id, 'member'
  from (
    select distinct user_id from unnest(member_user_ids) as input(user_id)
  ) as requested;

  return new_conversation_id;
end;
$$;

drop function public.send_message(uuid, text, uuid);
create function public.send_message(
  target_conversation_id uuid,
  message_body text,
  client_message_id uuid,
  message_type text default 'text',
  media_path text default null,
  media_mime_type text default null,
  media_name text default null,
  media_size bigint default null
)
returns setof public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  clean_body text := btrim(coalesce(message_body, ''));
  clean_type text := coalesce(message_type, 'text');
  existing_message public.messages%rowtype;
  sent_this_minute integer;
  expected_prefix text;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if client_message_id is null then
    raise exception using errcode = '22023', message = 'A message identifier is required.';
  end if;
  if char_length(clean_body) > 4000
    or (clean_type = 'text' and char_length(clean_body) < 1) then
    raise exception using errcode = '22023', message = 'Text and captions must be no more than 4,000 characters.';
  end if;
  if clean_type not in ('text', 'image', 'video', 'file') then
    raise exception using errcode = '22023', message = 'That message type is not supported.';
  end if;
  if not public.can_access_conversation(target_conversation_id) then
    raise exception using errcode = '42501', message = 'This conversation is unavailable.';
  end if;
  if clean_type <> 'text' then
    expected_prefix := target_conversation_id::text || '/' || current_user_id::text || '/';
    if media_path is null
      or left(media_path, char_length(expected_prefix)) <> expected_prefix
      or media_size is null
      or media_size < 1
      or media_size > 26214400
      or media_mime_type is null
      or media_name is null
      or char_length(media_name) > 255
      or not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'chat-media' and o.name = media_path
      ) then
      raise exception using errcode = '22023', message = 'The uploaded file is invalid or too large.';
    end if;
    if (clean_type = 'image' and media_mime_type not like 'image/%')
      or (clean_type = 'video' and media_mime_type not like 'video/%')
      or (clean_type = 'file' and media_mime_type not in (
        'audio/webm', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/wav',
        'application/pdf', 'text/plain'
      )) then
      raise exception using errcode = '22023', message = 'The uploaded file type is not allowed.';
    end if;
  elsif media_path is not null or media_mime_type is not null or media_name is not null or media_size is not null then
    raise exception using errcode = '22023', message = 'Text messages cannot include file metadata.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('message:' || current_user_id::text, 0));

  select * into existing_message
  from public.messages m
  where m.sender_id = current_user_id and m.client_id = client_message_id;

  if found then
    if existing_message.conversation_id <> target_conversation_id
      or existing_message.body is distinct from nullif(clean_body, '')
      or existing_message.message_type <> clean_type
      or existing_message.media_path is distinct from media_path then
      raise exception using errcode = '22023', message = 'The message identifier was already used.';
    end if;
    return next existing_message;
    return;
  end if;

  select count(*) into sent_this_minute
  from public.messages m
  where m.sender_id = current_user_id
    and m.created_at > now() - interval '1 minute';

  if sent_this_minute >= 30 then
    raise exception using errcode = '22023', message = 'You have reached the message limit. Try again in a minute.';
  end if;

  insert into public.messages (
    conversation_id, sender_id, client_id, body,
    message_type, media_path, media_mime_type, media_name, media_size
  )
  values (
    target_conversation_id, current_user_id, client_message_id, nullif(clean_body, ''),
    clean_type, media_path, media_mime_type, media_name, media_size
  )
  on conflict (sender_id, client_id) do nothing
  returning * into existing_message;

  if not found then
    select * into existing_message
    from public.messages m
    where m.sender_id = current_user_id and m.client_id = client_message_id;
    if not found
      or existing_message.conversation_id <> target_conversation_id
      or existing_message.body is distinct from nullif(clean_body, '')
      or existing_message.message_type <> clean_type
      or existing_message.media_path is distinct from media_path then
      raise exception using errcode = '22023', message = 'The message could not be safely retried.';
    end if;
  end if;

  return next existing_message;
end;
$$;

revoke all on function public.create_group_conversation(text, uuid[]) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[]) to authenticated;
revoke all on function public.send_message(uuid, text, uuid, text, text, text, text, bigint) from public, anon;
grant execute on function public.send_message(uuid, text, uuid, text, text, text, text, bigint) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversations'
  ) then
    execute 'alter publication supabase_realtime add table public.conversations';
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversation_members'
  ) then
    execute 'alter publication supabase_realtime add table public.conversation_members';
  end if;
end;
$$;

notify pgrst, 'reload schema';
