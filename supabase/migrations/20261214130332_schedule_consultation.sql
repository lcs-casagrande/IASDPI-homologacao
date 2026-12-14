-- Only the server capability can access this feed. No client user is granted a role.
create table iasdpi_pilot_private.schedule_consultation_key (
  singleton boolean primary key default true check (singleton),
  digest bytea not null check (octet_length(digest) = 32)
);
revoke all on iasdpi_pilot_private.schedule_consultation_key from public, anon, authenticated;

create function public.iasdpi_pilot_schedule_consultation(p_month date, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{43}$' or not exists (
    select 1 from iasdpi_pilot_private.schedule_consultation_key k
    where k.digest = sha256(convert_to(p_key, 'UTF8'))
  ) then
    raise exception 'Consulta não autorizada.' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 or p_month not between date '1000-01-01' and date '9998-12-01' then
    raise exception 'Mês inválido.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from iasdpi_pilot.iasdpi_churches c
    where c.id = public.iasdpi_pilot_current_church_id() and c.code = 'IASD_PI' and c.active
  ) then
    raise exception 'Igreja inválida.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg((select jsonb_object_agg(key, value)
       from jsonb_each(row_data)
       where key in ('id', 'date', 'department', 'person', 'role', 'event',
         'starts_at', 'ends_at', 'startDate', 'endDate', 'kind', 'pending', 'vacancy_count', 'origin')))
    from jsonb_array_elements(iasdpi_pilot_private.published_before_privacy(p_month)) as rows(row_data)
    join iasdpi_pilot.schedule_departments d on d.id = (row_data->>'department_id')::uuid
    where d.church_id = public.iasdpi_pilot_current_church_id() and d.active
      and row_data->>'origin' = 'Escala publicada no sistema'
  ), '[]'::jsonb);
end;
$function$;

revoke all on function public.iasdpi_pilot_schedule_consultation(date, text) from public, authenticated;
grant execute on function public.iasdpi_pilot_schedule_consultation(date, text) to anon;
