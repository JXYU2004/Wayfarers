-- Issue #36: schema preparation only. Stage 2.5 owns initialization,
-- seven-day resets, reservations and usage settlement.
begin;

create table public.ai_token_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  weekly_limit integer not null default 30000 check (weekly_limit > 0),
  tokens_left integer not null default 30000
    check (tokens_left >= 0 and tokens_left <= weekly_limit),
  -- NULL until Stage 2.5 admits the user's first generation.
  reset_at timestamptz
);

alter table public.ai_token_quota enable row level security;
revoke all on public.ai_token_quota from public, anon, authenticated, service_role;
grant select on public.ai_token_quota to authenticated;
create policy read_own_ai_quota on public.ai_token_quota
  for select to authenticated
  using (user_id = (select auth.uid()));

commit;
