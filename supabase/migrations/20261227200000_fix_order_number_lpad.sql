-- Prevent lpad(..., 5, '0') from truncating 6+ digit order_number_seq values
-- (e.g. 100000 -> '10000', colliding with DS-YYMM-10000).
create or replace function public.assign_order_number()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_seq text;
begin
  if new.order_no is null then
    v_seq := nextval('public.order_number_seq')::text;
    new.order_no := 'DS-' || to_char(now(), 'YYMM') || '-' || lpad(v_seq, greatest(5, length(v_seq)), '0');
  end if;
  return new;
end;
$$;
