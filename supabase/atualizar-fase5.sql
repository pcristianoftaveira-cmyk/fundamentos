-- Só é preciso se correste o schema.sql ANTES da fase 5. Numa instalação nova, o schema.sql já inclui isto.
alter table public.reports add column if not exists notified boolean not null default false;
alter table public.job_runs drop constraint if exists job_runs_task_check;
alter table public.job_runs add constraint job_runs_task_check check (task in ('news', 'prices', 'weekly', 'monthly', 'analysis', 'notify'));
