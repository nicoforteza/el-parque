# Cómo contribuir

1. Haz un fork y crea una rama.
2. `npm install` y `npm run demo`: la web arranca en http://localhost:3000 con datos inventados. No necesitas cuentas ni claves.
3. Haz el cambio. Si toca dinero, divisas o sesiones, añade un test que falle sin él.
4. `npm run comprobar` ejecuta lo mismo que la CI: lint, tipos, tests y build.
5. Abre un pull request. Lo revisa el administrador antes de entrar en `main`.

## Reglas de la casa

- El código, los nombres y los textos están en español.
- Todo lo que mueve dinero vive en SQL, en `supabase/migrations`. TypeScript descarga datos y decide el orden; nunca calcula un saldo que se vaya a guardar.
- Una migración publicada no se edita: se añade otra.
- Dinero, cantidades y tipos de cambio son `numeric` en SQL y texto en TypeScript. Usa `Number` solo para dibujar o estimar.
- Un tipo de cambio es siempre `eur_per_unit`: euros por una unidad de divisa.
- No subas datos descargados de Yahoo. Los tests usan empresas inventadas.

## Dónde está cada cosa

| Ruta | Qué hay |
| --- | --- |
| `supabase/migrations` | Esquema, motor de ejecución, lecturas y permisos (RLS) |
| `src/lib/mercado` | Calendarios, divisas y proveedores (Yahoo, BCE, simulado) |
| `src/lib/proceso` | Proceso nocturno y validación de tickers |
| `src/graficos`, `src/vistas` | Gráficos y pantallas |
| `src/app` | Rutas de Next.js y acciones de servidor (`acciones.ts`) |
| `tests` | Tests con Postgres en memoria y reloj manual |

En Next.js, un fichero `page.tsx` es una página y se ejecuta en el servidor. Lo que empieza por `"use client"` corre también en el navegador. Las funciones de `acciones.ts` corren siempre en el servidor aunque se llamen desde un botón, así que cada una comprueba quién la llama.
