create unique index if not exists profiles_username_ci
  on public.profiles (lower(username))
  where username is not null;

create table public.blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_no_self_block check (blocker_id <> blocked_id)
);

create function public.can_view_profile(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() = p_profile_id
    or (
      auth.uid() is not null
      and (
        exists (
          select 1
          from public.blocks b
          where b.blocker_id = auth.uid()
            and b.blocked_id = p_profile_id
        )
        or not exists (
          select 1
          from public.blocks b
          where (b.blocker_id = auth.uid() and b.blocked_id = p_profile_id)
             or (b.blocker_id = p_profile_id and b.blocked_id = auth.uid())
        )
      )
    );
$$;

revoke all on function public.can_view_profile(uuid) from public, anon;
grant execute on function public.can_view_profile(uuid) to authenticated;

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
create policy "Authenticated users can view unblocked profiles"
  on public.profiles for select
  to authenticated
  using (public.can_view_profile(id));

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users (id) on delete cascade,
  user_high uuid not null references auth.users (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friendships_ordered_pair check (user_low < user_high),
  constraint friendships_requester_in_pair check (requested_by in (user_low, user_high)),
  constraint friendships_pair_unique unique (user_low, user_high)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users (id) on delete cascade,
  user_high uuid not null references auth.users (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_ordered_pair check (user_low < user_high),
  constraint conversations_creator_in_pair check (created_by in (user_low, user_high)),
  constraint conversations_pair_unique unique (user_low, user_high)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  constraint messages_sender_client_unique unique (sender_id, client_id)
);

alter table public.blocks enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy "Users can view their own blocks"
  on public.blocks for select
  to authenticated
  using ((select auth.uid()) = blocker_id);

create policy "Participants can view their friendship"
  on public.friendships for select
  to authenticated
  using (
    (select auth.uid()) = user_low
    or (select auth.uid()) = user_high
  );

grant select on public.blocks, public.friendships, public.conversations, public.messages
  to authenticated;

create function public.can_users_chat(p_user_one uuid, p_user_two uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() in (p_user_one, p_user_two)
    and exists (
      select 1
      from public.friendships f
      where f.user_low = least(p_user_one, p_user_two)
        and f.user_high = greatest(p_user_one, p_user_two)
        and f.status = 'accepted'
    )
    and not exists (
      select 1
      from public.blocks b
      where (b.blocker_id = p_user_one and b.blocked_id = p_user_two)
        or (b.blocker_id = p_user_two and b.blocked_id = p_user_one)
    );
$$;

revoke all on function public.can_users_chat(uuid, uuid) from public, anon;
grant execute on function public.can_users_chat(uuid, uuid) to authenticated;

create policy "Friends can view their direct conversations"
  on public.conversations for select
  to authenticated
  using (
    ((select auth.uid()) = user_low or (select auth.uid()) = user_high)
    and public.can_users_chat(user_low, user_high)
  );

create policy "Friends can read direct messages"
  on public.messages for select
  to authenticated
  using (
    exists (
      select 1
      from public.conversations c
      where c.id = conversation_id
        and ((select auth.uid()) = c.user_low or (select auth.uid()) = c.user_high)
        and public.can_users_chat(c.user_low, c.user_high)
    )
  );

create function public.send_friend_request(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  pair_low uuid;
  pair_high uuid;
  request_id uuid;
  requests_this_hour integer;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if target_user_id is null or target_user_id = current_user_id then
    raise exception using errcode = '22023', message = 'Choose another Bloom member.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = target_user_id) then
    raise exception using errcode = '22023', message = 'That profile could not be found.';
  end if;
  if exists (
    select 1
    from public.blocks b
    where (b.blocker_id = current_user_id and b.blocked_id = target_user_id)
       or (b.blocker_id = target_user_id and b.blocked_id = current_user_id)
  ) then
    raise exception using errcode = '42501', message = 'Friend requests are unavailable for this profile.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('friend-request:' || current_user_id::text, 0));

  select count(*) into requests_this_hour
  from public.friendships f
  where f.requested_by = current_user_id
    and f.created_at > now() - interval '1 hour';

  if requests_this_hour >= 20 then
    raise exception using errcode = '22023', message = 'You have sent the hourly friend-request limit. Try again later.';
  end if;

  pair_low := least(current_user_id, target_user_id);
  pair_high := greatest(current_user_id, target_user_id);

  insert into public.friendships as current_friendship (user_low, user_high, requested_by, status)
  values (pair_low, pair_high, current_user_id, 'pending')
  on conflict (user_low, user_high) do update
    set requested_by = excluded.requested_by,
        status = 'pending',
        created_at = now(),
        updated_at = now()
    where current_friendship.status = 'declined'
  returning id into request_id;

  if request_id is null then
    raise exception using errcode = '23505', message = 'A request or friendship already exists.';
  end if;

  return request_id;
end;
$$;

create function public.respond_friend_request(request_id uuid, accept_request boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if accept_request is null then
    raise exception using errcode = '22023', message = 'Choose whether to accept or decline.';
  end if;
  if accept_request and exists (
    select 1
    from public.friendships f
    join public.blocks b
      on (b.blocker_id = f.user_low and b.blocked_id = f.user_high)
      or (b.blocker_id = f.user_high and b.blocked_id = f.user_low)
    where f.id = request_id
  ) then
    raise exception using errcode = '42501', message = 'This request cannot be accepted.';
  end if;

  update public.friendships f
  set status = case when accept_request then 'accepted' else 'declined' end,
      updated_at = now()
  where f.id = request_id
    and f.status = 'pending'
    and f.requested_by <> current_user_id
    and current_user_id in (f.user_low, f.user_high);

  if not found then
    raise exception using errcode = '42501', message = 'This request is no longer available.';
  end if;
end;
$$;

create function public.cancel_friend_request(request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;

  update public.friendships f
  set status = 'declined',
      updated_at = now()
  where f.id = request_id
    and f.status = 'pending'
    and f.requested_by = auth.uid();

  if not found then
    raise exception using errcode = '42501', message = 'This request is no longer available.';
  end if;
end;
$$;

create function public.remove_friend(request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;

  update public.friendships f
  set status = 'declined',
      updated_at = now()
  where f.id = request_id
    and f.status = 'accepted'
    and auth.uid() in (f.user_low, f.user_high);

  if not found then
    raise exception using errcode = '42501', message = 'This friendship is no longer available.';
  end if;
end;
$$;

create function public.block_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if target_user_id is null or target_user_id = current_user_id then
    raise exception using errcode = '22023', message = 'Choose another Bloom member.';
  end if;
  insert into public.blocks (blocker_id, blocked_id)
  values (current_user_id, target_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  update public.friendships f
  set status = 'declined',
      updated_at = now()
  where f.user_low = least(current_user_id, target_user_id)
    and f.user_high = greatest(current_user_id, target_user_id);
end;
$$;

create function public.unblock_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  delete from public.blocks
  where blocker_id = auth.uid()
    and blocked_id = target_user_id;
end;
$$;

create function public.get_or_create_direct_conversation(target_user_id uuid)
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
    raise exception using errcode = '22023', message = 'Choose another Bloom member.';
  end if;
  if not public.can_users_chat(current_user_id, target_user_id) then
    raise exception using errcode = '42501', message = 'You can chat after the friend request is accepted.';
  end if;

  pair_low := least(current_user_id, target_user_id);
  pair_high := greatest(current_user_id, target_user_id);

  insert into public.conversations (user_low, user_high, created_by)
  values (pair_low, pair_high, current_user_id)
  on conflict (user_low, user_high) do nothing;

  select c.id into conversation_id
  from public.conversations c
  where c.user_low = pair_low and c.user_high = pair_high;

  return conversation_id;
end;
$$;

create function public.send_message(
  target_conversation_id uuid,
  message_body text,
  client_message_id uuid
)
returns setof public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  clean_body text := btrim(coalesce(message_body, ''));
  existing_message public.messages%rowtype;
  sent_this_minute integer;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'You must be signed in.';
  end if;
  if client_message_id is null then
    raise exception using errcode = '22023', message = 'A message identifier is required.';
  end if;
  if char_length(clean_body) < 1 or char_length(clean_body) > 4000 then
    raise exception using errcode = '22023', message = 'Messages must be 1–4000 characters.';
  end if;
  if not exists (
    select 1
    from public.conversations c
    where c.id = target_conversation_id
      and current_user_id in (c.user_low, c.user_high)
      and public.can_users_chat(c.user_low, c.user_high)
  ) then
    raise exception using errcode = '42501', message = 'This conversation is unavailable.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('message:' || current_user_id::text, 0));

  select * into existing_message
  from public.messages m
  where m.sender_id = current_user_id and m.client_id = client_message_id;

  if found then
    if existing_message.conversation_id <> target_conversation_id
      or existing_message.body <> clean_body then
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

  insert into public.messages (conversation_id, sender_id, client_id, body)
  values (target_conversation_id, current_user_id, client_message_id, clean_body)
  on conflict (sender_id, client_id) do nothing
  returning * into existing_message;

  if not found then
    select * into existing_message
    from public.messages m
    where m.sender_id = current_user_id and m.client_id = client_message_id;
    if not found
      or existing_message.conversation_id <> target_conversation_id
      or existing_message.body <> clean_body then
      raise exception using errcode = '22023', message = 'The message could not be safely retried.';
    end if;
  end if;

  return next existing_message;
end;
$$;

create function public.bump_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set updated_at = new.created_at
  where id = new.conversation_id;
  return new;
end;
$$;

create trigger messages_bump_conversation
  after insert on public.messages
  for each row execute procedure public.bump_conversation_after_message();

create trigger friendships_set_updated_at
  before update on public.friendships
  for each row execute procedure public.set_updated_at();

revoke all on function public.send_friend_request(uuid) from public, anon;
revoke all on function public.respond_friend_request(uuid, boolean) from public, anon;
revoke all on function public.cancel_friend_request(uuid) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;
revoke all on function public.block_user(uuid) from public, anon;
revoke all on function public.unblock_user(uuid) from public, anon;
revoke all on function public.get_or_create_direct_conversation(uuid) from public, anon;
revoke all on function public.send_message(uuid, text, uuid) from public, anon;
grant execute on function public.send_friend_request(uuid) to authenticated;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.cancel_friend_request(uuid) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.block_user(uuid) to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;
grant execute on function public.send_message(uuid, text, uuid) to authenticated;

alter table public.friendships replica identity full;
alter table public.messages replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friendships'
  ) then
    execute 'alter publication supabase_realtime add table public.friendships';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    execute 'alter publication supabase_realtime add table public.messages';
  end if;
end;
$$;
