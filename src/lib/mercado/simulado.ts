import { BOLSAS } from "./bolsas";
import { calendarioDe, sesionesEntre, sumarDias, type Fecha } from "./calendario";
import { diaBce } from "./bce";
import { aEurPorUnidad } from "./divisas";
import { ErrorMercado, type FxProvider, type PriceProvider, type Referencia, type TipoCambio } from "./tipos";
import { interpretarChart, type RespuestaChart } from "./yahoo";

/** Un valor inventado. Los precios son los vigentes cada día, en la unidad de cotización (peniques si es GBp). */
export interface ValorSimulado {
  ticker: string;
  nombre: string;
  tipo?: string;
  codigoBolsa: string;
  moneda: string;
  /** null = la bolsa abrió pero el valor no aparece ese día. */
  precio: (fecha: Fecha) => number | null;
  volumen?: (fecha: Fecha) => number;
  splits?: { fecha: Fecha; numerador: number; denominador: number }[];
  dividendos?: { fecha: Fecha; importe: number }[];
}

/**
 * Proveedor para tests y modo demo. Devuelve respuestas con la misma forma y los mismos ajustes que Yahoo
 * (cierres y dividendos ajustados por los splits ya conocidos) y las pasa por el mismo traductor.
 */
export class PreciosSimulados implements PriceProvider {
  readonly nombre = "Datos simulados";
  /** Tickers que fallan, para probar caídas. "*" los hace fallar todos. */
  readonly averias = new Set<string>();
  /** Si es false, publica los splits pero no ajusta la serie: Yahoo a veces tarda en hacerlo. */
  ajusta = true;
  peticiones = 0;

  constructor(private valores: ValorSimulado[], private ahora: () => Date) {}

  async historial(ticker: string, desde: Fecha, referencia?: Referencia | null) {
    this.peticiones++;
    if (this.averias.has("*") || this.averias.has(ticker)) throw new ErrorMercado("proveedor_caido", "Avería simulada.");
    const v = this.valores.find((x) => x.ticker === ticker);
    if (!v) throw new ErrorMercado("no_encontrado", `No existe el ticker ${ticker}.`);
    return interpretarChart(this.respuesta(v, desde), referencia);
  }

  private respuesta(v: ValorSimulado, desde: Fecha): RespuestaChart {
    const ahora = this.ahora();
    const calendario = BOLSAS.find((x) => x.codigos.includes(v.codigoBolsa))?.calendario ?? "XNYS";
    const hoy = ahora.toISOString().slice(0, 10);
    const sesiones = sesionesEntre(calendario, sumarDias(desde, -1), sumarDias(hoy, 1)).filter((s) => s.cierre <= ahora);
    const abierta = new Map(sesiones.map((s) => [s.fecha, s.apertura]));
    const splits = (v.splits ?? []).filter((s) => abierta.has(s.fecha));
    const factor = (f: Fecha) =>
      this.ajusta ? splits.reduce((x, s) => (s.fecha > f ? (x * s.numerador) / s.denominador : x), 1) : 1;
    return {
      meta: {
        symbol: v.ticker, currency: v.moneda, exchangeName: v.codigoBolsa, instrumentType: v.tipo ?? "EQUITY",
        exchangeTimezoneName: calendarioDe(calendario).zona, longName: v.nombre,
      },
      quotes: sesiones.flatMap((s) => {
        const p = v.precio(s.fecha);
        return p == null ? [] : [{ date: s.apertura, close: p / factor(s.fecha), volume: v.volumen?.(s.fecha) ?? 10_000 }];
      }),
      events: {
        splits: splits.map((s) => ({ date: abierta.get(s.fecha)!, numerator: s.numerador, denominator: s.denominador })),
        dividends: (v.dividendos ?? []).filter((d) => abierta.has(d.fecha))
          .map((d) => ({ date: abierta.get(d.fecha)!, amount: d.importe / factor(d.fecha) })),
      },
    };
  }
}

/** Tipos inventados, con los mismos huecos que el BCE. Se dan como el BCE: unidades de divisa por 1 EUR. */
export class DivisasSimuladas implements FxProvider {
  readonly nombre = "Datos simulados";
  averia = false;
  constructor(
    private unidadesPorEuro: Record<string, (fecha: Fecha) => number>,
    private ahora: () => Date,
    private fuente: (divisa: string) => string = () => "BCE",
  ) {}

  async tipos(divisas: string[], desde: Fecha): Promise<TipoCambio[]> {
    if (this.averia) throw new ErrorMercado("proveedor_caido", "Avería simulada del BCE.");
    const hasta = sumarDias(this.ahora().toISOString().slice(0, 10), -1);
    const salida: TipoCambio[] = [];
    for (const divisa of divisas) {
      const f = this.unidadesPorEuro[divisa];
      if (!f) continue;
      for (let d = desde; d <= hasta; d = sumarDias(d, 1)) {
        if (diaBce(d)) salida.push({ divisa, fecha: d, eurPorUnidad: aEurPorUnidad(f(d)), fuente: this.fuente(divisa) });
      }
    }
    return salida;
  }
}
