-- Fundamentos: base de dados.
-- Correr uma vez no SQL Editor do Supabase.
-- Segurança: Row Level Security em todas as tabelas. Cada linha pertence a um utilizador e só ele a vê.
-- A app (chave "anon") só escreve empresas, definições, pedidos e subscrições de notificações.
-- Notícias, análises e relatórios são escritos pelas tarefas automáticas, com a chave de serviço.

create table public.companies (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 120),
  ticker        text not null check (char_length(ticker) between 1 and 15),
  exchange      text not null check (char_length(exchange) between 1 and 40),
  country       text,
  sector        text,
  since         date,
  quote_symbol  text,            -- símbolo para cotações (ex.: EDP.LS)
  cik           text,            -- identificador SEC, só empresas registadas nos EUA
  isin          text,
  ir_url        text,            -- página de relações com investidores ou último relatório
  price         jsonb,           -- { w, m, ytd, asof } variações em %, preenchido pelas tarefas
  created_at    timestamptz not null default now(),
  unique (user_id, ticker, exchange)
);

-- Memória por empresa: o estado qualitativo em cada momento. É o que permite dizer "o que mudou".
create table public.snapshots (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  state       text not null check (state in ('growing', 'stable', 'deteriorating', 'unknown')),
  summary     text,
  strengths   jsonb not null default '[]',
  concerns    jsonb not null default '[]',
  watch       jsonb not null default '[]',
  origin      text not null check (origin in ('analysis', 'weekly', 'monthly')),
  created_at  timestamptz not null default now()
);
create index snapshots_company_idx on public.snapshots (company_id, created_at desc);

create table public.analyses (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  content     jsonb not null,   -- { state, insufficient, sections[], conclusion{}, sources[] }
  created_at  timestamptz not null default now()
);
create index analyses_company_idx on public.analyses (company_id, created_at desc);

create table public.news (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  company_id    uuid not null references public.companies (id) on delete cascade,
  title         text not null,
  url           text not null,
  source        text,
  published_at  timestamptz,
  event_date    date,
  summary       text,
  why           text,
  impact        text,
  relevance     text not null check (relevance in ('high', 'medium', 'low')),
  kind          text not null check (kind in ('fact', 'analyst', 'speculation')),
  event_key     text not null,   -- o mesmo acontecimento tem a mesma chave: evita duplicados
  notified      boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (user_id, company_id, event_key)
);
create index news_recent_idx on public.news (user_id, published_at desc);

create table public.reports (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null check (kind in ('weekly', 'monthly')),
  period_start  date not null,
  period_end    date not null,
  content       jsonb not null,  -- { summary{}, companies[] }
  notified      boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (user_id, kind, period_end)
);

create table public.settings (
  user_id          uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  weekly_enabled   boolean not null default true,
  weekly_day       int not null default 6 check (weekly_day between 0 and 6),   -- 0 = domingo
  weekly_hour      int not null default 9 check (weekly_hour between 0 and 23),
  monthly_enabled  boolean not null default true,
  timezone         text not null default 'Europe/Lisbon',
  notify_news      boolean not null default true,
  notify_reports   boolean not null default true,
  email            text,
  last_weekly      date,
  last_monthly     date,
  updated_at       timestamptz not null default now()
);

-- Pedidos feitos na app ("Atualizar análise"). As tarefas automáticas tratam deles.
create table public.requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  company_id   uuid not null references public.companies (id) on delete cascade,
  kind         text not null default 'analysis' check (kind in ('analysis')),
  status       text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  message      text,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);

-- Registo de cada execução automática: alimenta o "Estado de funcionamento" da app.
create table public.job_runs (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  task         text not null check (task in ('news', 'prices', 'weekly', 'monthly', 'analysis', 'notify')),
  status       text not null check (status in ('ok', 'partial', 'failed')),
  message      text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index job_runs_recent_idx on public.job_runs (user_id, started_at desc);

create table public.push_subscriptions (
  id          text primary key,   -- o endpoint do browser
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh      text not null,
  auth        text not null,
  device      text,
  created_at  timestamptz not null default now()
);

-- ───────── Row Level Security ─────────
alter table public.companies          enable row level security;
alter table public.snapshots          enable row level security;
alter table public.analyses           enable row level security;
alter table public.news               enable row level security;
alter table public.reports            enable row level security;
alter table public.settings           enable row level security;
alter table public.requests           enable row level security;
alter table public.job_runs           enable row level security;
alter table public.push_subscriptions enable row level security;

-- A app pode gerir:
create policy "empresas do próprio"      on public.companies          for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "definições do próprio"    on public.settings           for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "subscrições do próprio"   on public.push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "pedidos: ver os próprios" on public.requests           for select using (user_id = auth.uid());
create policy "pedidos: criar"           on public.requests           for insert with check (user_id = auth.uid() and status = 'pending');

-- A app só pode ler (quem escreve são as tarefas automáticas):
create policy "ler os próprios" on public.snapshots for select using (user_id = auth.uid());
create policy "ler as próprias" on public.analyses  for select using (user_id = auth.uid());
create policy "ler as próprias" on public.news      for select using (user_id = auth.uid());
create policy "ler os próprios" on public.reports   for select using (user_id = auth.uid());
create policy "ler as próprias" on public.job_runs  for select using (user_id = auth.uid());
