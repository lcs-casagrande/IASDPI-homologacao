-- Preserve earlier assignments and allow their removal. New assignments fall on Saturdays.
alter table iasdpi_pilot_private.youth_teacher_schedule
  add constraint youth_teacher_schedule_saturday check (extract(isodow from day) = 6) not valid;
