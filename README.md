# El Parqué

Liga de carteras de bolsa ficticias para un grupo de amigos. Cada participante empieza con 100.000 € de mentira, invierte en acciones y ETF de 48 calendarios bursátiles y compite por la rentabilidad en euros. Es un juego: no hay dinero real, ni brókers, ni precios en vivo.

Next.js 16, TypeScript y Tailwind en Vercel; Postgres, Auth y RLS en Supabase.

- [Probarlo en un minuto](#probarlo-en-un-minuto)
- [Ponerlo en marcha](#ponerlo-en-marcha)
- [Cómo funciona](#cómo-funciona)
- [Decisiones tomadas](#decisiones-tomadas)
- [Yahoo Finance: lo que debes saber](#yahoo-finance-lo-que-debes-saber)
- [Proceso nocturno: por qué Vercel Cron](#proceso-nocturno-por-qué-vercel-cron)
- [Mantenimiento](#mantenimiento)
- [Limitaciones conocidas](#limitaciones-conocidas)

## Probarlo en un minuto

Necesitas Node 22 o posterior.

```bash
npm install
npm run demo        # http://localhost:3000, datos ficticios, sin cuentas ni claves
npm run comprobar   # lint, tipos, tests y build
```

La demo usa el motor real sobre un Postgres en memoria, con empresas y precios inventados. En **Panel** hay un botón para dejar pasar una noche y ver cómo se ejecutan las órdenes. Al parar el servidor se pierde todo.

Los tests de concurrencia necesitan un Postgres de verdad; sin él se saltan (en la CI se ejecutan siempre):

```bash
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:17
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

## Ponerlo en marcha

### 1. Supabase

1. Crea un proyecto en [supabase.com/dashboard](https://supabase.com/dashboard), en una región europea. Guarda la contraseña de la base de datos.
2. Aplica las migraciones. `TU-REF` es el identificador que aparece en la URL del proyecto:

   ```bash
   npx supabase login
   npx supabase link --project-ref TU-REF
   npx supabase db push
   ```

   También puedes pegar los ficheros de `supabase/migrations`, en orden, en el **SQL Editor**. No ejecutes los de `supabase/pruebas`: son para tests.
3. **Authentication → Sign In / Providers**: desactiva **Allow new users to sign up** y deja **Email** activado. Las cuentas las crea el servidor tras validar el código. Si alguien se registrara por otra vía, tampoco vería nada, porque RLS exige un perfil creado con invitación.
4. **Authentication → URL Configuration**: pon en **Site URL** la dirección de tu web.
5. **Authentication → Email Templates → Reset password**: sustituye el enlace por este.

   ```html
   <p><a href="{{ .SiteURL }}/auth/confirmar?token_hash={{ .TokenHash }}">Elegir una contraseña nueva</a></p>
   ```

6. **Correo de recuperación.** El servicio de correo de Supabase solo escribe a los miembros de tu organización y envía 2 mensajes por hora. Para que llegue a tus amigos, configura un SMTP propio en **Authentication → Emails → SMTP Settings** ([documentación](https://supabase.com/docs/guides/auth/auth-smtp)). Si no quieres hacerlo, en el Panel puedes crear un enlace de un solo uso para cada participante y pasárselo tú.
7. En **Project Settings → API Keys** copia la URL, la clave *publishable* y la clave *secret*. Las claves antiguas `anon` y `service_role` no hacen falta: Supabase las retira a principios de 2027.

### 2. Vercel

1. En [vercel.com/new](https://vercel.com/new), importa el repositorio. No cambies nada del build.
2. En **Environment Variables**, añade estas cuatro **solo para Production**:

   | Variable | Valor |
   | --- | --- |
   | `SUPABASE_URL` | `https://TU-REF.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
   | `SUPABASE_SECRET_KEY` | `sb_secret_…` |
   | `CRON_SECRET` | el resultado de `openssl rand -hex 32` |

3. Despliega. El proceso nocturno queda programado por `vercel.json`, sin más pasos.

Las *previews* arrancan siempre en modo demo, aunque alguien configure las variables para ellas: lo fuerza el código (`src/lib/contexto.ts`). Nunca tocan la base de datos de producción.

### 3. Tu cuenta de administrador

1. En el **SQL Editor** de Supabase, crea el primer código (un uso, siete días):

   ```sql
   select privado.primera_invitacion();
   ```

2. Regístrate en la web con ese código.
3. De vuelta en el editor, con tu email:

   ```sql
   select privado.nombrar_admin('tu@email.com');
   ```

4. En la web aparece **Panel**. Pulsa **Probar Yahoo Finance y BCE**. Es la comprobación importante: confirma que los proveedores responden *desde Vercel*, no solo desde tu ordenador.

### 4. Invitar a tus amigos

En **Panel → Códigos de invitación**, elige usos y días de validez, crea el código y envíalo junto con la dirección `/registro`. Se puede revocar cuando quieras. Para instalar la web en el móvil: en iPhone, Safari → Compartir → **Añadir a pantalla de inicio**; en Android, menú de Chrome → **Instalar aplicación**.

### En local contra Supabase

Usa un proyecto de Supabase distinto del de producción.

```bash
cp .env.example .env.local   # y rellénalo
npm run dev
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/nocturno
```

### GitHub

Cómo proteger `main`, exigir tu aprobación, activar el escaneo de secretos e invitar a colaboradores: [docs/github.md](docs/github.md).

## Cómo funciona

**Nadie opera a un precio conocido.** Una orden se ejecuta al cierre de la sesión en curso de su bolsa; si ya ha pasado el límite, al de la siguiente. Hasta ese límite se puede cancelar.

**O fijas tú el precio.** Una orden limitada sigue activa hasta que el precio se alcanza o la cancelas. El día en que la envías solo cuentan los precios posteriores, así que tampoco aquí se aprovecha uno ya visto.

**El proceso nocturno**, una vez al día:

1. Descarga cierres, rango del día, splits, dividendos y tipos de cambio de los activos en cartera o con órdenes. Si una orden limitada se envió o canceló a media sesión, también los precios de 5 minutos de ese día.
2. Recorre las sesiones pendientes por hora de cierre. En cada una: splits, dividendos, ventas y compras por orden de envío.
3. Valora cada cartera en euros, día a día.

Solo procesa días ya terminados en todo el mundo (hasta ayer, en UTC) y sesiones que cerraron hace más de dos horas. Cada activo recuerda su última sesión procesada, así que repetirlo no hace nada y una noche fallida se recupera en orden la siguiente.

**El registro manda.** `operaciones` y `movimientos_efectivo` no se pueden modificar ni borrar. Cada noche se reconstruyen efectivo y posiciones desde ese registro y se comparan con lo guardado; una diferencia aparece como incidencia en el Panel.

**Quién puede escribir.** Nadie directamente. Los participantes solo leen, con RLS. El servidor solo puede llamar a funciones SQL concretas; ni siquiera él tiene permiso de escritura en las tablas. Las órdenes pendientes solo las ve su dueño.

### Dinero y divisas

- `eur_per_unit` son los euros que vale **una unidad** de divisa. El BCE publica lo contrario; se invierte en un único sitio (`aEurPorUnidad`).
- Los precios se guardan en la divisa principal. 250 GBp se guardan como 2,50 GBP. Una divisa desconocida se rechaza.
- Precio y tipo son de la misma fecha de sesión. Si ese día no hubo tipo, se usa el último anterior y se guarda su fecha.
- **Regla de redondeo:** solo se redondean los movimientos de efectivo, a céntimos, con la mitad hacia arriba (en valor absoluto), cada uno por separado: importe, comisión y coste de cambio. Nada más se redondea. Por eso la suma de efectos puede diferir unos céntimos del cambio de valor total.
- En una compra por importe, las acciones se truncan a seis decimales y el cargo total nunca supera lo pedido.
- El coste medio no incluye comisiones. Una venta no lo cambia.

### Configuración

Una fila en la tabla `configuracion`, editable desde el SQL Editor. Afecta a las operaciones futuras, no a las pasadas.

```sql
update public.configuracion set comision = 0.001, coste_cambio = 0, tasa_sin_riesgo = 0 where id;
```

## Decisiones tomadas

- **App Bolsa de Apple:** no hay botón. Apple no documenta ningún enlace que la abra, y no quisimos dejar uno que pudiera no hacer nada. La lupa lleva a Yahoo Finance.
- **Dividendos:** se abonan en la fecha ex-dividendo, no en la de pago, porque Yahoo solo da la primera. Son brutos, sin retención. Cobra quien tenía la acción al cierre anterior.
- **Precio de Yahoo:** `close` viene ajustado por todos los splits posteriores, pero no por dividendos. Se deshace ese ajuste para guardar el cierre vigente cada día. Se contrasta con el último cierre guardado, porque a veces Yahoo publica el split antes de ajustar la serie. Si no cuadra de ninguna forma, el activo espera y queda una incidencia.
- **Valor sin dato:** si falta el último cierre, la orden espera y la valoración es provisional. Si falta un día pero hay datos posteriores, se entiende que ese día no negoció.
- **Órdenes recuperadas con retraso:** usan el efectivo que había en su momento, no el actual. Una venta posterior no puede financiarlas.
- **Región y país** son los de la bolsa donde cotiza, no los de la empresa. Un ETF mundial comprado en Xetra cuenta como Europa.
- **Límite en la apertura:** se aplica en las bolsas cuyas medias sesiones no hemos podido confirmar (São Paulo, México, India, Riad, Johannesburgo, Copenhague, Helsinki, Varsovia y otras). La pantalla de compra lo indica. La lista está en `scripts/calendarios/generar.py`.
- **Horario de cierre:** se usa el fin de la negociación continua, antes de la subasta. Es algo más estricto que el precio oficial, nunca más laxo.
- **Bolsas sin calendario** (Kuwait, Catar, Egipto, Moscú, Dubái…): se rechazan.
- **ETF apalancados o inversos:** se admiten, porque para Yahoo son ETF normales.
- **«Último día»** es la última fecha con algún cierre de mercado. Así el lunes se ve el resultado del viernes y no un 0 %.
- **Periodos (1W, 1M, 3M, 6M, YTD y todo):** parten del valor de hace 7 días, del mismo día de hace uno, tres o seis meses, o del 31 de diciembre anterior. Quien se dio de alta más tarde se cuenta desde su alta, con un asterisco.
- **Máximo drawdown:** la mayor caída desde un máximo anterior, con valoraciones diarias y dentro del periodo.
- **Ratio de Sharpe:** media entre desviación típica de los rendimientos diarios de lunes a viernes, por √261. La tasa sin riesgo es 0 por defecto, porque el efectivo del juego no da intereses; se cambia en `configuracion`. Con menos de 20 días laborables no se muestra, así que en 1W sale siempre un guion.
- **Sin índice de referencia:** no hay uno justo para carteras tan distintas. Las carteras se comparan solo entre ellas.
- **Orden sin efectivo suficiente:** se puede enviar, con un aviso, porque otra venta puede financiarla. Se decide al cierre.
- **Split con órdenes pendientes:** las enviadas antes del día del split se convierten a acciones nuevas, y su precio límite también.
- **Orden limitada, cuándo se cumple:** una compra, si el mínimo de la sesión baja hasta el límite; paga el límite, o la apertura si es más barata. Una venta, al revés. No se mira si el precio está entre la apertura y el cierre, porque pudo alcanzarse a mitad del día.
- **Orden limitada, el día del envío:** cuentan los tramos de 5 minutos que empiezan después de enviarla, y el cierre. Si no hay tramos de ese día, no se ejecuta y sigue activa. Donde no conocemos las medias sesiones, el cierre de ese día no cuenta.
- **Cancelar una orden limitada:** antes de que abra la sesión es inmediato. Una vez abierta, y hasta que se procese esa noche, se anota la hora y decide el proceso nocturno: si el precio se alcanzó antes, la orden se ejecuta. El tramo de 5 minutos en que se cancela cuenta entero, porque no se sabe en qué minuto se tocó el precio.
- **Orden limitada, turno:** se anota en el cierre de la sesión, con las demás: primero ventas, luego compras por orden de envío. El efectivo no se reserva.
- **Rango del día:** si el máximo es más del doble del mínimo, se toma por un error de datos y solo vale el cierre. Un tramo de 5 minutos que se sale de ese rango tampoco cuenta.
- **Registro sin confirmar el email:** el código de invitación ya filtra quién entra.
- **PWA sin modo sin conexión:** se instala, pero no guarda datos privados en el móvil.

## Yahoo Finance: lo que debes saber

Yahoo no ofrece una API oficial para esto. Usamos [`yahoo-finance2`](https://github.com/gadicc/yahoo-finance2), que consulta la misma dirección que alimenta sus gráficos. Puede fallar, limitar o cambiar sin aviso.

Sus [condiciones de uso](https://legal.yahoo.com/ie/en/yahoo/terms/otos/index.html), consultadas en enero de 2027, afectan al proyecto así:

- **Prohíben recoger datos por medios automáticos sin permiso previo** (sección 2.d.ix). Este proyecto lo hace, a pequeña escala. Es un riesgo que asume quien lo despliega.
- **Prohíben el uso comercial** (2.e). No cobres por usarlo ni pongas anuncios.
- **Prohíben reproducir o distribuir su contenido** (2.h). Por eso la web exige iniciar sesión y el repositorio no contiene datos de Yahoo.

No soy abogado y esto no es asesoramiento legal. Si quieres evitar el riesgo, usa un proveedor con licencia: [docs/proveedor-alternativo.md](docs/proveedor-alternativo.md).

Para molestar poco: una petición por activo y noche (otra si hacen falta los precios de 5 minutos), tres a la vez como máximo, cuatro intentos con espera creciente y 40 validaciones de ticker por persona y hora.

Los tipos de cambio son los [de referencia del BCE](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html), informativos. Las divisas que el BCE no publica salen de Yahoo.

## Proceso nocturno: por qué Vercel Cron

Comparación con los planes gratuitos, según la documentación a enero de 2027:

| | Vercel Cron | Supabase (pg_cron + Edge Functions) | GitHub Actions |
| --- | --- | --- | --- |
| Frecuencia | Una vez al día, en cualquier minuto de la hora elegida | Libre | Libre |
| Duración máxima | 300 s | 150 s, con 2 s de CPU | Horas |
| Fiabilidad | Sin reintentos; puede saltarse o repetir una | Se pausa el proyecto tras una semana sin actividad | Retrasos habituales; se desactiva a los 60 días sin actividad en un repo público |
| IP ante Yahoo | Compartida, puede estar limitada | Compartida, puede estar limitada | Compartida, puede estar limitada |
| Secretos y logs | Un solo sitio, privados | Otro entorno (Deno) | Claves también en GitHub; logs públicos |

Elegimos Vercel Cron. Todo corre en el mismo entorno: si Yahoo responde al validar un ticker, responde de noche, y el botón **Relanzar** ejecuta el mismo código. Un grupo de 20 personas con 200 activos cabe de sobra en los 300 segundos; si no, el proceso para entre dos cierres y continúa la vez siguiente. Que pueda fallar o repetirse no importa, porque recupera lo perdido y no duplica nada. Además, mantiene activo el proyecto gratuito de Supabase.

Se lanza a las 03:00 UTC: América ha cerrado, el BCE ha publicado y en Oceanía la sesión sigue abierta. Vercel llama *legacy* a los Cron Jobs y prepara su sustituto, [Schedules](https://vercel.com/docs/schedules), todavía en beta. Siguen disponibles en todos los planes; cuando Schedules sea estable, el cambio será de configuración.

Si Yahoo bloquea a Vercel, el proceso es una función sin dependencias de Next.js (`procesoNocturno` en `src/lib/proceso/nocturno.ts`) y se puede mover a otro sitio.

## Mantenimiento

- **Mira el Panel de vez en cuando.** Cada ejecución guarda su resultado y sus incidencias.
- **Una vez al año, regenera los calendarios.** El Panel avisa 60 días antes de que caduquen. Shanghái, India y Singapur llegan hasta diciembre de 2027; el resto, hasta 2028.

  ```bash
  pip install exchange_calendars
  python scripts/calendarios/generar.py
  ```

- **Incidencia «split tardío» o «dividendo dudoso»:** el proceso no se atreve a aplicarlo solo. Compruébalo en otra fuente. Si no procede, márcalo como resuelto:

  ```sql
  update public.eventos_corporativos set aplicado_en = now() where id = …;
  ```

- **Copias de seguridad:** el plan gratuito de Supabase no las incluye. `npx supabase db dump --data-only -f copia.sql` hace una (necesita Docker). No la subas al repositorio.

## Limitaciones conocidas

- Yahoo solo guarda los precios de 5 minutos de los últimos 60 días. Si el proceso estuviera parado más tiempo, las órdenes limitadas contarían desde la sesión siguiente a la de su envío.
- La conexión con Yahoo y el BCE está probada con respuestas simuladas, no desde Vercel. Hazlo tú con el botón del Panel antes de invitar a nadie.
- El registro, el login y la recuperación se probaron contra un doble local de Supabase con el Postgres 17 real, no contra un proyecto de Supabase. Haz el paso 3 completo antes de invitar a nadie.
- Las fusiones, escisiones, cambios de ticker y exclusiones de bolsa no se gestionan. Una posición en un valor que deja de cotizar conserva su último precio.
- Un cierre que Yahoo corrija después de procesarlo no cambia las operaciones ya hechas.
- Un festivo extraordinario que no esté en el calendario se trata como un día sin negociación.
- No hay botón para borrar una cuenta: el registro es inmutable. Se puede cambiar el nombre visible y eliminar el acceso desde Supabase.

## Licencia

Código: [MIT](LICENSE). Tipografías Libre Baskerville y Source Sans 3: SIL Open Font License, en `src/fuentes`. Los calendarios derivan de [exchange_calendars](https://github.com/gerrymanoim/exchange_calendars) (Apache 2.0).
