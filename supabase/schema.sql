-- Structured Daily — Supabase schema
-- Paste this whole file into: Supabase Dashboard → SQL Editor → New query → Run

-- ── Tasks ────────────────────────────────────────────────────
create table public.account_shares (
  owner_id uuid not null references auth.users (id) on delete cascade,
  viewer_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, viewer_id),
  constraint account_shares_distinct_users check (owner_id <> viewer_id)
);
alter table public.account_shares enable row level security;
revoke insert, update, delete on public.account_shares from anon, authenticated;
grant select on public.account_shares to authenticated;
create policy "view own account shares" on public.account_shares
  for select to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and ((select auth.uid()) = owner_id or (select auth.uid()) = viewer_id)
  );

create table public.tasks (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  icon text not null default '📝',
  color text not null default '#6C5CE7',
  room text,
  date text check (date is null or date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  start_min int check (start_min is null or start_min between 0 and 1439),
  duration_min int not null default 30 check (duration_min between 5 and 240),
  notes text not null default '' check (char_length(notes) <= 4000),
  subtasks jsonb not null default '[]',
  done boolean not null default false,
  recurrence jsonb,
  recurrence_parent_id text references public.tasks (id) on delete cascade,
  telegram_reminder_min int check (telegram_reminder_min between 0 and 1440),
  telegram_remind_at bigint,
  telegram_reminder_sent_at bigint,
  created_at bigint not null
);

alter table public.tasks enable row level security;

create policy "read own and shared tasks" on public.tasks for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      (select auth.jwt() ->> 'client_id') is null
      and exists (
        select 1 from public.account_shares shares
        where shares.owner_id = tasks.user_id
          and shares.viewer_id = (select auth.uid())
      )
    )
  );

-- But each user can only write their own rows
create policy "insert own tasks"
  on public.tasks for insert to authenticated with check (user_id = (select auth.uid()));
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
create policy "delete own tasks"
  on public.tasks for delete to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  );

-- ── Chat messages ────────────────────────────────────────────
create table public.messages (
  id text primary key,
  sender uuid not null references auth.users (id) on delete cascade,
  text text not null,
  at bigint not null,
  read_at bigint
);

alter table public.messages enable row level security;

create policy "read own and shared messages" on public.messages for select to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and (
      sender = (select auth.uid())
      or exists (
        select 1 from public.account_shares shares
        where shares.owner_id = messages.sender
          and shares.viewer_id = (select auth.uid())
      )
    )
  );
create policy "send as yourself"
  on public.messages for insert to authenticated
  with check (
    (select auth.jwt() ->> 'client_id') is null
    and sender = (select auth.uid())
  );

-- Recipients can only set a message read receipt; column privileges prevent
-- them from changing the message body or sender.
revoke update on public.messages from authenticated;
grant update (read_at) on public.messages to authenticated;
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

-- ── Realtime ─────────────────────────────────────────────────
alter publication supabase_realtime add table public.tasks;
alter publication supabase_realtime add table public.messages;

-- Telegram delivery destination (one private chat per account)
create table public.telegram_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  chat_id text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.telegram_settings enable row level security;
create policy "manage own telegram settings" on public.telegram_settings
  for all to authenticated
  using (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  )
  with check (
    (select auth.jwt() ->> 'client_id') is null
    and user_id = (select auth.uid())
  );
