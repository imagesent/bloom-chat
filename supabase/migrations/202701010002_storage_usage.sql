create or replace function public.get_project_storage_usage()
returns table (
  used_bytes bigint,
  quota_bytes bigint,
  object_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Sign in to view storage usage.';
  end if;

  return query
  select
    coalesce(sum(
      case
        when o.metadata ->> 'size' ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint
        else 0
      end
    ), 0)::bigint as used_bytes,
    1073741824::bigint as quota_bytes,
    count(*)::bigint as object_count
  from storage.objects o;
end;
$$;

revoke all on function public.get_project_storage_usage() from public, anon, authenticated;
grant execute on function public.get_project_storage_usage() to authenticated;

notify pgrst, 'reload schema';
