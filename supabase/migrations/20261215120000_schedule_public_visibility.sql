create table iasdpi_pilot_private.schedule_public_visibility (
  church_id uuid primary key references iasdpi_pilot.iasdpi_churches(id),
  enabled boolean not null default false
);
alter table iasdpi_pilot_private.schedule_public_visibility enable row level security;
revoke all on iasdpi_pilot_private.schedule_public_visibility from public, anon, authenticated;

create function public.iasdpi_pilot_schedule_public_visibility()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select enabled from iasdpi_pilot_private.schedule_public_visibility
    where church_id = public.iasdpi_pilot_current_church_id()
  ), false);
$$;

create function public.iasdpi_pilot_schedule_public_visibility_save(p_enabled boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if iasdpi_pilot_private.is_admin(iasdpi_pilot_private.actor()) is not true then
    raise exception 'Somente administradores podem alterar a visibilidade pública.' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Selecione uma opção de visibilidade.' using errcode = '22023';
  end if;
  insert into iasdpi_pilot_private.schedule_public_visibility(church_id, enabled)
  values (public.iasdpi_pilot_current_church_id(), p_enabled)
  on conflict (church_id) do update set enabled = excluded.enabled;
  return p_enabled;
end;
$$;

create function public.iasdpi_pilot_schedule_public_feed(p_month date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  full_access boolean := public.iasdpi_pilot_schedule_public_visibility();
  published_rows jsonb;
begin
  if p_month is null or extract(day from p_month) <> 1 or p_month not between date '1000-01-01' and date '9998-12-01' then
    raise exception 'Mês inválido.' using errcode = '22023';
  end if;
  if full_access then
    select coalesce(jsonb_agg((select jsonb_object_agg(key, value)
      from jsonb_each(item)
      where key in ('id','date','department','person','role','event','starts_at',
        'ends_at','startDate','endDate','kind','pending','vacancy_count','origin'))), '[]'::jsonb)
    into published_rows
    from jsonb_array_elements(iasdpi_pilot_private.published_before_privacy(p_month)) as rows(item)
    join iasdpi_pilot.schedule_departments d on d.id = (item->>'department_id')::uuid
    where d.church_id = public.iasdpi_pilot_current_church_id() and d.active
      and item->>'origin' = 'Escala publicada no sistema';
  else
    published_rows := public.iasdpi_pilot_schedule_published(p_month);
  end if;
  return jsonb_build_object('full_access', full_access, 'rows', published_rows);
end;
$$;

revoke all on function public.iasdpi_pilot_schedule_public_visibility() from public;
revoke all on function public.iasdpi_pilot_schedule_public_feed(date) from public;
revoke all on function public.iasdpi_pilot_schedule_public_visibility_save(boolean) from public, anon;
grant execute on function public.iasdpi_pilot_schedule_public_visibility() to anon, authenticated;
grant execute on function public.iasdpi_pilot_schedule_public_feed(date) to anon, authenticated;
grant execute on function public.iasdpi_pilot_schedule_public_visibility_save(boolean) to authenticated;
