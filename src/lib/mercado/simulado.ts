import { BOLSAS } from "./bolsas";
import { calendarioDe, sesionesEntre, sumarDias, type Fecha, type Sesion } from "./calendario";
import { diaBce } from "./bce";
import { aEurPorUnidad } from "./divisas";
import { ErrorMercado, type FxProvider, type Historial, type PriceProvider, type Referencia, type TipoCambio } from "./tipos";
import { interpretarChart, tramosDe, type RespuestaChart } from "./yahoo";

export interface Rango { apertura: number; minimo: number; maximo: number }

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
  /** Apertura, mínimo y máximo. Sin él, el valor no se mueve en todo el día. */
  rango?: (fecha: Fecha) => Rango;
  splits?: { fecha: Fecha; numerador: number; denominador: number }[];
  dividendos?: { fecha: Fecha; importe: number }[];
}

const rangoDe = (v: ValorSimulado, fecha: Fecha, precio: number): Rango =>
  v.rango?.(fecha) ?? { apertura: precio, minimo: precio, maximo: precio };

/** Un día inventado de 5 en 5 minutos: de la apertura al mínimo (a un tercio), al máximo (a dos tercios) y al cierre, en línea recta. */
function recorrido(r: Rango, cierre: number, s: Pick<Sesion, "apertura" | "cierre">) {
  const inicio = s.apertura.getTime(), tercio = (s.cierre.getTime() - inicio) / 3, paso = 5 * 60 * 1000;
  const puntos = [r.apertura, r.minimo, r.maximo, cierre];
  const precio = (t: number) => {
    const x = Math.min((t - inicio) / tercio, 3), i = Math.min(Math.floor(x), 2);
    return puntos[i] + (puntos[i + 1] - puntos[i]) * (x - i);
  };
  return Array.from({ length: Math.ceil((3 * tercio) / paso) }, (_, n) => {
    const t = inicio + n * paso, open = precio(t), close = precio(t + paso);
    const extremos = [1, 2].filter((i) => inicio + i * tercio >= t && inicio + i * tercio < t + paso).map((i) => puntos[i]);
    return { date: new Date(t), open, close, low: Math.min(open, close, ...extremos), high: Math.max(open, close, ...extremos) };
  });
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
  peticionesIntradia = 0;
  /** Si es true, no hay precios de 5 minutos. */
  sinIntradia = false;

  constructor(private valores: ValorSimulado[], private ahora: () => Date) {}

  async historial(ticker: string, desde: Fecha, referencia?: Referencia | null) {
    this.peticiones++;
    if (this.averias.has("*") || this.averias.has(ticker)) throw new ErrorMercado("proveedor_caido", "Avería simulada.");
    const v = this.valores.find((x) => x.ticker === ticker);
    if (!v) throw new ErrorMercado("no_encontrado", `No existe el ticker ${ticker}.`);
    return interpretarChart(this.respuesta(v, desde), referencia);
  }

  async intradia(h: Historial, sesion: Pick<Sesion, "fecha" | "apertura" | "cierre">) {
    this.peticionesIntradia++;
    const v = this.valores.find((x) => x.ticker === h.ficha.ticker);
    const cierre = v?.precio(sesion.fecha);
    if (this.sinIntradia || !v || cierre == null) throw new ErrorMercado("sin_precio", "Sin precios de 5 minutos.");
    const factor = this.factor(v, sesion.fecha);
    const quotes = recorrido(rangoDe(v, sesion.fecha, cierre), cierre, sesion).map((q) => ({
      date: q.date, volume: 100, open: q.open / factor, low: q.low / factor, high: q.high / factor, close: q.close / factor,
    }));
    return tramosDe({ ...this.respuesta(v, sesion.fecha), quotes }, h, sesion);
  }

  /** Splits posteriores a una fecha que ya han ocurrido: Yahoo divide la serie por ellos. */
  private factor(v: ValorSimulado, fecha: Fecha) {
    const hoy = this.ahora().toISOString().slice(0, 10);
    return (this.ajusta ? v.splits ?? [] : []).filter((s) => s.fecha > fecha && s.fecha < hoy)
      .reduce((x, s) => (x * s.numerador) / s.denominador, 1);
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
        if (p == null) return [];
        const r = rangoDe(v, s.fecha, p), f = factor(s.fecha);
        return [{ date: s.apertura, close: p / f, volume: v.volumen?.(s.fecha) ?? 10_000, open: r.apertura / f, low: r.minimo / f, high: r.maximo / f }];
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
