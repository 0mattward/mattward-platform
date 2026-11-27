-- Shared RPCs (SPEC D3, D14). public holds only functions every app calls.

-- Deletes the signed-in user's account from auth. Cascades: profiles references auth.users on delete cascade, and every
-- todaily table references profiles (directly or via a chain) on delete cascade (the person is removed from all apps, D14).
-- Only the caller's own account can be deleted: auth.uid() limits it, and only "authenticated" may execute it.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
