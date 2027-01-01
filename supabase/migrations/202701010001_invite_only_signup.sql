create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{32}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  redeemed_by uuid references auth.users (id) on delete set null
);

create index if not exists invites_creator_active_idx
  on public.invites (created_by, expires_at)
  where redeemed_at is null;

alter table public.invites enable row level security;
revoke all on public.invites from public, anon, authenticated;
grant select on public.invites to authenticated;

drop policy if exists "Users can view their own invites" on public.invites;
create policy "Users can view their own invites"
  on public.invites for select
  to authenticated
  using (created_by = (select auth.uid()));

create or replace function public.is_signup_invite_valid(p_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(btrim(coalesce(p_code, '')), '') is not null
    and exists (
      select 1
      from public.invites i
      where i.code_hash = md5(lower(btrim(p_code)))
        and i.redeemed_at is null
        and i.expires_at > now()
    );
$$;

revoke all on function public.is_signup_invite_valid(text) from public, anon, authenticated;
grant execute on function public.is_signup_invite_valid(text) to anon, authenticated;

create or replace function public.create_invite()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  invite_code text := lower(
    replace(gen_random_uuid()::text, '-', '')
    || replace(gen_random_uuid()::text, '-', '')
  );
  active_invites bigint;
begin
  if current_user_id is null then
    raise exception using errcode = '42501', message = 'Sign in before creating an invite.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('invite-create:' || current_user_id::text, 0));

  select count(*) into active_invites
  from public.invites i
  where i.created_by = current_user_id
    and i.redeemed_at is null
    and i.expires_at > now();

  if active_invites >= 5 then
    raise exception using errcode = '22023', message = 'You can have up to five active invite links. Revoke one or wait for it to expire.';
  end if;

  insert into public.invites (code_hash, created_by, expires_at)
  values (md5(invite_code), current_user_id, now() + interval '7 days');

  return invite_code;
end;
$$;

revoke all on function public.create_invite() from public, anon, authenticated;
grant execute on function public.create_invite() to authenticated;

create or replace function public.revoke_invite(target_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Sign in before revoking an invite.';
  end if;

  update public.invites
  set expires_at = now()
  where id = target_invite_id
    and created_by = auth.uid()
    and redeemed_at is null
    and expires_at > now();

  if not found then
    raise exception using errcode = '42501', message = 'That invite is no longer active or does not belong to you.';
  end if;
end;
$$;

revoke all on function public.revoke_invite(uuid) from public, anon, authenticated;
grant execute on function public.revoke_invite(uuid) to authenticated;

create or replace function public.enforce_invite_for_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  provided_code text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')), '');
begin
  if provided_code is null then
    raise exception using errcode = '42501', message = 'A valid one-time invite link is required to join Tropas.';
  end if;

  update public.invites
  set redeemed_at = now(),
      redeemed_by = new.id
  where code_hash = md5(lower(provided_code))
    and redeemed_at is null
    and expires_at > now();

  if not found then
    raise exception using errcode = '42501', message = 'That invite link is invalid, expired, or already used.';
  end if;

  new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'invite_code';
  return new;
end;
$$;

revoke all on function public.enforce_invite_for_new_auth_user() from public, anon, authenticated;

drop trigger if exists require_invite_for_new_auth_user on auth.users;
create trigger require_invite_for_new_auth_user
  before insert on auth.users
  for each row execute procedure public.enforce_invite_for_new_auth_user();

notify pgrst, 'reload schema';
