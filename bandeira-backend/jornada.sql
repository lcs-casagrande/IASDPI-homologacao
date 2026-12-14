-- Applied by the Supabase migration connector. Only the server may access these records.
create table public.bem_journey_profiles (
  device_hash text primary key check (device_hash ~ '^[a-f0-9]{64}$'),
  nickname text not null check (char_length(nickname) between 2 and 40),
  nickname_key text not null unique,
  registered_at timestamptz not null default now()
);

create table public.bem_journey_progress (
  device_hash text not null references public.bem_journey_profiles(device_hash) on delete cascade,
  stage smallint not null check (stage between 1 and 15),
  challenge smallint not null check (challenge between 1 and 3),
  stars smallint not null check (stars between 1 and 3),
  plays integer not null check (plays > 0),
  first_synced_at timestamptz not null default now(),
  last_synced_at timestamptz not null default now(),
  primary key (device_hash, stage, challenge)
);

alter table public.bem_journey_profiles enable row level security;
alter table public.bem_journey_progress enable row level security;
revoke all on public.bem_journey_profiles, public.bem_journey_progress from public, anon, authenticated;
grant select, insert, update on public.bem_journey_profiles, public.bem_journey_progress to service_role;

create view public.bem_journey_report with (security_invoker = true) as
select p.nickname as apelido, r.stage as fase, r.challenge as desafio, r.stars as estrelas,
       r.plays as conclusoes, r.first_synced_at as primeiro_envio, r.last_synced_at as ultimo_envio
from public.bem_journey_progress r
join public.bem_journey_profiles p using (device_hash);
revoke all on public.bem_journey_report from public, anon, authenticated;
grant select on public.bem_journey_report to service_role;

create function public.bem_journey_sync(p_device_hash text, p_nickname text, p_nickname_key text, p_progress jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  registered_nickname text;
  saved_progress jsonb;
begin
  -- The two unique constraints arbitrate simultaneous requests across browsers.
  if p_nickname is not null then
    insert into public.bem_journey_profiles(device_hash, nickname, nickname_key)
    values (p_device_hash, p_nickname, p_nickname_key)
    on conflict do nothing;
  end if;

  select nickname into registered_nickname from public.bem_journey_profiles where device_hash = p_device_hash;
  if not found then
    return jsonb_build_object('error', case when p_nickname is null then 'missing_profile' else 'nickname_taken' end);
  end if;

  insert into public.bem_journey_progress as previous(device_hash, stage, challenge, stars, plays)
  select p_device_hash, item.stage, item.challenge, item.stars, item.plays
  from jsonb_to_recordset(p_progress) as item(stage smallint, challenge smallint, stars smallint, plays integer)
  order by item.stage, item.challenge
  on conflict (device_hash, stage, challenge) do update
  set stars = greatest(previous.stars, excluded.stars), plays = greatest(previous.plays, excluded.plays),
      last_synced_at = now()
  where previous.stars < excluded.stars or previous.plays < excluded.plays;

  select coalesce(jsonb_object_agg(stage || ':' || (challenge - 1), jsonb_build_object('best', stars, 'plays', plays)), '{}'::jsonb)
  into saved_progress from public.bem_journey_progress where device_hash = p_device_hash;
  return jsonb_build_object('nickname', registered_nickname, 'progress', saved_progress);
end;
$$;
revoke all on function public.bem_journey_sync(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.bem_journey_sync(text, text, text, jsonb) to service_role;
