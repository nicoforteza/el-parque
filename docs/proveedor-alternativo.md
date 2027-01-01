# Cambiar de proveedor de precios

Si Yahoo Finance deja de funcionar, la alternativa prevista es [EODHD](https://eodhd.com/financial-apis/api-for-historical-data-and-volumes): una API oficial, de pago, con cierres diarios de decenas de bolsas. Su plan gratuito (20 llamadas al día) no basta para un grupo. Comprueba precios y condiciones antes de contratar.

No está implementada. Hay que escribir una clase que cumpla `PriceProvider` (`src/lib/mercado/tipos.ts`) y usarla en `dependencias()` (`src/lib/contexto.ts`). El resto de la aplicación no cambia.

El contrato exige cuatro cosas:

1. **Cierres sin ajustar.** El campo `close` de EODHD ya es el precio negociado ese día, al contrario que el de Yahoo, que viene ajustado por splits. Aquí no hay que deshacer nada. No uses `adjusted_close`.
2. **Divisa principal.** Pasa el código de divisa por `normalizarDivisa` y divide entre sus unidades. Comprueba cómo marca los peniques de Londres antes de darlo por bueno.
3. **Fecha de sesión local.** EODHD da la fecha de la bolsa directamente.
4. **Rango y precios de 5 minutos.** Los usan las órdenes limitadas. Da `apertura`, `minimo` y `maximo` en cada barra, e implementa `intradia`. Si el plan contratado no incluye precios de 5 minutos, devuelve una lista vacía: las órdenes contarán desde la sesión siguiente a la de su envío.

| Dato | Yahoo (`chart`) | EODHD |
| --- | --- | --- |
| Cierres | `quotes[].close` | `/api/eod/{ticker}` → `close` |
| Splits | `events.splits` | `/api/splits/{ticker}` |
| Dividendos | `events.dividends` (ajustados por splits) | `/api/div/{ticker}` → usa el valor sin ajustar |
| Ticker | `SAN.MC`, `AAPL` | otros sufijos: hace falta una tabla de conversión |

Los tickers guardados son los de Yahoo. Mantenlos como identificador y traduce solo al pedir datos.
