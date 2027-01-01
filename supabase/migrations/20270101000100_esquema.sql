-- El Parqué · esquema
-- Convenciones:
--   * Dinero, cantidades y tipos de cambio son `numeric`, nunca coma flotante.
--   * `eur_per_unit` = euros por 1 unidad de la divisa principal (1 USD = 0,92 EUR -> 0.92).
--     El BCE publica lo contrario (unidades por euro); la inversión se hace una sola vez, al descargar.
--   * Los precios se guardan en la divisa principal (GBP, no GBp) y con el cierre vigente ese día,
--     es decir, sin ajustar por splits posteriores.
--   * `momento` es el instante UTC del cierre de la bolsa; `fecha_sesion`, el día local de esa sesión.

create schema if not exists privado;

create table public.configuracion (
  id boolean primary key default true check (id),
  capital_inicial numeric not null default 100000 check (capital_inicial > 0 and scale(capital_inicial) <= 2),
  comision numeric not null default 0.001 check (comision >= 0 and comision < 0.1),
  coste_cambio numeric not null default 0 check (coste_cambio >= 0 and coste_cambio < 0.1),
  -- Tasa anual sin riesgo para el ratio de Sharpe. Cero, porque el efectivo del juego no da intereses.
  tasa_sin_riesgo numeric not null default 0 check (tasa_sin_riesgo > -0.1 and tasa_sin_riesgo < 1),
  sesiones_caducidad integer not null default 5 check (sesiones_caducidad between 1 and 30)
);
insert into public.configuracion default values;

create table public.perfiles (
  id uuid primary key references auth.users (id),
  nombre text not null check (nombre = btrim(nombre) and char_length(nombre) between 2 and 24),
  es_admin boolean not null default false,
  creado_en timestamptz not null default now()
);
create unique index perfiles_nombre_unico on public.perfiles (lower(nombre));

create table public.invitaciones (
  id bigint generated always as identity primary key,
  codigo text not null unique,
  usos_max integer not null default 1 check (usos_max between 1 and 50),
  usos integer not null default 0 check (usos >= 0 and usos <= usos_max),
  caduca_en timestamptz not null,
  revocada_en timestamptz,
  creada_por uuid references public.perfiles (id),
  creado_en timestamptz not null default now()
);

create table public.carteras (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null unique references public.perfiles (id),
  efectivo numeric not null check (efectivo >= 0),
  -- Último día ya cerrado al darse de alta: punto de partida de la rentabilidad.
  fecha_base date not null,
  creada_en timestamptz not null default now()
);

create table public.activos (
  id bigint generated always as identity primary key,
  ticker text not null unique,
  nombre text not null,
  tipo text not null check (tipo in ('accion', 'etf')),
  bolsa text not null,
  bolsa_nombre text not null,
  pais text not null,
  region text not null,
  divisa text not null check (divisa ~ '^[A-Z]{3}$'),
  divisa_cotizacion text not null,
  unidades_por_divisa numeric not null check (unidades_por_divisa in (1, 100, 1000)),
  zona_horaria text not null,
  -- Última sesión procesada por completo (splits, dividendos y órdenes).
  procesado_hasta date,
  -- Copia del último cierre visto al validar el ticker. Solo para la pantalla de confirmación.
  cierre_visto numeric check (cierre_visto > 0),
  cierre_visto_fecha date,
  validado_en timestamptz not null default now(),
  creado_en timestamptz not null default now()
);

create table public.cierres (
  activo_id bigint not null references public.activos (id),
  fecha date not null,
  precio numeric not null check (precio > 0),
  volumen numeric check (volumen >= 0),
  fuente text not null,
  descargado_en timestamptz not null default now(),
  primary key (activo_id, fecha)
);

create table public.tipos_cambio (
  divisa text not null check (divisa ~ '^[A-Z]{3}$' and divisa <> 'EUR'),
  fecha date not null,
  eur_per_unit numeric not null check (eur_per_unit > 0),
  fuente text not null,
  descargado_en timestamptz not null default now(),
  primary key (divisa, fecha)
);

create table public.eventos_corporativos (
  id bigint generated always as identity primary key,
  activo_id bigint not null references public.activos (id),
  fecha date not null,
  tipo text not null check (tipo in ('split', 'dividendo')),
  numerador numeric,
  denominador numeric,
  importe_local numeric,
  fuente text not null,
  aplicado_en timestamptz,
  creado_en timestamptz not null default now(),
  unique (activo_id, fecha, tipo),
  check (
    (tipo = 'split' and numerador > 0 and denominador > 0 and importe_local is null)
    or (tipo = 'dividendo' and importe_local > 0 and numerador is null and denominador is null)
  )
);

create table public.ordenes (
  id bigint generated always as identity primary key,
  cartera_id uuid not null references public.carteras (id),
  activo_id bigint not null references public.activos (id),
  lado text not null check (lado in ('compra', 'venta')),
  modo text not null check (modo in ('importe', 'cantidad', 'todo')),
  importe_eur numeric,
  cantidad numeric,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'ejecutada', 'rechazada', 'cancelada', 'caducada')),
  motivo text,
  enviada_en timestamptz not null default now(),
  fecha_sesion date not null,
  cierre_previsto timestamptz not null,
  limite_en timestamptz not null,
  intentos integer not null default 0,
  resuelta_en timestamptz,
  clave uuid not null,
  unique (cartera_id, clave),
  check (limite_en <= cierre_previsto),
  check (
    (modo = 'importe' and lado = 'compra' and importe_eur >= 1 and scale(importe_eur) <= 2 and cantidad is null)
    or (modo = 'cantidad' and cantidad > 0 and scale(cantidad) <= 6 and importe_eur is null)
    or (modo = 'todo' and lado = 'venta' and importe_eur is null and cantidad is null)
  )
);
create index ordenes_pendientes on public.ordenes (activo_id, fecha_sesion) where estado = 'pendiente';
create index ordenes_cartera on public.ordenes (cartera_id, enviada_en desc);

-- Registro inmutable de operaciones. De aquí se reconstruyen las posiciones.
create table public.operaciones (
  id bigint generated always as identity primary key,
  cartera_id uuid not null references public.carteras (id),
  activo_id bigint not null references public.activos (id),
  tipo text not null check (tipo in ('split', 'dividendo', 'venta', 'compra')),
  fecha_sesion date not null,
  momento timestamptz not null,
  orden_id bigint unique references public.ordenes (id),
  evento_id bigint references public.eventos_corporativos (id),
  delta_cantidad numeric not null,
  cantidad numeric not null check (cantidad >= 0),
  precio_local numeric,
  divisa text not null,
  eur_per_unit numeric,
  tipo_cambio_fecha date,
  tipo_cambio_fuente text,
  importe_local numeric,
  importe_eur numeric,
  comision_eur numeric not null default 0 check (comision_eur >= 0),
  coste_cambio_eur numeric not null default 0 check (coste_cambio_eur >= 0),
  efecto_precio_eur numeric,
  efecto_divisa_eur numeric,
  creado_en timestamptz not null default now(),
  unique (cartera_id, evento_id),
  check ((tipo in ('compra', 'venta')) = (orden_id is not null)),
  check ((tipo in ('split', 'dividendo')) = (evento_id is not null)),
  check (tipo = 'split' or (precio_local > 0 and eur_per_unit > 0 and tipo_cambio_fecha <= fecha_sesion))
);
create index operaciones_cartera on public.operaciones (cartera_id, momento, id);
create index operaciones_activo on public.operaciones (activo_id, momento);

-- Registro inmutable de efectivo, siempre en euros y con dos decimales.
create table public.movimientos_efectivo (
  id bigint generated always as identity primary key,
  cartera_id uuid not null references public.carteras (id),
  tipo text not null
    check (tipo in ('aportacion_inicial', 'compra', 'venta', 'dividendo', 'comision', 'coste_cambio')),
  importe_eur numeric not null check (scale(importe_eur) <= 2),
  fecha_sesion date not null,
  momento timestamptz not null,
  operacion_id bigint references public.operaciones (id),
  creado_en timestamptz not null default now(),
  unique (operacion_id, tipo),
  check ((tipo = 'aportacion_inicial') = (operacion_id is null))
);
create unique index una_aportacion_por_cartera
  on public.movimientos_efectivo (cartera_id) where tipo = 'aportacion_inicial';
create index movimientos_cartera on public.movimientos_efectivo (cartera_id, momento, id);

-- Estado actual, derivado del registro. El coste medio no incluye comisiones.
create table public.posiciones (
  cartera_id uuid not null references public.carteras (id),
  activo_id bigint not null references public.activos (id),
  cantidad numeric not null check (cantidad > 0),
  coste_medio_local numeric not null check (coste_medio_local > 0),
  coste_medio_eur numeric not null check (coste_medio_eur > 0),
  primary key (cartera_id, activo_id)
);

create table public.valoraciones (
  cartera_id uuid not null references public.carteras (id),
  fecha date not null,
  efectivo numeric not null,
  valor_posiciones numeric not null,
  total numeric not null,
  provisional boolean not null default false,
  actualizado_en timestamptz not null default now(),
  primary key (cartera_id, fecha)
);

create table public.ejecuciones (
  id bigint generated always as identity primary key,
  origen text not null check (origen in ('programada', 'manual')),
  lanzada_por uuid references public.perfiles (id),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'correcta', 'con_avisos', 'fallida')),
  iniciada_en timestamptz not null default now(),
  latido_en timestamptz not null default now(),
  terminada_en timestamptz,
  resumen jsonb not null default '{}'::jsonb
);
create unique index una_ejecucion_en_curso on public.ejecuciones (estado) where estado = 'en_curso';

create table public.incidencias (
  id bigint generated always as identity primary key,
  ejecucion_id bigint references public.ejecuciones (id),
  gravedad text not null check (gravedad in ('aviso', 'error')),
  codigo text not null,
  ticker text,
  mensaje text not null,
  creado_en timestamptz not null default now()
);

create table public.limites_uso (
  clave text not null,
  ventana timestamptz not null,
  cuenta integer not null default 1,
  primary key (clave, ventana)
);

-- Inmutabilidad: ni siquiera el rol de servicio puede cambiar el pasado.
create function privado.registro_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El registro % es inmutable', tg_table_name using errcode = 'P0001';
end $$;
create trigger operaciones_inmutable before update or delete on public.operaciones
  for each row execute function privado.registro_inmutable();
create trigger operaciones_sin_truncar before truncate on public.operaciones
  for each statement execute function privado.registro_inmutable();
create trigger movimientos_inmutable before update or delete on public.movimientos_efectivo
  for each row execute function privado.registro_inmutable();
create trigger movimientos_sin_truncar before truncate on public.movimientos_efectivo
  for each statement execute function privado.registro_inmutable();
