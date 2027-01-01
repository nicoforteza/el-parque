-- El Parqué · órdenes limitadas
-- El participante fija un precio y la orden sigue activa hasta que se alcanza o la cancela. La orden al cierre no cambia.
--   · Compra: se cumple si el mínimo baja hasta el límite, y paga el límite o la apertura si es más barata. Venta, al revés.
--   · El día en que se envía (o se cancela) solo cuentan los precios posteriores al envío y anteriores a la cancelación,
--     con tramos de 5 minutos (el de la cancelación, entero). Los demás días, la apertura, el mínimo y el máximo de la sesión.
--   · Se anota en el cierre de la sesión en que se cumple, como todo lo demás: así el registro sigue teniendo un solo orden.
-- Aplicar ANTES de publicar la versión de la web que las usa; la versión anterior sigue funcionando con esta migración.

alter table public.cierres
  add column apertura numeric, add column minimo numeric, add column maximo numeric,
  add constraint cierres_rango check (
    (apertura is null and minimo is null and maximo is null)
    or (apertura is not null and minimo is not null and maximo is not null
        and minimo > 0 and minimo <= least(apertura, precio) and maximo >= greatest(apertura, precio)));

alter table public.ordenes
  add column precio_limite numeric,            -- en la divisa principal del activo (libras, no peniques)
  add column apertura_prevista timestamptz,    -- de la sesión `fecha_sesion`
  add column cancelar_en timestamptz,          -- cancelación pedida cuando el precio ya podía haberse alcanzado
  add constraint ordenes_limitada check (
    (precio_limite is null and apertura_prevista is null and cancelar_en is null)
    or (precio_limite is not null and precio_limite > 0 and apertura_prevista is not null));

create table public.tramos_intradia (
  activo_id bigint not null references public.activos (id),
  fecha date not null,
  inicio timestamptz not null,
  fin timestamptz not null,
  apertura numeric not null,
  minimo numeric not null check (minimo > 0),
  maximo numeric not null,
  primary key (activo_id, inicio),
  check (fin > inicio and minimo <= apertura and maximo >= apertura)
);
create index tramos_intradia_sesion on public.tramos_intradia (activo_id, fecha);
-- Solo la usa el motor: sin política, nadie la lee.
alter table public.tramos_intradia enable row level security;
revoke all on public.tramos_intradia from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- ¿se ha alcanzado el precio?

-- ¿La orden solo estuvo activa durante una parte de la sesión?
create function privado.ventana_parcial(p_enviada timestamptz, p_cancelada timestamptz, p_apertura timestamptz, p_cierre timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select p_enviada > p_apertura or coalesce(p_cancelada < p_cierre, false)
$$;

-- Precio al que se cumple una orden limitada en una sesión, o null si no se cumple.
create function privado.precio_alcanzado(p_orden bigint, p_fecha date, p_apertura timestamptz, p_cierre timestamptz) returns numeric
language plpgsql stable set search_path = '' as $$
declare
  o public.ordenes; c public.cierres; v_precio numeric; v_compra boolean;
  v_apertura numeric; v_minimo numeric; v_maximo numeric;
begin
  select * into strict o from public.ordenes where id = p_orden;
  select * into strict c from public.cierres where activo_id = o.activo_id and fecha = p_fecha;
  v_compra := o.lado = 'compra';
  -- Sin un rango fiable del día solo se sabe que se negoció al precio de cierre.
  v_apertura := coalesce(c.apertura, c.precio);
  v_minimo := coalesce(c.minimo, c.precio);
  v_maximo := coalesce(c.maximo, c.precio);

  if not privado.ventana_parcial(o.enviada_en, o.cancelar_en, coalesce(p_apertura, o.apertura_prevista), p_cierre) then
    return case when v_compra and v_minimo <= o.precio_limite then least(o.precio_limite, v_apertura)
                when not v_compra and v_maximo >= o.precio_limite then greatest(o.precio_limite, v_apertura) end;
  end if;

  if not exists (select 1 from public.tramos_intradia where activo_id = o.activo_id and fecha = p_fecha) then
    return null;
  end if;
  -- Los tramos se contrastan con el rango del día: uno que se sale es un error de datos y no cuenta. Sin rango fiable
  -- (c.minimo nulo) no cuenta ninguno y solo queda el cierre. El tramo en que se cancela sí cuenta: no se sabe en qué
  -- minuto se tocó el precio, y cancelar no puede servir para deshacer una orden que ya se había cumplido.
  select case when v_compra then least(o.precio_limite, greatest(t.apertura, c.minimo))
              else greatest(o.precio_limite, least(t.apertura, c.maximo)) end
    into v_precio
    from public.tramos_intradia t
   where t.activo_id = o.activo_id and t.fecha = p_fecha
     and t.inicio >= o.enviada_en and (o.cancelar_en is null or t.inicio < o.cancelar_en)
     and t.minimo >= c.minimo * 0.99 and t.maximo <= c.maximo * 1.01
     and case when v_compra then c.minimo <= o.precio_limite else c.maximo >= o.precio_limite end
     and case when v_compra then t.minimo <= o.precio_limite else t.maximo >= o.precio_limite end
   order by t.inicio limit 1;
  if found then return v_precio; end if;

  -- El cierre también es posterior al envío. No cuenta si se canceló antes, ni si se envió pasado el límite de una bolsa
  -- cuyas medias sesiones no conocemos: ese día pudo cerrar antes de que llegara la orden.
  if (o.cancelar_en is null or o.cancelar_en >= p_cierre) and o.enviada_en < o.limite_en
     and (case when v_compra then c.precio <= o.precio_limite else c.precio >= o.precio_limite end) then
    return c.precio;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- el motor, con precio límite

-- Igual que antes, pero admite el precio: null significa el cierre de la sesión.
drop function privado.ejecutar_orden(bigint, timestamptz, date);
create function privado.ejecutar_orden(p_orden bigint, p_momento timestamptz, p_fecha date, p_precio numeric) returns void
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

  if p_precio is null then
    select precio into strict v_precio from public.cierres where activo_id = a.id and fecha = p_fecha;
  else
    v_precio := p_precio;
  end if;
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

create or replace function privado.aplicar_evento(p_evento bigint, p_momento timestamptz) returns void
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
    -- Las órdenes enviadas antes del split hablan de acciones antiguas: se convierten cantidad y precio límite.
    -- De una limitada se sabe a qué hora abrió la sesión del split; del resto, se mira el día.
    update public.ordenes set
      -- greatest() ignora los nulos: sin estos case, una orden al cierre acabaría con precio límite.
      cantidad = case when modo = 'cantidad' then greatest(round(cantidad * e.numerador / e.denominador, 6), 0.000001) end,
      precio_limite = case when precio_limite is not null
        then greatest(round(precio_limite * e.denominador / e.numerador, 6), 0.000001) end
     where activo_id = a.id and estado = 'pendiente' and (modo = 'cantidad' or precio_limite is not null)
       and case when precio_limite is not null and fecha_sesion = e.fecha then enviada_en < apertura_prevista
                else (enviada_en at time zone 'UTC')::date < e.fecha end;
  end if;
  update public.eventos_corporativos set aplicado_en = now() where id = e.id;
end $$;

drop function privado.lote(jsonb);
create function privado.lote(p jsonb)
returns table (activo_id bigint, fecha date, con_volumen boolean, sig_fecha date, sig_cierre timestamptz, sig_limite timestamptz,
               apertura timestamptz, sig_apertura timestamptz)
language sql immutable set search_path = '' as $$
  select * from jsonb_to_recordset(p) as x
    (activo_id bigint, fecha date, con_volumen boolean, sig_fecha date, sig_cierre timestamptz, sig_limite timestamptz,
     apertura timestamptz, sig_apertura timestamptz)
$$;

-- p_activos: [{activo_id, fecha, con_volumen, sig_fecha, sig_cierre, sig_limite, apertura, sig_apertura}]
create or replace function public.procesar_cierre(p_momento timestamptz, p_activos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record; o record; v_precio numeric; v_lote jsonb; v_cad integer; v_ejecutadas integer := 0; v_antes integer;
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
    select q.id, l.fecha, l.apertura, q.precio_limite is not null as limitada from public.ordenes q join privado.lote(v_lote) l on l.activo_id = q.activo_id
     where q.estado = 'pendiente' and q.fecha_sesion <= l.fecha and l.con_volumen
     order by (q.lado = 'compra'), q.enviada_en, q.id
  loop
    if o.limitada then
      v_precio := privado.precio_alcanzado(o.id, o.fecha, o.apertura, p_momento);
      continue when v_precio is null;
    else
      v_precio := null;
    end if;
    perform privado.ejecutar_orden(o.id, p_momento, o.fecha, v_precio);
  end loop;
  select count(*) - v_antes into v_ejecutadas from public.operaciones where tipo in ('compra', 'venta');

  -- Las limitadas que no se han cumplido siguen activas, salvo que su dueño las cancelara antes de la sesión siguiente.
  update public.ordenes q set estado = 'cancelada', motivo = 'Cancelada por ti.', resuelta_en = now()
    from privado.lote(v_lote) l
   where l.activo_id = q.activo_id and q.estado = 'pendiente' and q.precio_limite is not null
     and q.fecha_sesion <= l.fecha and q.cancelar_en <= coalesce(l.sig_apertura, p_momento);
  update public.ordenes q set
    motivo = case when l.con_volumen
        and privado.ventana_parcial(q.enviada_en, q.cancelar_en, coalesce(l.apertura, q.apertura_prevista), p_momento)
        and not exists (select 1 from public.tramos_intradia t where t.activo_id = q.activo_id and t.fecha = l.fecha)
      then 'Faltan los precios del día en que la enviaste; cuenta desde la sesión siguiente.' end,
    fecha_sesion = l.sig_fecha, cierre_previsto = l.sig_cierre, limite_en = l.sig_limite, apertura_prevista = coalesce(l.sig_apertura, q.apertura_prevista)
    from privado.lote(v_lote) l
   where l.activo_id = q.activo_id and q.estado = 'pendiente' and q.precio_limite is not null and q.fecha_sesion <= l.fecha;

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
  where l.activo_id = q.activo_id and q.estado = 'pendiente' and q.fecha_sesion <= l.fecha and not l.con_volumen
    and q.precio_limite is null;

  update public.activos a set procesado_hasta = l.fecha from privado.lote(v_lote) l where l.activo_id = a.id;
  return jsonb_build_object('activos', jsonb_array_length(v_lote), 'ejecutadas', v_ejecutadas);
end $$;

create or replace function public.caducar_sin_datos(p_activo bigint, p_hasta date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  update public.ordenes set resuelta_en = now(),
    estado = case when cancelar_en is null then 'caducada' else 'cancelada' end,
    motivo = case when cancelar_en is null
      then 'Caducada: el proveedor no da precios de este valor desde hace varias sesiones.' else 'Cancelada por ti.' end
   where activo_id = p_activo and estado = 'pendiente' and fecha_sesion <= p_hasta;
  get diagnostics v = row_count;
  return v;
end $$;

-- ---------------------------------------------------------------- enviar y cancelar

drop function public.crear_orden(uuid, bigint, text, text, numeric, numeric, date, timestamptz, timestamptz, uuid);
create function public.crear_orden(
  p_usuario uuid, p_activo bigint, p_lado text, p_modo text, p_importe numeric, p_cantidad numeric,
  p_fecha_sesion date, p_cierre timestamptz, p_limite timestamptz, p_clave uuid,
  p_precio_limite numeric default null, p_apertura timestamptz default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_cartera uuid; v_id bigint;
begin
  perform 1 from public.activos where id = p_activo for update;
  if not found then raise exception 'activo_desconocido' using errcode = 'P0001'; end if;
  select id into v_cartera from public.carteras where usuario_id = p_usuario for update;
  if not found then raise exception 'sin_cartera' using errcode = 'P0001'; end if;
  select id into v_id from public.ordenes where cartera_id = v_cartera and clave = p_clave;
  if found then return v_id; end if;
  -- Una limitada se admite hasta el cierre: solo contarán los precios posteriores a su envío.
  if privado.ahora() >= (case when p_precio_limite is null then p_limite else p_cierre end) then raise exception 'limite_pasado' using errcode = 'P0001'; end if;
  if (select count(*) from public.ordenes where cartera_id = v_cartera and estado = 'pendiente') >= 50 then
    raise exception 'demasiadas_ordenes' using errcode = 'P0001';
  end if;

  -- Si nadie tenía ni esperaba este activo, se empieza a seguir desde la sesión prevista. También si solo lo esperaba una
  -- orden para una sesión posterior: la de esta orden aún no ha cerrado, así que no puede estar procesada de verdad.
  update public.activos a set procesado_hasta = p_fecha_sesion - 1
   where a.id = p_activo
     and (a.procesado_hasta >= p_fecha_sesion
       or (not exists (select 1 from public.posiciones where activo_id = a.id)
         and not exists (select 1 from public.ordenes where activo_id = a.id and estado = 'pendiente')));

  insert into public.ordenes (cartera_id, activo_id, lado, modo, importe_eur, cantidad,
                              fecha_sesion, cierre_previsto, limite_en, clave, enviada_en,
                              precio_limite, apertura_prevista)
  values (v_cartera, p_activo, p_lado, p_modo, p_importe, p_cantidad, p_fecha_sesion, p_cierre, p_limite, p_clave,
          privado.ahora(), p_precio_limite, case when p_precio_limite is not null then p_apertura end)
  returning id into v_id;
  return v_id;
end $$;

-- usuario
create or replace function public.cancelar_orden(p_orden bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ordenes;
begin
  select q.* into o from public.ordenes q join public.carteras c on c.id = q.cartera_id
   where q.id = p_orden and c.usuario_id = (select auth.uid()) for update of q;
  if not found then return 'no_encontrada'; end if;
  if o.estado <> 'pendiente' then return 'ya_resuelta'; end if;
  if o.precio_limite is null then
    if privado.ahora() >= o.limite_en then return 'limite_pasado'; end if;
  elsif o.cancelar_en is not null then
    return 'cancelacion_pedida';
  elsif privado.ahora() >= o.apertura_prevista and (privado.ahora() >= o.cierre_previsto
     or date_bin('5 minutes', privado.ahora(), o.apertura_prevista) >= o.enviada_en) then
    -- La bolsa ha abierto y ya ha empezado algún tramo de 5 minutos posterior al envío.
    -- El precio ha podido alcanzarse ya, y eso no se sabe hasta la noche: se anota la hora y decide el proceso.
    update public.ordenes set cancelar_en = privado.ahora() where id = o.id;
    return 'cancelacion_pedida';
  end if;
  update public.ordenes set estado = 'cancelada', motivo = 'Cancelada por ti.', resuelta_en = privado.ahora() where id = o.id;
  return 'cancelada';
end $$;

-- ---------------------------------------------------------------- datos de mercado y lecturas

create or replace function public.guardar_mercado(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cierres as c (activo_id, fecha, precio, volumen, fuente, apertura, minimo, maximo)
  select x.activo_id, x.fecha, x.precio, x.volumen, x.fuente, x.apertura, x.minimo, x.maximo
    from jsonb_to_recordset(coalesce(p -> 'cierres', '[]')) as x
      (activo_id bigint, fecha date, precio numeric, volumen numeric, fuente text,
       apertura numeric, minimo numeric, maximo numeric)
  on conflict (activo_id, fecha) do update set precio = excluded.precio, volumen = excluded.volumen,
      fuente = excluded.fuente, apertura = excluded.apertura, minimo = excluded.minimo, maximo = excluded.maximo,
      descargado_en = now()
   where excluded.fecha > coalesce((select a.procesado_hasta from public.activos a where a.id = c.activo_id), '-infinity');

  -- Precios de 5 minutos: solo de los días en que hacen falta, y se borran a los 90.
  insert into public.tramos_intradia (activo_id, fecha, inicio, fin, apertura, minimo, maximo)
  select x.activo_id, x.fecha, x.inicio, x.fin, x.apertura, x.minimo, x.maximo
    from jsonb_to_recordset(coalesce(p -> 'tramos', '[]')) as x
      (activo_id bigint, fecha date, inicio timestamptz, fin timestamptz, apertura numeric, minimo numeric, maximo numeric)
  on conflict do nothing;
  delete from public.tramos_intradia where fin < privado.ahora() - interval '90 days';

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

create or replace function public.estado_proceso() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'activos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'ticker', a.ticker, 'bolsa', a.bolsa, 'divisa', a.divisa,
        'unidades_por_divisa', a.unidades_por_divisa::text, 'zona_horaria', a.zona_horaria,
        'procesado_hasta', a.procesado_hasta,
        'ultimo_cierre', coalesce((select jsonb_build_object('fecha', c.fecha, 'precio', c.precio::text)
            from public.cierres c where c.activo_id = a.id and c.fecha <= a.procesado_hasta
            order by c.fecha desc limit 1),
          jsonb_build_object('fecha', a.cierre_visto_fecha, 'precio', a.cierre_visto::text)),
        'limitadas', coalesce((select jsonb_agg(jsonb_build_object('fecha_sesion', q.fecha_sesion,
                                  'enviada_en', q.enviada_en, 'cancelar_en', q.cancelar_en) order by q.id)
            from public.ordenes q where q.activo_id = a.id and q.estado = 'pendiente' and q.precio_limite is not null), '[]'),
        'eventos', coalesce((select jsonb_agg(jsonb_build_object('fecha', e.fecha, 'tipo', e.tipo,
                                                  'aplicado', e.aplicado_en is not null))
            from public.eventos_corporativos e where e.activo_id = a.id and e.fecha > (privado.ahora() at time zone 'UTC')::date - 120), '[]'))
        order by a.id)
      from public.activos a
     where a.procesado_hasta is not null and (
       exists (select 1 from public.posiciones p where p.activo_id = a.id)
       or exists (select 1 from public.ordenes o where o.activo_id = a.id and o.estado = 'pendiente'))), '[]'),
    'primera_base', (select min(fecha_base) from public.carteras),
    'ultima_valorada', (select max(fecha) from public.valoraciones v
        where not exists (select 1 from public.carteras c where c.id = v.cartera_id and c.fecha_base = v.fecha)),
    'primera_provisional', (select min(fecha) from public.valoraciones where provisional))
$$;

create or replace function public.leer_cartera(p_cartera uuid default null) returns jsonb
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
  'tasa_sin_riesgo', (select tasa_sin_riesgo::text from public.configuracion),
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
             trim_scale(o.precio_limite)::text as precio_limite, o.cancelar_en,
             case when o.precio_limite is null then privado.ahora() < o.limite_en else o.cancelar_en is null end as cancelable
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
        'provisional', v.provisional) order by v.fecha) from public.valoraciones v where v.cartera_id = c.id), '[]'))
from c, tot
$$;

-- ---------------------------------------------------------------- permisos de lo nuevo

revoke execute on function privado.ventana_parcial(timestamptz, timestamptz, timestamptz, timestamptz),
  privado.precio_alcanzado(bigint, date, timestamptz, timestamptz), privado.ejecutar_orden(bigint, timestamptz, date, numeric),
  privado.lote(jsonb) from public, anon, authenticated;
revoke execute on function
  public.crear_orden(uuid, bigint, text, text, numeric, numeric, date, timestamptz, timestamptz, uuid, numeric, timestamptz)
  from public, anon, authenticated;
grant execute on function
  public.crear_orden(uuid, bigint, text, text, numeric, numeric, date, timestamptz, timestamptz, uuid, numeric, timestamptz)
  to service_role;
