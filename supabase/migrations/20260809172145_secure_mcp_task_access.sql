-- Limit social visibility to explicitly linked accounts and harden task writes.
-- Existing projects with exactly two Auth users are linked in both directions so
-- the current two-person schedule/chat experience keeps working after migration.

create table if not exists public.account_shares (
  owner_id uuid not null references auth.users (id) on delete cascade,
  viewer_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, viewer_id),
  constraint account_shares_distinct_users check (owner_id <> viewer_id)
);

alter table public.account_shares enable row level security;

revoke insert, update, delete on public.account_shares from anon, authenticated;
grant select on public.account_shares to authenticated;

drop policy if exists "view own account shares" on public.account_shares;
create policy "view own account shares"
  on public.account_shares for select to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and ((select auth.uid()) = owner_id or (select auth.uid()) = viewer_id)
  );

do $$
declare
  existing_users uuid[];
begin
  select array_agg(id order by created_at, id)
  into existing_users
  from auth.users;

  if cardinality(existing_users) = 2 then
    insert into public.account_shares (owner_id, viewer_id)
    values
      (existing_users[1], existing_users[2]),
      (existing_users[2], existing_users[1])
    on conflict do nothing;
  end if;
end
$$;

alter table public.tasks
  drop constraint if exists tasks_title_length,
  drop constraint if exists tasks_date_format,
  drop constraint if exists tasks_start_min_range,
  drop constraint if exists tasks_duration_min_range,
  drop constraint if exists tasks_notes_length;

alter table public.tasks
  add constraint tasks_title_length
    check (char_length(btrim(title)) between 1 and 160) not valid,
  add constraint tasks_date_format
    check (date is null or date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') not valid,
  add constraint tasks_start_min_range
    check (start_min is null or start_min between 0 and 1439) not valid,
  add constraint tasks_duration_min_range
    check (duration_min between 5 and 240) not valid,
  add constraint tasks_notes_length
    check (char_length(notes) <= 4000) not valid;

drop policy if exists "tasks readable by any signed-in user" on public.tasks;
drop policy if exists "read own and shared tasks" on public.tasks;
create policy "read own and shared tasks"
  on public.tasks for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      (select auth.jwt() ->> 'client_id') is null
      and exists (
        select 1
        from public.account_shares shares
        where shares.owner_id = tasks.user_id
          and shares.viewer_id = (select auth.uid())
      )
    )
  );

drop policy if exists "insert own tasks" on public.tasks;
create policy "insert own tasks"
  on public.tasks for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "update own tasks" on public.tasks;
create policy "update own tasks"
  on public.tasks for update to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  )
  with check (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  );

drop policy if exists "delete own tasks" on public.tasks;
create policy "delete own tasks"
  on public.tasks for delete to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  );

drop policy if exists "messages readable by any signed-in user" on public.messages;
drop policy if exists "read own and shared messages" on public.messages;
create policy "read own and shared messages"
  on public.messages for select to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and (
      sender = (select auth.uid())
      or exists (
        select 1
        from public.account_shares shares
        where shares.owner_id = messages.sender
          and shares.viewer_id = (select auth.uid())
      )
    )
  );

drop policy if exists "send as yourself" on public.messages;
create policy "send as yourself"
  on public.messages for insert to authenticated
  with check (
    (select auth.jwt() ->> 'client_id') is null
    and sender = (select auth.uid())
  );

drop policy if exists "mark received messages read" on public.messages;
create policy "mark received messages read"
  on public.messages for update to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and sender <> (select auth.uid())
  )
  with check (
    (select auth.jwt() ->> 'client_id') is null
    and sender <> (select auth.uid())
  );

do $$
begin
  if to_regclass('public.telegram_settings') is not null then
    execute 'drop policy if exists "manage own telegram settings" on public.telegram_settings';
    execute $policy$
      create policy "manage own telegram settings" on public.telegram_settings
        for all to authenticated
        using (
          (select auth.jwt() ->> 'client_id') is null
          and user_id = (select auth.uid())
        )
        with check (
          (select auth.jwt() ->> 'client_id') is null
          and user_id = (select auth.uid())
        )
    $policy$;
  end if;
end
$$;
