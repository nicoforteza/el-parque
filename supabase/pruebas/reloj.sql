-- Solo para tests y modo demo: reloj controlable.
create or replace function privado.ahora() returns timestamptz language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('prueba.ahora', true), '')::timestamptz, now())
$$;
