-- Class timetable room metadata.
alter table public.tasks add column if not exists room text;
