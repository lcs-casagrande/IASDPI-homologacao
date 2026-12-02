-- Read-only metadata for iCal. Schedule and event content still comes from the public feeds.
create function public.iasdpi_pilot_calendar_subscription_metadata()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with target as (
    select public.iasdpi_pilot_current_church_id() as id
  ), latest_events as (
    select distinct on (v.event_id) v.event_id, v.status, v.snapshot
    from iasdpi_pilot.iasdpi_event_versions v
    join target on target.id = v.church_id
    where v.status in ('published', 'cancelled')
    order by v.event_id, v.version desc
  ), intervals as (
    select (v.snapshot->>'date')::date as starts_on, (v.snapshot->>'end_date')::date as ends_on
    from latest_events v
    join iasdpi_pilot.iasdpi_events e on e.id = v.event_id
    join target on target.id = e.church_id
    where v.status = 'published'
      and not e.is_restricted
      and not coalesce((v.snapshot->>'is_restricted')::boolean, false)
    union all
    select p.starts_on, p.ends_on
    from iasdpi_pilot_private.published_elder_periods p
    join target on target.id = p.church_id
    join iasdpi_pilot.schedule_departments d on d.id = p.department_id and d.church_id = p.church_id
    where d.active and d.code = 'ancionato'
  ), years as (
    select distinct y.year
    from intervals i
    cross join lateral generate_series(
      extract(year from i.starts_on)::integer,
      extract(year from i.ends_on)::integer
    ) as y(year)
  )
  select jsonb_build_object(
    'years', coalesce((select jsonb_agg(year order by year) from years), '[]'::jsonb),
    'departments', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
      from iasdpi_pilot.schedule_departments d
      join target on target.id = d.church_id
      where d.active
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.iasdpi_pilot_calendar_subscription_metadata() from public;
grant execute on function public.iasdpi_pilot_calendar_subscription_metadata() to anon;
