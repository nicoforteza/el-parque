-- El Parqué · motor de ejecución
-- Todo lo que cambia dinero o acciones pasa por aquí. Estas funciones solo las puede llamar el servidor
-- (rol service_role), salvo las marcadas como "usuario", que se identifican con auth.uid().

-- ---------------------------------------------------------------- utilidades

-- El reloj del juego. Los tests y la demo lo sustituyen; en producción es siempre now().
create function privado.ahora() returns timestamptz
language sql stable set search_path = '' as $$ select now() $$;

create function privado.es_miembro() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfiles where id = (select auth.uid()))
$$;

create function privado.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfiles where id = (select auth.uid()) and es_admin)
$$;

create function privado.eur_texto(p numeric) returns text
language sql immutable set search_path = '' as $$
  select translate(to_char(round(p, 2), 'FM999,999,999,990.00'), ',.', '.,') || ' €'
$$;

create function privado.cantidad_texto(p numeric) returns text
language sql immutable set search_path = '' as $$
  select replace(trim_scale(p)::text, '.', ',')
$$;

-- Tipo de cambio de una fecha: el de ese día o, si no hubo, el último anterior (máximo 10 días).
create function privado.tipo_en(p_divisa text, p_fecha date)
returns table (eur_per_unit numeric, fecha date, fuente text)
language sql stable set search_path = '' as $$
  select 1::numeric, p_fecha, 'EUR'::text where p_divisa = 'EUR'
  union all
  (select t.eur_per_unit, t.fecha, t.fuente
     from public.tipos_cambio t
    where p_divisa <> 'EUR' and t.divisa = p_divisa
      and t.fecha <= p_fecha and t.fecha >= p_fecha - 10
    order by t.fecha desc limit 1)
$$;

-- Último cierre procesado hasta una fecha, expresado en las acciones que existían en esa fecha:
-- si hubo un split después del último cierre (valor suspendido), se corrige aquí.
create function privado.precio_en(p_activo bigint, p_fecha date)
returns table (precio numeric, fecha date, eur_per_unit numeric, tipo_fecha date, tipo_fuente text)
language sql stable set search_path = '' as $$
  select c.precio * coalesce(
           (select exp(sum(ln(e.denominador / e.numerador)))
              from public.eventos_corporativos e
             where e.activo_id = p_activo and e.tipo = 'split' and e.aplicado_en is not null
               and e.fecha > c.fecha and e.fecha <= p_fecha), 1),
         c.fecha, x.eur_per_unit, x.fecha, x.fuente
    from public.activos a
    cross join lateral (
      select ci.precio, ci.fecha from public.cierres ci
       where ci.activo_id = a.id and ci.fecha <= least(p_fecha, a.procesado_hasta)
       order by ci.fecha desc limit 1) c
    cross join lateral privado.tipo_en(a.divisa, c.fecha) x
   where a.id = p_activo
$$;

-- Efectivo que se puede gastar en un instante sin dejar en negativo ningún momento posterior.
-- En el flujo normal coincide con el saldo; importa cuando una orden se recupera con retraso,
-- para que una venta posterior no pueda financiar una compra anterior.
create function privado.efectivo_disponible(p_cartera uuid, p_momento timestamptz) returns numeric
language sql stable set search_path = '' as $$
  with saldos as (
    select momento, sum(importe_eur) over (order by momento, id) as saldo
      from public.movimientos_efectivo where cartera_id = p_cartera
  )
  select least(
    (select coalesce(sum(importe_eur), 0) from public.movimientos_efectivo
      where cartera_id = p_cartera and momento <= p_momento),
    (select min(saldo) from saldos where momento > p_momento))
$$;

-- ---------------------------------------------------------------- ejecución de una orden

create function privado.rechazar(p_orden bigint, p_motivo text) returns void
language sql set search_path = '' as $$
  update public.ordenes set estado = 'rechazada', motivo = p_motivo, resuelta_en = now()
   where id = p_orden and estado = 'pendiente'
$$;

create function privado.ejecutar_orden(p_orden bigint, p_momento timestamptz, p_fecha date) returns void
language plpgsql set search_path = '' as $$
declare
  o public.ordenes; a public.activos; cfg public.configuracion; pos public.posiciones;
  v_precio numeric; v_x numeric; v_x_fecha date; v_x_fuente text;
  v_k numeric; v_f numeric; v_q numeric; v_local numeric; v_bruto numeric;
  v_com numeric; v_fxc numeric; v_total numeric; v_objetivo numeric; v_disponible numeric;
  v_x0 numeric; v_ep numeric; v_ed numeric; v_op bigint;
begin
  select * into o from public.ordenes where id = p_orden for update;
  if o.estado <> 'pendiente' then return; end if;
  select * into a from public.activos where id = o.activo_id;
  select * into cfg from public.configuracion;

  select precio into strict v_precio from public.cierres where activo_id = a.id and fecha = p_fecha;
  select t.eur_per_unit, t.fecha, t.fuente into strict v_x, v_x_fecha, v_x_fuente
    from privado.tipo_en(a.divisa, p_fecha) t;

  v_k := cfg.comision;
  v_f := case when a.divisa = 'EUR' then 0 else cfg.coste_cambio end;
  select * into pos from public.posiciones where cartera_id = o.cartera_id and activo_id = a.id;

  if o.lado = 'compra' then
    if o.modo = 'cantidad' then
      v_q := o.cantidad;
      v_bruto := v_q * v_precio * v_x;
      v_com := round(v_bruto * v_k, 2);
      v_fxc := round(v_bruto * v_f, 2);
      v_total := round(v_bruto, 2) + v_com + v_fxc;
    else
      -- El importe incluye comisión y coste de cambio. El redondeo a céntimos puede pasarse en uno:
      -- se baja el objetivo céntimo a céntimo hasta que cabe.
      v_objetivo := o.importe_eur;
      loop
        v_q := trunc(v_objetivo / ((1 + v_k + v_f) * v_precio * v_x), 6);
        if v_q <= 0 then
          perform privado.rechazar(o.id, 'El importe no alcanza para la fracción mínima de una acción (0,000001).');
          return;
        end if;
        v_bruto := v_q * v_precio * v_x;
        v_com := round(v_bruto * v_k, 2);
        v_fxc := round(v_bruto * v_f, 2);
        v_total := round(v_bruto, 2) + v_com + v_fxc;
        exit when v_total <= o.importe_eur;
        v_objetivo := v_objetivo - 0.01;
      end loop;
    end if;
    if round(v_bruto, 2) <= 0 then
      perform privado.rechazar(o.id, 'El valor de la compra no llega a un céntimo.');
      return;
    end if;

    v_disponible := privado.efectivo_disponible(o.cartera_id, p_momento);
    -- En compras por importe se exige el importe completo: la orden no se recorta.
    if greatest(v_total, coalesce(o.importe_eur, 0)) > v_disponible then
      perform privado.rechazar(o.id, format('Efectivo insuficiente: hacían falta %s y había %s.',
        privado.eur_texto(greatest(v_total, coalesce(o.importe_eur, 0))), privado.eur_texto(v_disponible)));
      return;
    end if;

    v_local := v_q * v_precio;
    insert into public.operaciones (cartera_id, activo_id, tipo, fecha_sesion, momento, orden_id, delta_cantidad,
      cantidad, precio_local, divisa, eur_per_unit, tipo_cambio_fecha, tipo_cambio_fuente, importe_local,
      importe_eur, comision_eur, coste_cambio_eur)
    values (o.cartera_id, a.id, 'compra', p_fecha, p_momento, o.id, v_q,
      v_q, v_precio, a.divisa, v_x, v_x_fecha, v_x_fuente, v_local, v_bruto, v_com, v_fxc)
    returning id into v_op;

    insert into public.posiciones (cartera_id, activo_id, cantidad, coste_medio_local, coste_medio_eur)
    values (o.cartera_id, a.id, v_q, v_precio, v_precio * v_x)
    on conflict (cartera_id, activo_id) do update set
      coste_medio_local = (public.posiciones.cantidad * public.posiciones.coste_medio_local
                           + excluded.cantidad * excluded.coste_medio_local)
                          / (public.posiciones.cantidad + excluded.cantidad),
      coste_medio_eur = (public.posiciones.cantidad * public.posiciones.coste_medio_eur
                         + excluded.cantidad * excluded.coste_medio_eur)
                        / (public.posiciones.cantidad + excluded.cantidad),
      cantidad = public.posiciones.cantidad + excluded.cantidad;
    insert into public.movimientos_efectivo (cartera_id, tipo, importe_eur, fecha_sesion, momento, operacion_id)
    select o.cartera_id, m.tipo, m.importe, p_fecha, p_momento, v_op
      from (values ('compra', -round(v_bruto, 2)), ('comision', -v_com), ('coste_cambio', -v_fxc)) m (tipo, importe)
     where m.importe <> 0;
    update public.carteras set efectivo = efectivo - v_total where id = o.cartera_id;

  else
    v_q := case when o.modo = 'todo' then coalesce(pos.cantidad, 0) else o.cantidad end;
    if coalesce(pos.cantidad, 0) <= 0 then
      perform privado.rechazar(o.id, 'No tenías acciones de este valor en el momento del cierre.');
      return;
    end if;
    if v_q > pos.cantidad then
      perform privado.rechazar(o.id, format('Acciones insuficientes: querías vender %s y tenías %s.',
        privado.cantidad_texto(v_q), privado.cantidad_texto(pos.cantidad)));
      return;
    end if;
    v_local := v_q * v_precio;
    v_bruto := v_local * v_x;
    v_com := round(v_bruto * v_k, 2);
    v_fxc := round(v_bruto * v_f, 2);
    v_x0 := pos.coste_medio_eur / pos.coste_medio_local;
    v_ep := v_q * (v_precio - pos.coste_medio_local) * v_x0;
    v_ed := v_q * v_precio * (v_x - v_x0);

    insert into public.operaciones (cartera_id, activo_id, tipo, fecha_sesion, momento, orden_id, delta_cantidad,
      cantidad, precio_local, divisa, eur_per_unit, tipo_cambio_fecha, tipo_cambio_fuente, importe_local,
      importe_eur, comision_eur, coste_cambio_eur, efecto_precio_eur, efecto_divisa_eur)
    values (o.cartera_id, a.id, 'venta', p_fecha, p_momento, o.id, -v_q,
      v_q, v_precio, a.divisa, v_x, v_x_fecha, v_x_fuente, v_local, v_bruto, v_com, v_fxc, v_ep, v_ed)
    returning id into v_op;

    if v_q = pos.cantidad then
      delete from public.posiciones where cartera_id = o.cartera_id and activo_id = a.id;
    else
      update public.posiciones set cantidad = cantidad - v_q
       where cartera_id = o.cartera_id and activo_id = a.id;
    end if;
    insert into public.movimientos_efectivo (cartera_id, tipo, importe_eur, fecha_sesion, momento, operacion_id)
    select o.cartera_id, m.tipo, m.importe, p_fecha, p_momento, v_op
      from (values ('venta', round(v_bruto, 2)), ('comision', -v_com), ('coste_cambio', -v_fxc)) m (tipo, importe)
     where m.importe <> 0;
    update public.carteras set efectivo = efectivo + round(v_bruto, 2) - v_com - v_fxc where id = o.cartera_id;
  end if;

  update public.ordenes set estado = 'ejecutada', resuelta_en = now() where id = o.id;
end $$;

-- ---------------------------------------------------------------- splits y dividendos

create function privado.aplicar_evento(p_evento bigint, p_momento timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  e public.eventos_corporativos; a public.activos; h record; v_nueva numeric;
  v_x numeric; v_x_fecha date; v_x_fuente text; v_bruto numeric; v_op bigint;
begin
  select * into e from public.eventos_corporativos where id = p_evento for update;
  if e.aplicado_en is not null then return; end if;
  select * into a from public.activos where id = e.activo_id;

  -- Titulares justo antes del cierre de esa sesión, según el registro.
  for h in
    select cartera_id, sum(delta_cantidad) as cantidad from public.operaciones
     where activo_id = a.id and (momento < p_momento or (momento = p_momento and tipo = 'split'))
     group by cartera_id having sum(delta_cantidad) > 0 order by cartera_id
  loop
    if e.tipo = 'split' then
      v_nueva := greatest(round(h.cantidad * e.numerador / e.denominador, 6), 0.000001);
      insert into public.operaciones (cartera_id, activo_id, tipo, fecha_sesion, momento, evento_id,
        delta_cantidad, cantidad, divisa)
      values (h.cartera_id, a.id, 'split', e.fecha, p_momento, e.id, v_nueva - h.cantidad, v_nueva, a.divisa);
      -- El coste total no cambia: el coste medio se reparte entre las acciones nuevas.
      update public.posiciones set
        coste_medio_local = coste_medio_local * h.cantidad / v_nueva,
        coste_medio_eur = coste_medio_eur * h.cantidad / v_nueva,
        cantidad = v_nueva
       where cartera_id = h.cartera_id and activo_id = a.id;
    else
      select t.eur_per_unit, t.fecha, t.fuente into strict v_x, v_x_fecha, v_x_fuente
        from privado.tipo_en(a.divisa, e.fecha) t;
      v_bruto := h.cantidad * e.importe_local * v_x;
      insert into public.operaciones (cartera_id, activo_id, tipo, fecha_sesion, momento, evento_id,
        delta_cantidad, cantidad, precio_local, divisa, eur_per_unit, tipo_cambio_fecha, tipo_cambio_fuente,
        importe_local, importe_eur)
      values (h.cartera_id, a.id, 'dividendo', e.fecha, p_momento, e.id, 0, h.cantidad, e.importe_local,
        a.divisa, v_x, v_x_fecha, v_x_fuente, h.cantidad * e.importe_local, v_bruto)
      returning id into v_op;
      if round(v_bruto, 2) > 0 then
        insert into public.movimientos_efectivo (cartera_id, tipo, importe_eur, fecha_sesion, momento, operacion_id)
        values (h.cartera_id, 'dividendo', round(v_bruto, 2), e.fecha, p_momento, v_op);
        update public.carteras set efectivo = efectivo + round(v_bruto, 2) where id = h.cartera_id;
      end if;
    end if;
  end loop;

  if e.tipo = 'split' then
    -- Las órdenes por número de acciones enviadas antes del día del split se expresan en acciones antiguas.
    update public.ordenes set cantidad = greatest(round(cantidad * e.numerador / e.denominador, 6), 0.000001)
     where activo_id = a.id and estado = 'pendiente' and modo = 'cantidad'
       and (enviada_en at time zone 'UTC')::date < e.fecha;
  end if;
  update public.eventos_corporativos set aplicado_en = now() where id = e.id;
end $$;

-- ---------------------------------------------------------------- un cierre de bolsa

create function privado.lote(p jsonb)
returns table (activo_id bigint, fecha date, con_volumen boolean, sig_fecha date, sig_cierre timestamptz, sig_limite timestamptz)
language sql immutable set search_path = '' as $$
  select * from jsonb_to_recordset(p) as x
    (activo_id bigint, fecha date, con_volumen boolean, sig_fecha date, sig_cierre timestamptz, sig_limite timestamptz)
$$;

-- Procesa, en una sola transacción, todo lo que cierra en el mismo instante.
-- p_activos: [{activo_id, fecha, con_volumen, sig_fecha, sig_cierre, sig_limite}]
-- No recibe precios: los lee de `cierres` y `tipos_cambio`. Repetir la llamada no hace nada.
create function public.procesar_cierre(p_momento timestamptz, p_activos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record; o record; v_lote jsonb; v_cad integer; v_ejecutadas integer := 0; v_antes integer;
begin
  select sesiones_caducidad into v_cad from public.configuracion;

  perform 1 from public.activos
    where id in (select (x ->> 'activo_id')::bigint from jsonb_array_elements(p_activos) x)
    order by id for update;
  -- Se descarta lo ya procesado: aquí está la idempotencia de la sesión.
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') into v_lote
    from privado.lote(p_activos) x join public.activos a on a.id = x.activo_id
   where a.procesado_hasta is null or a.procesado_hasta < x.fecha;

  -- Bloqueo de carteras siempre en el mismo orden, para evitar interbloqueos.
  perform 1 from public.carteras c
    where exists (select 1 from public.posiciones p join privado.lote(v_lote) l using (activo_id) where p.cartera_id = c.id)
       or exists (select 1 from public.ordenes q join privado.lote(v_lote) l using (activo_id)
                   where q.cartera_id = c.id and q.estado = 'pendiente')
    order by c.id for update;

  for r in
    select e.id from public.eventos_corporativos e join privado.lote(v_lote) l on l.activo_id = e.activo_id
     where e.aplicado_en is null and e.fecha = l.fecha
     order by (e.tipo = 'dividendo'), e.id
  loop
    perform privado.aplicar_evento(r.id, p_momento);
  end loop;

  select count(*) into v_antes from public.operaciones where tipo in ('compra', 'venta');
  for o in
    select q.id, l.fecha from public.ordenes q join privado.lote(v_lote) l on l.activo_id = q.activo_id
     where q.estado = 'pendiente' and q.fecha_sesion <= l.fecha and l.con_volumen
     order by (q.lado = 'compra'), q.enviada_en, q.id
  loop
    perform privado.ejecutar_orden(o.id, p_momento, o.fecha);
  end loop;
  select count(*) - v_antes into v_ejecutadas from public.operaciones where tipo in ('compra', 'venta');

  -- Sin volumen: pasa a la sesión siguiente, hasta agotar los intentos.
  update public.ordenes q set
    intentos = q.intentos + 1,
    estado = case when q.intentos + 1 >= v_cad then 'caducada' else 'pendiente' end,
    motivo = case when q.intentos + 1 >= v_cad
      then format('Caducada: el valor no negoció en %s sesiones seguidas.', v_cad)
      else 'Sin negociación en la última sesión; pasa a la siguiente.' end,
    resuelta_en = case when q.intentos + 1 >= v_cad then now() end,
    fecha_sesion = case when q.intentos + 1 >= v_cad then q.fecha_sesion else l.sig_fecha end,
    cierre_previsto = case when q.intentos + 1 >= v_cad then q.cierre_previsto else l.sig_cierre end,
    limite_en = case when q.intentos + 1 >= v_cad then q.limite_en else l.sig_limite end
  from privado.lote(v_lote) l
  where l.activo_id = q.activo_id and q.estado = 'pendiente' and q.fecha_sesion <= l.fecha and not l.con_volumen;

  update public.activos a set procesado_hasta = l.fecha from privado.lote(v_lote) l where l.activo_id = a.id;
  return jsonb_build_object('activos', jsonb_array_length(v_lote), 'ejecutadas', v_ejecutadas);
end $$;

-- Un dividendo o split que Yahoo publica cuando la sesión ya estaba procesada.
-- Un split tardío con operaciones posteriores no se aplica solo: necesita revisión.
create function public.aplicar_evento_tardio(p_evento bigint, p_momento timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.eventos_corporativos;
begin
  select * into strict e from public.eventos_corporativos where id = p_evento;
  if e.aplicado_en is not null then return 'ya_aplicado'; end if;
  perform 1 from public.activos where id = e.activo_id for update;
  perform 1 from public.carteras c where exists
    (select 1 from public.operaciones x where x.cartera_id = c.id and x.activo_id = e.activo_id)
    order by c.id for update;
  if e.tipo = 'split' and exists (select 1 from public.operaciones
      where activo_id = e.activo_id and tipo in ('compra', 'venta') and momento >= p_momento)
     and exists (select 1 from public.operaciones where activo_id = e.activo_id and momento < p_momento
                  group by cartera_id having sum(delta_cantidad) > 0) then
    return 'requiere_revision';
  end if;
  perform privado.aplicar_evento(p_evento, p_momento);
  return 'aplicado';
end $$;

-- Órdenes atrapadas en un valor que dejó de cotizar: sin ningún dato tras varias sesiones.
create function public.caducar_sin_datos(p_activo bigint, p_hasta date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  update public.ordenes set estado = 'caducada', resuelta_en = now(),
    motivo = 'Caducada: el proveedor no da precios de este valor desde hace varias sesiones.'
   where activo_id = p_activo and estado = 'pendiente' and fecha_sesion <= p_hasta;
  get diagnostics v = row_count;
  return v;
end $$;

-- ---------------------------------------------------------------- valoración diaria

-- Valora todas las carteras en una fecha a partir del registro, no del estado actual.
-- Así sirve igual para la noche de hoy que para rehacer un día provisional.
create function public.valorar_dia(p_fecha date, p_incompletos bigint[] default '{}') returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  with tenencias as (
    select o.cartera_id, o.activo_id, sum(o.delta_cantidad) as cantidad
      from public.operaciones o where o.fecha_sesion <= p_fecha
     group by 1, 2 having sum(o.delta_cantidad) > 0
  ), valor as (
    select t.cartera_id, sum(t.cantidad * p.precio * p.eur_per_unit) as eur,
           bool_or(p.precio is null or t.activo_id = any (p_incompletos)) as provisional
      from tenencias t left join lateral privado.precio_en(t.activo_id, p_fecha) p on true
     group by 1
  ), caja as (
    select cartera_id, sum(importe_eur) as eur from public.movimientos_efectivo
     where fecha_sesion <= p_fecha group by 1
  )
  insert into public.valoraciones (cartera_id, fecha, efectivo, valor_posiciones, total, provisional)
  select c.id, p_fecha, caja.eur, coalesce(v.eur, 0), caja.eur + coalesce(v.eur, 0), coalesce(v.provisional, false)
    from public.carteras c join caja on caja.cartera_id = c.id left join valor v on v.cartera_id = c.id
   where c.fecha_base <= p_fecha
  on conflict (cartera_id, fecha) do update set
    efectivo = excluded.efectivo, valor_posiciones = excluded.valor_posiciones, total = excluded.total,
    provisional = excluded.provisional, actualizado_en = now();
  get diagnostics v = row_count;
  return v;
end $$;

-- ---------------------------------------------------------------- reconstrucción desde el registro

create function privado.reconstruir_posiciones(p_cartera uuid)
returns table (activo_id bigint, cantidad numeric, coste_medio_local numeric, coste_medio_eur numeric)
language plpgsql stable set search_path = '' as $$
declare o public.operaciones; v_activo bigint; q numeric := 0; cl numeric; ce numeric; n numeric;
begin
  for v_activo in select distinct x.activo_id from public.operaciones x where x.cartera_id = p_cartera order by 1 loop
    q := 0; cl := null; ce := null;
    for o in
      select * from public.operaciones x where x.cartera_id = p_cartera and x.activo_id = v_activo
       order by x.momento, array_position(array['split', 'dividendo', 'venta', 'compra'], x.tipo), x.id
    loop
      if o.tipo = 'compra' then
        cl := (q * coalesce(cl, 0) + o.cantidad * o.precio_local) / (q + o.cantidad);
        ce := (q * coalesce(ce, 0) + o.cantidad * o.precio_local * o.eur_per_unit) / (q + o.cantidad);
        q := q + o.cantidad;
      elsif o.tipo = 'venta' then
        q := q - o.cantidad;
      elsif o.tipo = 'split' then
        n := q + o.delta_cantidad;
        cl := cl * q / n; ce := ce * q / n; q := n;
      end if;
    end loop;
    if q > 0 then
      activo_id := v_activo; cantidad := q; coste_medio_local := cl; coste_medio_eur := ce;
      return next;
    end if;
  end loop;
end $$;

-- Compara el estado guardado con el reconstruido. Devuelve una fila por discrepancia; lo normal es ninguna.
create function public.verificar_integridad() returns table (cartera_id uuid, detalle text)
language sql stable security definer set search_path = '' as $$
  select c.id, format('Efectivo guardado %s, según el registro %s', c.efectivo, m.total)
    from public.carteras c
    left join lateral (select coalesce(sum(importe_eur), 0) as total from public.movimientos_efectivo x
                        where x.cartera_id = c.id) m on true
   where c.efectivo <> m.total
  union all
  select c.id, format('Posición en el activo %s: guardada %s, según el registro %s',
                      coalesce(p.activo_id, r.activo_id), p.cantidad, r.cantidad)
    from public.carteras c
    cross join lateral (
      select * from (select * from public.posiciones y where y.cartera_id = c.id) p1
        full join privado.reconstruir_posiciones(c.id) r1 using (activo_id)) j
    left join public.posiciones p on p.cartera_id = c.id and p.activo_id = j.activo_id
    left join lateral (select * from privado.reconstruir_posiciones(c.id) z where z.activo_id = j.activo_id) r on true
   where p.cantidad is distinct from r.cantidad
      or abs(p.coste_medio_local - r.coste_medio_local) > 1e-9 * r.coste_medio_local
      or abs(p.coste_medio_eur - r.coste_medio_eur) > 1e-9 * r.coste_medio_eur
$$;

-- ---------------------------------------------------------------- alta, órdenes e invitaciones

create function public.comprobar_codigo(p_codigo text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invitaciones
    where codigo = upper(btrim(p_codigo)) and revocada_en is null and caduca_en > privado.ahora() and usos < usos_max)
$$;

create function public.alta_usuario(p_usuario uuid, p_nombre text, p_codigo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_cartera uuid; v_capital numeric; v_base date := (privado.ahora() at time zone 'UTC')::date - 1;
begin
  -- La cartera se crea una sola vez por usuario, aunque se repita la llamada.
  select id into v_cartera from public.carteras where usuario_id = p_usuario;
  if found then return v_cartera; end if;

  update public.invitaciones set usos = usos + 1
   where codigo = upper(btrim(p_codigo)) and revocada_en is null and caduca_en > privado.ahora() and usos < usos_max;
  if not found then raise exception 'codigo_invalido' using errcode = 'P0001'; end if;

  select capital_inicial into v_capital from public.configuracion;
  insert into public.perfiles (id, nombre) values (p_usuario, btrim(p_nombre));
  insert into public.carteras (usuario_id, efectivo, fecha_base) values (p_usuario, v_capital, v_base)
    returning id into v_cartera;
  insert into public.movimientos_efectivo (cartera_id, tipo, importe_eur, fecha_sesion, momento)
    values (v_cartera, 'aportacion_inicial', v_capital, v_base, privado.ahora());
  insert into public.valoraciones (cartera_id, fecha, efectivo, valor_posiciones, total)
    values (v_cartera, v_base, v_capital, 0, v_capital);
  return v_cartera;
end $$;

-- El servidor calcula la sesión con el calendario de la bolsa; aquí se vuelve a comprobar el límite.
create function public.crear_orden(
  p_usuario uuid, p_activo bigint, p_lado text, p_modo text, p_importe numeric, p_cantidad numeric,
  p_fecha_sesion date, p_cierre timestamptz, p_limite timestamptz, p_clave uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_cartera uuid; v_id bigint;
begin
  perform 1 from public.activos where id = p_activo for update;
  if not found then raise exception 'activo_desconocido' using errcode = 'P0001'; end if;
  select id into v_cartera from public.carteras where usuario_id = p_usuario for update;
  if not found then raise exception 'sin_cartera' using errcode = 'P0001'; end if;
  select id into v_id from public.ordenes where cartera_id = v_cartera and clave = p_clave;
  if found then return v_id; end if;
  if privado.ahora() >= p_limite then raise exception 'limite_pasado' using errcode = 'P0001'; end if;
  if (select count(*) from public.ordenes where cartera_id = v_cartera and estado = 'pendiente') >= 50 then
    raise exception 'demasiadas_ordenes' using errcode = 'P0001';
  end if;

  -- Si nadie tenía ni esperaba este activo, se empieza a seguir desde la sesión prevista.
  update public.activos a set procesado_hasta = p_fecha_sesion - 1
   where a.id = p_activo
     and not exists (select 1 from public.posiciones where activo_id = a.id)
     and not exists (select 1 from public.ordenes where activo_id = a.id and estado = 'pendiente')
     and a.ticker <> (select ticker_indice from public.configuracion);

  insert into public.ordenes (cartera_id, activo_id, lado, modo, importe_eur, cantidad,
                              fecha_sesion, cierre_previsto, limite_en, clave, enviada_en)
  values (v_cartera, p_activo, p_lado, p_modo, p_importe, p_cantidad, p_fecha_sesion, p_cierre, p_limite, p_clave,
          privado.ahora())
  returning id into v_id;
  return v_id;
end $$;

create function public.activo_para_orden(p_activo bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', id, 'ticker', ticker, 'bolsa', bolsa, 'validado_en', validado_en)
    from public.activos where id = p_activo
$$;

-- usuario
create function public.cancelar_orden(p_orden bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ordenes;
begin
  select q.* into o from public.ordenes q join public.carteras c on c.id = q.cartera_id
   where q.id = p_orden and c.usuario_id = (select auth.uid()) for update of q;
  if not found then return 'no_encontrada'; end if;
  if o.estado <> 'pendiente' then return 'ya_resuelta'; end if;
  if privado.ahora() >= o.limite_en then return 'limite_pasado'; end if;
  update public.ordenes set estado = 'cancelada', motivo = 'Cancelada por ti.', resuelta_en = privado.ahora() where id = o.id;
  return 'cancelada';
end $$;

create function privado.codigo_aleatorio() returns text
language sql volatile set search_path = '' as $$
  -- 50 bits aleatorios de gen_random_uuid(), evitando los bytes con bits fijos (6 y 8).
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', 1 + get_byte(b.v, i) % 32, 1), '' order by i)
    from (select uuid_send(gen_random_uuid()) as v) b, unnest(array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12]) i
$$;

-- usuario (administrador)
create function public.crear_invitacion(p_usos integer, p_dias integer) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if not privado.es_admin() then raise exception 'no_autorizado' using errcode = '42501'; end if;
  insert into public.invitaciones (codigo, usos_max, caduca_en, creada_por)
  values (privado.codigo_aleatorio(), p_usos, privado.ahora() + make_interval(days => least(greatest(p_dias, 1), 365)),
          (select auth.uid()))
  returning codigo into v;
  return v;
end $$;

-- usuario (administrador)
create function public.revocar_invitacion(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_admin() then raise exception 'no_autorizado' using errcode = '42501'; end if;
  update public.invitaciones set revocada_en = privado.ahora() where id = p_id and revocada_en is null;
end $$;

-- Para el primer código, antes de que exista ningún administrador. Se llama desde el editor SQL de Supabase.
create function privado.primera_invitacion() returns text
language sql volatile set search_path = '' as $$
  insert into public.invitaciones (codigo, usos_max, caduca_en)
  values (privado.codigo_aleatorio(), 1, privado.ahora() + interval '7 days') returning codigo
$$;

create function privado.nombrar_admin(p_email text) returns text
language plpgsql set search_path = '' as $$
declare v text;
begin
  update public.perfiles p set es_admin = true from auth.users u
   where u.id = p.id and lower(u.email) = lower(btrim(p_email)) returning p.nombre into v;
  if v is null then raise exception 'No hay ningún participante con ese email. Regístrate antes en la web.'; end if;
  return v || ' ya es administrador';
end $$;

create function public.consumir_limite(p_clave text, p_max integer, p_segundos integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v integer; v_ventana timestamptz := to_timestamp(floor(extract(epoch from now()) / p_segundos) * p_segundos);
begin
  insert into public.limites_uso (clave, ventana) values (p_clave, v_ventana)
  on conflict (clave, ventana) do update set cuenta = public.limites_uso.cuenta + 1
  returning cuenta into v;
  return v <= p_max;
end $$;

-- ---------------------------------------------------------------- soporte del proceso nocturno

create function public.iniciar_ejecucion(p_origen text, p_usuario uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  -- Una ejecución sin señales de vida en 6 minutos (la función dura 5 como máximo) se da por muerta.
  update public.ejecuciones set estado = 'fallida', terminada_en = now(),
    resumen = resumen || '{"error": "Interrumpida sin terminar"}'::jsonb
   where estado = 'en_curso' and latido_en < now() - interval '6 minutes';
  delete from public.limites_uso where ventana < now() - interval '2 days';
  insert into public.ejecuciones (origen, lanzada_por) values (p_origen, p_usuario)
  on conflict (estado) where estado = 'en_curso' do nothing returning id into v;
  return v;
end $$;

create function public.terminar_ejecucion(p_id bigint, p_estado text, p_resumen jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.ejecuciones set estado = p_estado, resumen = p_resumen, terminada_en = now(), latido_en = now()
   where id = p_id and estado = 'en_curso'
$$;

create function public.latido(p_id bigint) returns void
language sql security definer set search_path = '' as $$
  update public.ejecuciones set latido_en = now() where id = p_id and estado = 'en_curso'
$$;

create function public.registrar_incidencia(
  p_ejecucion bigint, p_gravedad text, p_codigo text, p_ticker text, p_mensaje text) returns void
language sql security definer set search_path = '' as $$
  insert into public.incidencias (ejecucion_id, gravedad, codigo, ticker, mensaje)
  values (p_ejecucion, p_gravedad, p_codigo, p_ticker, left(p_mensaje, 500))
$$;

create function public.guardar_activo(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint; a public.activos;
begin
  select * into a from public.activos where ticker = p ->> 'ticker';
  -- La divisa de un activo ya usado no puede cambiar sin revisión: descuadraría el coste medio.
  if found and a.divisa <> p ->> 'divisa' and exists (select 1 from public.operaciones where activo_id = a.id) then
    raise exception 'divisa_cambiada' using errcode = 'P0001';
  end if;
  insert into public.activos as x (ticker, nombre, tipo, bolsa, bolsa_nombre, pais, region, divisa,
    divisa_cotizacion, unidades_por_divisa, zona_horaria, cierre_visto, cierre_visto_fecha)
  values (p ->> 'ticker', p ->> 'nombre', p ->> 'tipo', p ->> 'bolsa', p ->> 'bolsa_nombre', p ->> 'pais',
    p ->> 'region', p ->> 'divisa', p ->> 'divisa_cotizacion', (p ->> 'unidades_por_divisa')::numeric,
    p ->> 'zona_horaria', (p ->> 'cierre_visto')::numeric, (p ->> 'cierre_visto_fecha')::date)
  on conflict (ticker) do update set nombre = excluded.nombre, divisa = excluded.divisa,
    divisa_cotizacion = excluded.divisa_cotizacion, unidades_por_divisa = excluded.unidades_por_divisa,
    cierre_visto = excluded.cierre_visto, cierre_visto_fecha = excluded.cierre_visto_fecha, validado_en = now()
  returning id into v;
  return v;
end $$;

-- Empieza a seguir el índice desde antes de la primera cartera.
create function public.seguir_indice(p_activo bigint) returns void
language sql security definer set search_path = '' as $$
  update public.activos set procesado_hasta =
    coalesce((select min(fecha_base) from public.carteras), (privado.ahora() at time zone 'UTC')::date - 1) - 10
   where id = p_activo and procesado_hasta is null
$$;

-- Guarda datos de mercado. Un cierre ya procesado no se reescribe.
create function public.guardar_mercado(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cierres as c (activo_id, fecha, precio, volumen, fuente)
  select x.activo_id, x.fecha, x.precio, x.volumen, x.fuente
    from jsonb_to_recordset(coalesce(p -> 'cierres', '[]')) as x
      (activo_id bigint, fecha date, precio numeric, volumen numeric, fuente text)
  on conflict (activo_id, fecha) do update set precio = excluded.precio, volumen = excluded.volumen,
      fuente = excluded.fuente, descargado_en = now()
   where excluded.fecha > coalesce((select a.procesado_hasta from public.activos a where a.id = c.activo_id), '-infinity');

  insert into public.tipos_cambio (divisa, fecha, eur_per_unit, fuente)
  select x.divisa, x.fecha, x.eur_per_unit, x.fuente
    from jsonb_to_recordset(coalesce(p -> 'tipos', '[]')) as x
      (divisa text, fecha date, eur_per_unit numeric, fuente text)
  on conflict do nothing;

  insert into public.eventos_corporativos (activo_id, fecha, tipo, numerador, denominador, importe_local, fuente)
  select x.activo_id, x.fecha, x.tipo, x.numerador, x.denominador, x.importe_local, x.fuente
    from jsonb_to_recordset(coalesce(p -> 'eventos', '[]')) as x
      (activo_id bigint, fecha date, tipo text, numerador numeric, denominador numeric, importe_local numeric, fuente text)
  on conflict do nothing;
end $$;

create function public.ultimo_tipo(p_divisa text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('eurPorUnidad', eur_per_unit::text, 'fecha', fecha, 'fuente', fuente)
    from public.tipos_cambio where divisa = p_divisa order by fecha desc limit 1
$$;

-- Lo que el proceso necesita saber para continuar donde se quedó.
create function public.estado_proceso() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ticker_indice', (select ticker_indice from public.configuracion),
    'activos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'ticker', a.ticker, 'bolsa', a.bolsa, 'divisa', a.divisa,
        'unidades_por_divisa', a.unidades_por_divisa::text, 'zona_horaria', a.zona_horaria,
        'procesado_hasta', a.procesado_hasta,
        'ultimo_cierre', coalesce((select jsonb_build_object('fecha', c.fecha, 'precio', c.precio::text)
            from public.cierres c where c.activo_id = a.id and c.fecha <= a.procesado_hasta
            order by c.fecha desc limit 1),
          jsonb_build_object('fecha', a.cierre_visto_fecha, 'precio', a.cierre_visto::text)),
        'eventos', coalesce((select jsonb_agg(jsonb_build_object('fecha', e.fecha, 'tipo', e.tipo,
                                                  'aplicado', e.aplicado_en is not null))
            from public.eventos_corporativos e where e.activo_id = a.id and e.fecha > (privado.ahora() at time zone 'UTC')::date - 120), '[]'))
        order by a.id)
      from public.activos a
     where a.procesado_hasta is not null and (
       a.ticker = (select ticker_indice from public.configuracion)
       or exists (select 1 from public.posiciones p where p.activo_id = a.id)
       or exists (select 1 from public.ordenes o where o.activo_id = a.id and o.estado = 'pendiente'))), '[]'),
    'primera_base', (select min(fecha_base) from public.carteras),
    'ultima_valorada', (select max(fecha) from public.valoraciones v
        where not exists (select 1 from public.carteras c where c.id = v.cartera_id and c.fecha_base = v.fecha)),
    'primera_provisional', (select min(fecha) from public.valoraciones where provisional))
$$;

create function public.eventos_atrasados() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'activo_id', a.id, 'ticker', a.ticker, 'bolsa', a.bolsa,
           'tipo', e.tipo, 'fecha', e.fecha) order by e.fecha, e.id), '[]')
    from public.eventos_corporativos e join public.activos a on a.id = e.activo_id
   where e.aplicado_en is null and e.fecha <= a.procesado_hasta
$$;
