-- The previous public calendar RPCs run as the restricted pilot executor.
grant execute on function iasdpi_pilot_private.published_before_privacy(date)
  to iasdpi_pilot_executor;
