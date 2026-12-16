-- Corvus is run by Yazan: yazankhan@atmors.com is the platform admin (sees
-- every workspace on /platform). Ops granted this to its own owner only if
-- the account already existed; here the role is applied as soon as an account
-- with this email exists, whenever it is created.  Tags: SEC-AUTHZ
create table app.platform_admin_emails (
  email text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
revoke all on app.platform_admin_emails from public, anon, authenticated;
insert into app.platform_admin_emails (email) values ('yazankhan@atmors.com');

-- Ops' owner is not an admin of Corvus.
delete from app.platform_admins a using public.profiles p
 where p.user_id = a.user_id and lower(p.email) = 'yatharth@atmors.com';

insert into app.platform_admins (user_id)
select p.user_id from public.profiles p join app.platform_admin_emails e on e.email = lower(p.email)
on conflict do nothing;

-- Only a confirmed email counts, so nobody can claim the role by signing up
-- with the address before proving they own it.
create or replace function app.grant_platform_admin_by_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app.platform_admin_emails e
              join auth.users u on lower(u.email) = e.email
             where u.id = new.user_id and u.email_confirmed_at is not null) then
    insert into app.platform_admins (user_id) values (new.user_id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function app.grant_platform_admin_by_email() from public, anon, authenticated;

create trigger profiles_platform_admin_by_email
  after insert or update of email on public.profiles
  for each row execute function app.grant_platform_admin_by_email();

-- Email confirmation usually lands after the profile exists: re-check then.
create or replace function app.grant_platform_admin_on_confirm() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null
     and exists (select 1 from app.platform_admin_emails e where e.email = lower(new.email))
     and exists (select 1 from public.profiles p where p.user_id = new.id) then
    insert into app.platform_admins (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function app.grant_platform_admin_on_confirm() from public, anon, authenticated;

create trigger auth_users_platform_admin_on_confirm
  after update of email_confirmed_at on auth.users
  for each row execute function app.grant_platform_admin_on_confirm();
