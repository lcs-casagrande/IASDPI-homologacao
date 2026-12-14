alter table public.bem_journey_progress
  add column score smallint check (score between 100 and 1100);

-- Keep the existing view and its permissions. NULL denotes a legacy result without points.
create or replace view public.bem_journey_report with (security_invoker = true) as
select p.nickname as apelido, r.stage as fase, r.challenge as desafio, r.stars as estrelas,
       r.plays as conclusoes, r.first_synced_at as primeiro_envio, r.last_synced_at as ultimo_envio,
       r.score as melhores_pontos
from public.bem_journey_progress r
join public.bem_journey_profiles p using (device_hash);

create or replace function public.bem_journey_sync(p_device_hash text, p_nickname text, p_nickname_key text, p_progress jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  registered_nickname text;
  saved_progress jsonb;
begin
  if p_nickname is not null then
    insert into public.bem_journey_profiles(device_hash, nickname, nickname_key)
    values (p_device_hash, p_nickname, p_nickname_key)
    on conflict do nothing;
  end if;

  select nickname into registered_nickname from public.bem_journey_profiles where device_hash = p_device_hash;
  if not found then
    return jsonb_build_object('error', case when p_nickname is null then 'missing_profile' else 'nickname_taken' end);
  end if;

  insert into public.bem_journey_progress as previous(device_hash, stage, challenge, stars, plays, score)
  select p_device_hash, item.stage, item.challenge, item.stars, item.plays, item.score
  from jsonb_to_recordset(p_progress) as item(stage smallint, challenge smallint, stars smallint, plays integer, score smallint)
  order by item.stage, item.challenge
  on conflict (device_hash, stage, challenge) do update
  set stars = greatest(previous.stars, excluded.stars), plays = greatest(previous.plays, excluded.plays),
      score = greatest(previous.score, excluded.score), last_synced_at = now()
  where previous.stars < excluded.stars or previous.plays < excluded.plays
     or greatest(previous.score, excluded.score) is distinct from previous.score;

  select coalesce(jsonb_object_agg(stage || ':' || (challenge - 1),
    jsonb_strip_nulls(jsonb_build_object('best', stars, 'plays', plays, 'bestScore', score))), '{}'::jsonb)
  into saved_progress from public.bem_journey_progress where device_hash = p_device_hash;
  return jsonb_build_object('nickname', registered_nickname, 'progress', saved_progress);
end;
$$;
