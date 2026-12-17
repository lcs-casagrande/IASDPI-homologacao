create table iasdpi_pilot_private.youth_teacher_schedule (
  church_id uuid not null references iasdpi_pilot.iasdpi_churches(id),
  day date not null,
  person_id uuid not null references iasdpi_pilot.schedule_people(id),
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (church_id, day)
);

alter table iasdpi_pilot_private.youth_teacher_schedule enable row level security;
revoke all on iasdpi_pilot_private.youth_teacher_schedule from public, anon, authenticated;

create function iasdpi_pilot_private.youth_teacher_department()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := iasdpi_pilot_admin.uid();
  church uuid := public.iasdpi_pilot_current_church_id();
  department uuid;
begin
  select d.id into department from iasdpi_pilot.schedule_departments d
  where d.church_id = church and d.code = 'jovens' and d.active;
  if department is null or actor_id is null
     or coalesce(iasdpi_pilot_admin.jwt()->>'is_anonymous', 'false') = 'true'
     or not exists (
       select 1 from iasdpi_pilot_admin.auth_accounts a
       where a.id = actor_id and a.email_confirmed_at is not null and not coalesce(a.is_anonymous, false)
     )
     or not (iasdpi_pilot_private.is_admin(actor_id) or exists (
       select 1 from iasdpi_pilot.schedule_department_access a
       where a.church_id = church and a.department_id = department and a.user_id = actor_id
         and a.enabled and a.access_level = 'manager'
     )) then
    raise exception 'Acesso à escala de professores dos Jovens não autorizado.' using errcode = '42501';
  end if;
  return department;
end;
$$;

create function public.iasdpi_pilot_schedule_youth_teachers(p_month date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  department uuid := iasdpi_pilot_private.youth_teacher_department();
  church uuid := public.iasdpi_pilot_current_church_id();
begin
  if p_month is null or extract(day from p_month) <> 1 or p_month not between date '1000-01-01' and date '9998-12-01' then
    raise exception 'Mês inválido.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name) order by p.display_name)
      from iasdpi_pilot.schedule_people p
      where p.active and p.merged_into is null and exists (
        select 1 from iasdpi_pilot.schedule_memberships m
        where m.department_id = department and m.person_id = p.id and m.active
      )
    ), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object('day', s.day, 'person_id', p.id, 'name', p.display_name) order by s.day)
      from iasdpi_pilot_private.youth_teacher_schedule s
      join iasdpi_pilot.schedule_people p on p.id = s.person_id
      where s.church_id = church and s.day >= p_month and s.day < p_month + interval '1 month'
    ), '[]'::jsonb)
  );
end;
$$;

create function public.iasdpi_pilot_schedule_youth_teacher_save(p_day date, p_person uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  department uuid := iasdpi_pilot_private.youth_teacher_department();
  church uuid := public.iasdpi_pilot_current_church_id();
begin
  if p_day is null or p_day not between date '1000-01-01' and date '9998-12-31' then
    raise exception 'Data inválida.' using errcode = '22023';
  end if;
  if p_person is null then
    delete from iasdpi_pilot_private.youth_teacher_schedule where church_id = church and day = p_day;
  else
    if not exists (
      select 1 from iasdpi_pilot.schedule_memberships m join iasdpi_pilot.schedule_people p on p.id = m.person_id
      where m.department_id = department and m.person_id = p_person and m.active and p.active and p.merged_into is null
    ) then
      raise exception 'Selecione um membro ativo do Ministério Jovem.' using errcode = '22023';
    end if;
    insert into iasdpi_pilot_private.youth_teacher_schedule (church_id, day, person_id, updated_by)
    values (church, p_day, p_person, iasdpi_pilot_admin.uid())
    on conflict (church_id, day) do update set
      person_id = excluded.person_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
end;
$$;

-- Route teacher assignments through the existing published calendar and its access filters.
alter function iasdpi_pilot_private.published_before_privacy(date) rename to published_before_youth_teachers;

create function iasdpi_pilot_private.published_before_privacy(p_month date)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select iasdpi_pilot_private.published_before_youth_teachers(p_month) || coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', 'youth-teacher:' || s.day, 'date', s.day, 'department_id', d.id,
      'department', d.name, 'person', p.display_name, 'role', 'Professor dos Jovens',
      'event', 'Aula dos Jovens', 'origin', 'Escala publicada no sistema'
    ) order by s.day)
    from iasdpi_pilot_private.youth_teacher_schedule s
    join iasdpi_pilot.schedule_departments d on d.church_id = s.church_id and d.code = 'jovens' and d.active
    join iasdpi_pilot.schedule_people p on p.id = s.person_id
    where s.church_id = public.iasdpi_pilot_current_church_id()
      and s.day >= p_month and s.day < p_month + interval '1 month'
  ), '[]'::jsonb);
$$;

revoke all on function iasdpi_pilot_private.youth_teacher_department() from public, anon, authenticated;
revoke all on function iasdpi_pilot_private.published_before_privacy(date) from public, anon, authenticated;
revoke all on function public.iasdpi_pilot_schedule_youth_teachers(date) from public, anon;
revoke all on function public.iasdpi_pilot_schedule_youth_teacher_save(date, uuid) from public, anon;
grant execute on function public.iasdpi_pilot_schedule_youth_teachers(date) to authenticated;
grant execute on function public.iasdpi_pilot_schedule_youth_teacher_save(date, uuid) to authenticated;
