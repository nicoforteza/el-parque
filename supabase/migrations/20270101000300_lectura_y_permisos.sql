-- El Parqué · lecturas y permisos
-- Las funciones de lectura son SECURITY INVOKER: devuelven solo lo que RLS deja ver a quien pregunta.
-- Los importes salen como texto para no pasar por coma flotante en JavaScript.

-- Nivel del índice en euros, encadenado a través de sus splits.
create function privado.nivel_indice(p_fecha date) returns numeric
language sql stable set search_path = '' as $$
  select c.precio * x.eur_per_unit * coalesce(
      (select exp(sum(ln(e.numerador / e.denominador))) from public.eventos_corporativos e
        where e.activo_id = a.id and e.tipo = 'split' and e.aplicado_en is not null and e.fecha <= c.fecha), 1)
    from public.activos a
    join public.configuracion g on g.ticker_indice = a.ticker
    cross join lateral (
      select ci.precio, ci.fecha from public.cierres ci where ci.activo_id = a.id and ci.fecha <= a.procesado_hasta
       order by (ci.fecha <= p_fecha) desc, abs(ci.fecha - p_fecha) limit 1) c
    cross join lateral privado.tipo_en(a.divisa, c.fecha) x
$$;

create view public.v_posiciones with (security_invoker = true) as
select p.cartera_id, p.activo_id, a.ticker, a.nombre, a.tipo, a.bolsa_nombre, a.pais, a.region, a.divisa,
       p.cantidad, p.coste_medio_local, p.coste_medio_eur,
       m.precio, m.fecha as precio_fecha, m.eur_per_unit, m.tipo_fecha, m.tipo_fuente,
       p.cantidad * m.precio as valor_local,
       p.cantidad * m.precio * m.eur_per_unit as valor_eur,
       -- Q × (P1 − P0) × X0
       p.cantidad * (m.precio - p.coste_medio_local) * (p.coste_medio_eur / p.coste_medio_local) as efecto_precio,
       -- Q × P1 × (X1 − X0)
       p.cantidad * m.precio * (m.eur_per_unit - p.coste_medio_eur / p.coste_medio_local) as efecto_divisa
  from public.posiciones p
  join public.activos a on a.id = p.activo_id
  left join lateral privado.precio_en(p.activo_id, 'infinity'::date) m on true;

create function public.leer_grupo() returns jsonb
language sql stable set search_path = '' as $$
with cfg as (select * from public.configuracion),
dia as (
  select max(v.fecha) as fecha from public.valoraciones v
    join public.carteras c on c.id = v.cartera_id where v.fecha > c.fecha_base
), mercado as (
  select max(ci.fecha) as fecha from public.cierres ci join public.activos a on a.id = ci.activo_id, dia
   where ci.fecha <= dia.fecha and ci.fecha <= a.procesado_hasta
     and (a.ticker = (select ticker_indice from cfg) or exists (select 1 from public.posiciones p where p.activo_id = a.id))
), ult as (
  select distinct on (v.cartera_id) v.* from public.valoraciones v order by v.cartera_id, v.fecha desc
), pos as (
  select cartera_id, sum(efecto_precio) as ep, sum(efecto_divisa) as ed from public.v_posiciones group by 1
), reg as (
  select cartera_id, jsonb_object_agg(region, eur::text) as regiones
    from (select cartera_id, region, sum(valor_eur) as eur from public.v_posiciones group by 1, 2) z group by 1
), ops as (
  select cartera_id,
         sum(case when tipo = 'venta' then efecto_precio_eur else 0 end) as ep,
         sum(case when tipo = 'venta' then efecto_divisa_eur else 0 end) as ed,
         sum(case when tipo = 'dividendo' then round(importe_eur, 2) else 0 end) as dividendos,
         sum(comision_eur + coste_cambio_eur) as costes,
         count(*) filter (where tipo in ('compra', 'venta')) as operaciones
    from public.operaciones group by 1
)
select jsonb_build_object(
  'fecha_datos', (select fecha from dia),
  'fecha_mercado', (select fecha from mercado),
  'capital_inicial', (select capital_inicial::text from cfg),
  'indice', (select jsonb_build_object('ticker', a.ticker, 'nombre', a.nombre)
               from public.activos a join cfg on cfg.ticker_indice = a.ticker where a.procesado_hasta is not null),
  'participantes', coalesce((select jsonb_agg(jsonb_build_object(
      'cartera_id', c.id, 'nombre', f.nombre, 'soy_yo', f.id = (select auth.uid()),
      'fecha_base', c.fecha_base, 'fecha', u.fecha, 'provisional', u.provisional,
      'total', u.total::text, 'efectivo', c.efectivo::text,
      'rentabilidad', (u.total / m0.importe_eur - 1)::text,
      'rent_dia', (select (h.total / y.total - 1)::text from public.valoraciones h
                     join public.valoraciones y on y.cartera_id = h.cartera_id and y.fecha = h.fecha - 1
                    where h.cartera_id = c.id and h.fecha = (select fecha from mercado)),
      'rent_mes', (u.total / mes.total - 1)::text,
      'mes_desde', mes.fecha,
      'indice_rentabilidad', case when u.fecha > c.fecha_base
          then (privado.nivel_indice(u.fecha) / nullif(privado.nivel_indice(c.fecha_base), 0) - 1)::text end,
      'efecto_precio', (coalesce(pos.ep, 0) + coalesce(ops.ep, 0))::text,
      'efecto_divisa', (coalesce(pos.ed, 0) + coalesce(ops.ed, 0))::text,
      'dividendos', coalesce(ops.dividendos, 0)::text, 'costes', coalesce(ops.costes, 0)::text,
      'operaciones', coalesce(ops.operaciones, 0),
      'regiones', coalesce(reg.regiones, '{}')) order by u.total / m0.importe_eur desc, f.nombre)
    from public.carteras c
    join public.perfiles f on f.id = c.usuario_id
    join ult u on u.cartera_id = c.id
    join public.movimientos_efectivo m0 on m0.cartera_id = c.id and m0.tipo = 'aportacion_inicial'
    cross join lateral (select v.total, v.fecha from public.valoraciones v
       where v.cartera_id = c.id and v.fecha >= (u.fecha - interval '1 month')::date order by v.fecha limit 1) mes
    left join pos on pos.cartera_id = c.id left join ops on ops.cartera_id = c.id
    left join reg on reg.cartera_id = c.id), '[]'))
$$;

create function public.leer_cartera(p_cartera uuid default null) returns jsonb
language sql stable set search_path = '' as $$
with c as (
  select c.*, f.nombre, c.usuario_id = (select auth.uid()) as soy_yo
    from public.carteras c join public.perfiles f on f.id = c.usuario_id
   where c.id = p_cartera or (p_cartera is null and c.usuario_id = (select auth.uid()))
), pos as (select v.* from public.v_posiciones v join c on c.id = v.cartera_id),
tot as (select c.efectivo + coalesce((select sum(valor_eur) from pos), 0) as total from c)
select jsonb_build_object(
  'cartera_id', c.id, 'nombre', c.nombre, 'soy_yo', c.soy_yo, 'fecha_base', c.fecha_base,
  'efectivo', c.efectivo::text, 'total', tot.total::text,
  'capital_inicial', (select importe_eur::text from public.movimientos_efectivo
                       where cartera_id = c.id and tipo = 'aportacion_inicial'),
  'valoracion', (select jsonb_build_object('fecha', v.fecha, 'provisional', v.provisional)
                   from public.valoraciones v where v.cartera_id = c.id order by v.fecha desc limit 1),
  'indice', (select jsonb_build_object('ticker', a.ticker, 'nombre', a.nombre) from public.activos a
               join public.configuracion g on g.ticker_indice = a.ticker where a.procesado_hasta is not null),
  'posiciones', coalesce((select jsonb_agg(jsonb_build_object(
      'activo_id', activo_id, 'ticker', ticker, 'nombre', nombre, 'bolsa', bolsa_nombre, 'region', region,
      'divisa', divisa, 'cantidad', trim_scale(cantidad)::text, 'coste_medio_local', coste_medio_local::text,
      'coste_medio_eur', coste_medio_eur::text, 'precio', precio::text, 'precio_fecha', precio_fecha,
      'eur_per_unit', eur_per_unit::text, 'tipo_fecha', tipo_fecha, 'tipo_fuente', tipo_fuente,
      'valor_local', valor_local::text, 'valor_eur', valor_eur::text, 'peso', (valor_eur / tot.total)::text,
      'efecto_precio', efecto_precio::text, 'efecto_divisa', efecto_divisa::text) order by valor_eur desc nulls last)
      from pos), '[]'),
  'realizado', (select jsonb_build_object(
      'efecto_precio', coalesce(sum(efecto_precio_eur), 0)::text,
      'efecto_divisa', coalesce(sum(efecto_divisa_eur), 0)::text,
      'dividendos', coalesce(sum(round(importe_eur, 2)) filter (where tipo = 'dividendo'), 0)::text,
      'comisiones', coalesce(sum(comision_eur), 0)::text,
      'costes_cambio', coalesce(sum(coste_cambio_eur), 0)::text)
      from public.operaciones where cartera_id = c.id),
  'ordenes', coalesce((select jsonb_agg(to_jsonb(z) order by (z.estado = 'pendiente') desc, z.enviada_en desc) from (
      select o.id, a.ticker, a.nombre, a.divisa, o.lado, o.modo, o.importe_eur::text, trim_scale(o.cantidad)::text as cantidad,
             o.estado, o.motivo, o.enviada_en, o.fecha_sesion, o.cierre_previsto, o.limite_en,
             privado.ahora() < o.limite_en as cancelable
        from public.ordenes o join public.activos a on a.id = o.activo_id
       where o.cartera_id = c.id and o.estado <> 'ejecutada'
       order by (o.estado = 'pendiente') desc, o.enviada_en desc limit 60) z), '[]'),
  'operaciones', coalesce((select jsonb_agg(to_jsonb(z) order by z.momento desc, z.id desc) from (
      select o.id, a.ticker, a.nombre, o.tipo, o.fecha_sesion, o.momento, trim_scale(o.cantidad)::text as cantidad,
             trim_scale(o.delta_cantidad)::text as delta_cantidad,
             o.precio_local::text, o.divisa, o.eur_per_unit::text, o.tipo_cambio_fecha, o.tipo_cambio_fuente,
             o.importe_local::text, o.importe_eur::text, o.comision_eur::text, o.coste_cambio_eur::text,
             o.efecto_precio_eur::text, o.efecto_divisa_eur::text
        from public.operaciones o join public.activos a on a.id = o.activo_id
       where o.cartera_id = c.id order by o.momento desc, o.id desc limit 200) z), '[]'),
  'serie', coalesce((select jsonb_agg(jsonb_build_object('fecha', v.fecha, 'total', v.total::text,
        'provisional', v.provisional,
        'indice', (v0.importe_eur * privado.nivel_indice(v.fecha) / nullif(b.nivel, 0))::text) order by v.fecha)
      from public.valoraciones v,
           (select privado.nivel_indice(c.fecha_base) as nivel) b,
           (select importe_eur from public.movimientos_efectivo where cartera_id = c.id and tipo = 'aportacion_inicial') v0
     where v.cartera_id = c.id), '[]'))
from c, tot
$$;

create function public.leer_sesion() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'nombre', p.nombre, 'es_admin', p.es_admin, 'cartera_id', c.id,
      'efectivo', c.efectivo::text, 'comision', g.comision::text, 'coste_cambio', g.coste_cambio::text,
      'sesiones_caducidad', g.sesiones_caducidad, 'capital_inicial', g.capital_inicial::text,
      'ticker_indice', g.ticker_indice)
    from public.perfiles p join public.carteras c on c.usuario_id = p.id, public.configuracion g
   where p.id = (select auth.uid())
$$;

create function public.leer_admin() returns jsonb
language sql stable set search_path = '' as $$
  select case when privado.es_admin() then jsonb_build_object(
    'invitaciones', coalesce((select jsonb_agg(to_jsonb(i) order by i.creado_en desc) from
        (select id, codigo, usos, usos_max, caduca_en, revocada_en, creado_en,
                (revocada_en is null and caduca_en > privado.ahora() and usos < usos_max) as activa
           from public.invitaciones order by creado_en desc limit 50) i), '[]'),
    'participantes', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre,
        'es_admin', p.es_admin, 'creado_en', p.creado_en) order by p.nombre) from public.perfiles p), '[]'),
    'ejecuciones', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('incidencias',
        coalesce((select jsonb_agg(jsonb_build_object('gravedad', x.gravedad, 'codigo', x.codigo, 'ticker', x.ticker,
                  'mensaje', x.mensaje) order by x.gravedad desc, x.id)
                  from public.incidencias x where x.ejecucion_id = e.id), '[]')) order by e.iniciada_en desc)
        from (select * from public.ejecuciones order by iniciada_en desc limit 20) e), '[]')) end
$$;

-- ---------------------------------------------------------------- RLS

do $$
declare t text;
begin
  foreach t in array array['configuracion', 'perfiles', 'invitaciones', 'carteras', 'activos', 'cierres', 'tipos_cambio',
    'eventos_corporativos', 'ordenes', 'operaciones', 'movimientos_efectivo', 'posiciones', 'valoraciones',
    'ejecuciones', 'incidencias', 'limites_uso'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- Visibles para cualquier participante con sesión iniciada.
  foreach t in array array['configuracion', 'perfiles', 'carteras', 'activos', 'cierres', 'tipos_cambio',
    'eventos_corporativos', 'operaciones', 'movimientos_efectivo', 'posiciones', 'valoraciones'] loop
    execute format('create policy lectura_miembros on public.%I for select to authenticated
                    using ((select privado.es_miembro()))', t);
  end loop;
  foreach t in array array['invitaciones', 'ejecuciones', 'incidencias'] loop
    execute format('create policy lectura_admin on public.%I for select to authenticated
                    using ((select privado.es_admin()))', t);
  end loop;
end $$;

-- Las órdenes, solo para su dueño. `limites_uso` no tiene política: nadie la lee.
create policy lectura_propia on public.ordenes for select to authenticated
  using (cartera_id in (select id from public.carteras where usuario_id = (select auth.uid())));

-- No hay ninguna política de escritura. Además, se quitan los permisos de tabla: dos barreras.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema privado from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

grant usage on schema public to authenticated, service_role;
grant usage on schema privado to authenticated;
grant select on public.configuracion, public.perfiles, public.invitaciones, public.carteras, public.activos,
  public.cierres, public.tipos_cambio, public.eventos_corporativos, public.ordenes, public.operaciones,
  public.movimientos_efectivo, public.posiciones, public.valoraciones, public.ejecuciones, public.incidencias,
  public.v_posiciones to authenticated;
grant execute on function privado.es_miembro(), privado.es_admin(), privado.ahora(), privado.tipo_en(text, date),
  privado.precio_en(bigint, date), privado.nivel_indice(date) to authenticated;
grant execute on function public.leer_grupo(), public.leer_cartera(uuid), public.leer_sesion(), public.leer_admin(),
  public.cancelar_orden(bigint), public.crear_invitacion(integer, integer), public.revocar_invitacion(bigint)
  to authenticated;

-- El servidor solo puede llamar a funciones: tampoco él escribe en las tablas directamente.
revoke all on all tables in schema public from service_role;
grant select on public.activos, public.perfiles, public.carteras, public.posiciones to service_role;
grant execute on function public.comprobar_codigo(text), public.alta_usuario(uuid, text, text),
  public.crear_orden(uuid, bigint, text, text, numeric, numeric, date, timestamptz, timestamptz, uuid),
  public.consumir_limite(text, integer, integer), public.guardar_activo(jsonb), public.seguir_indice(bigint),
  public.guardar_mercado(jsonb), public.ultimo_tipo(text), public.activo_para_orden(bigint), public.estado_proceso(), public.eventos_atrasados(),
  public.procesar_cierre(timestamptz, jsonb), public.aplicar_evento_tardio(bigint, timestamptz),
  public.caducar_sin_datos(bigint, date), public.valorar_dia(date, bigint[]), public.verificar_integridad(),
  public.iniciar_ejecucion(text, uuid), public.terminar_ejecucion(bigint, text, jsonb), public.latido(bigint),
  public.registrar_incidencia(bigint, text, text, text, text) to service_role;
