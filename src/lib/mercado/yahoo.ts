import YahooFinance from "yahoo-finance2";
import { buscarBolsa } from "./bolsas";
import { fechaEnZona, sumarDias, type Fecha } from "./calendario";
import { aEurPorUnidad, D, normalizarDivisa } from "./divisas";
import { conReintentos } from "./red";
import {
  ErrorMercado, type Barra, type FichaActivo, type FxProvider, type Historial, type PriceProvider,
  type Referencia, type TipoCambio,
} from "./tipos";

/** La parte de la respuesta de `chart` que usamos. El proveedor simulado genera esta misma forma. */
export interface RespuestaChart {
  meta: {
    symbol: string; currency: string; exchangeName: string; instrumentType: string; exchangeTimezoneName: string;
    longName?: string; shortName?: string; fullExchangeName?: string;
  };
  quotes: { date: Date; close: number | null; volume: number | null }[];
  events?: {
    splits?: { date: Date; numerator: number; denominator: number }[];
    dividends?: { date: Date; amount: number }[];
  };
}

/** Letras, números, punto y guion. Deja fuera ^IBEX (índices) y EURUSD=X (divisas, futuros). */
export const TICKER_VALIDO = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;

/** Yahoo sirve los precios en coma flotante de 32 bits: más allá de 7 cifras significativas es ruido. */
const limpiar = (d: InstanceType<typeof D>) => d.toSignificantDigits(7).toString();

function interpretarFicha(meta: RespuestaChart["meta"]): FichaActivo {
  const tipo = ({ EQUITY: "accion", ETF: "etf" } as const)[meta.instrumentType as "EQUITY" | "ETF"];
  if (!tipo) {
    throw new ErrorMercado("tipo_no_permitido", `${meta.symbol} no es una acción ni un ETF. Solo se admiten esos dos tipos.`);
  }
  const bolsa = buscarBolsa(meta.exchangeName, meta.symbol);
  if (!bolsa) {
    throw new ErrorMercado("bolsa_no_admitida",
      `No tenemos calendario para la bolsa de ${meta.symbol} (${meta.fullExchangeName ?? meta.exchangeName}).`);
  }
  const divisa = normalizarDivisa(meta.currency);
  if (!divisa) throw new ErrorMercado("divisa_no_admitida", `Divisa de cotización desconocida: ${meta.currency}.`);
  return {
    ticker: meta.symbol, nombre: meta.longName ?? meta.shortName ?? meta.symbol, tipo,
    bolsa: bolsa.calendario, bolsaNombre: bolsa.nombre, pais: bolsa.pais, region: bolsa.region,
    divisa: divisa.divisa, divisaCotizacion: meta.currency, unidadesPorDivisa: divisa.unidades,
    zonaHoraria: meta.exchangeTimezoneName,
  };
}

/**
 * Traduce la respuesta de Yahoo al contrato de PriceProvider.
 *
 * Ajustes de Yahoo: `close` viene ajustado por splits (hacia atrás, con todos los posteriores) pero no por
 * dividendos; `adjclose`, por ambas cosas, y no se usa. Los importes de dividendo también vienen ajustados por
 * splits. Aquí se deshace el ajuste multiplicando por los splits posteriores a cada fecha.
 *
 * A veces el split ya aparece en la lista y la serie aún no está ajustada. Por eso se contrasta con un cierre
 * anterior al split que ya teníamos guardado; si no cuadra de ninguna de las dos maneras, se rechaza.
 */
export function interpretarChart(r: RespuestaChart, referencia?: Referencia | null): Historial {
  const ficha = interpretarFicha(r.meta);
  const zona = ficha.zonaHoraria;
  const splits = (r.events?.splits ?? [])
    .filter((s) => s.numerator > 0 && s.denominator > 0 && s.numerator !== s.denominator)
    .map((s) => ({ fecha: fechaEnZona(s.date, zona), razon: new D(s.numerator).div(s.denominator), s }))
    .sort((x, y) => x.fecha.localeCompare(y.fecha));
  const factor = (fecha: Fecha) => splits.reduce((f, s) => (s.fecha > fecha ? f.mul(s.razon) : f), new D(1));

  const crudos = new Map<Fecha, { cierre: number; volumen: number | null }>();
  for (const q of r.quotes) {
    if (q.close == null || !(q.close > 0)) continue;
    crudos.set(fechaEnZona(q.date, zona), { cierre: q.close, volumen: q.volume });
  }

  let ajustada = true;
  const barraRef = referencia && crudos.get(referencia.fecha);
  if (referencia && barraRef && !factor(referencia.fecha).eq(1)) {
    const enDivisa = new D(barraRef.cierre).div(ficha.unidadesPorDivisa);
    const cuadra = (x: InstanceType<typeof D>) => x.div(referencia.precio).minus(1).abs().lt(0.02);
    if (!cuadra(enDivisa.mul(factor(referencia.fecha)))) {
      if (!cuadra(enDivisa)) {
        throw new ErrorMercado("ajuste_incoherente",
          `${ficha.ticker}: el histórico no cuadra con el cierre guardado del ${referencia.fecha} ni con split ni sin él.`);
      }
      ajustada = false;
    }
  }
  const deshacer = (x: number, fecha: Fecha) => {
    const d = new D(x).div(ficha.unidadesPorDivisa);
    return limpiar(ajustada ? d.mul(factor(fecha)) : d);
  };

  const barras: Barra[] = [...crudos]
    .map(([fecha, q]) => ({ fecha, cierre: deshacer(q.cierre, fecha), volumen: q.volumen }))
    .sort((x, y) => x.fecha.localeCompare(y.fecha));
  const dividendos = (r.events?.dividends ?? []).filter((d) => d.amount > 0).map((d) => {
    const fecha = fechaEnZona(d.date, zona);
    return { fecha, importe: deshacer(d.amount, fecha) };
  });
  return {
    ficha, barras, dividendos,
    splits: splits.map(({ fecha, s }) => ({ fecha, numerador: String(s.numerator), denominador: String(s.denominator) })),
  };
}

type Chart = (simbolo: string, desde: Date) => Promise<RespuestaChart>;

export function clienteYahoo(fetchPropio?: typeof fetch): Chart {
  const mudo = () => {};
  const yf = new YahooFinance({
    suppressNotices: ["yahooSurvey"], queue: { concurrency: 3 }, ...(fetchPropio ? { fetch: fetchPropio } : {}),
    logger: { info: mudo, warn: mudo, error: mudo, debug: mudo, dir: mudo },
  });
  return async (simbolo, desde) =>
    (await yf.chart(simbolo,
      { period1: desde, interval: "1d", events: "div|split", includePrePost: false },
      // Sin validación de esquema: Yahoo añade campos a menudo y solo usamos unos pocos.
      { validateResult: false, fetchOptions: { signal: AbortSignal.timeout(15_000) } })) as RespuestaChart;
}

function traducirError(e: unknown, ticker: string): ErrorMercado {
  if (e instanceof ErrorMercado) return e;
  const texto = e instanceof Error ? e.message : String(e);
  const codigo = (e as { code?: unknown })?.code;
  if (codigo === 404 || /no data found|not found|delisted/i.test(texto)) {
    return new ErrorMercado("no_encontrado", `Yahoo Finance no conoce el ticker ${ticker}.`);
  }
  if (codigo === 429 || /too many requests/i.test(texto)) {
    return new ErrorMercado("limitado", "Yahoo Finance está limitando las peticiones.");
  }
  return new ErrorMercado("proveedor_caido", `Yahoo Finance no responde bien (${texto.slice(0, 120)}).`);
}

const pedir = (chart: Chart, simbolo: string, desde: Fecha, esperaBase: number) =>
  conReintentos(async () => {
    try {
      return await chart(simbolo, new Date(`${desde}T00:00:00Z`));
    } catch (e) {
      throw traducirError(e, simbolo);
    }
  }, { reintentable: (e) => e instanceof ErrorMercado && ["limitado", "proveedor_caido"].includes(e.codigo), esperaBase });

/** Precios de Yahoo. Una sola petición por activo trae cierres, splits y dividendos. */
export class YahooPrecios implements PriceProvider {
  readonly nombre = "Yahoo Finance";
  constructor(private chart: Chart = clienteYahoo(), private esperaBase = 1000) {}

  async historial(ticker: string, desde: Fecha, referencia?: Referencia | null): Promise<Historial> {
    if (!TICKER_VALIDO.test(ticker)) throw new ErrorMercado("ticker_invalido", `«${ticker}» no tiene forma de ticker de Yahoo.`);
    const r = await pedir(this.chart, ticker, desde, this.esperaBase);
    if (!r?.meta?.symbol || !r.meta.currency) throw new ErrorMercado("no_encontrado", `Yahoo Finance no conoce el ticker ${ticker}.`);
    return interpretarChart(r, referencia);
  }
}

/** Divisas que el BCE no publica, con el par EURxxx=X de Yahoo (unidades de divisa por 1 EUR). */
export class YahooDivisas implements FxProvider {
  readonly nombre = "Yahoo Finance";
  constructor(private chart: Chart = clienteYahoo(), private esperaBase = 1000, private ahora: () => Date = () => new Date()) {}

  async tipos(divisas: string[], desde: Fecha): Promise<TipoCambio[]> {
    const ayer = sumarDias(this.ahora().toISOString().slice(0, 10), -1);
    const salida: TipoCambio[] = [];
    for (const divisa of divisas) {
      let r: RespuestaChart;
      try {
        r = await pedir(this.chart, `EUR${divisa}=X`, desde, this.esperaBase);
      } catch (e) {
        if (e instanceof ErrorMercado && e.codigo === "no_encontrado") continue;
        throw e;
      }
      if (r.meta.currency !== divisa) continue;
      const porFecha = new Map<Fecha, number>();
      for (const q of r.quotes) {
        const fecha = fechaEnZona(q.date, r.meta.exchangeTimezoneName);
        // La barra de hoy aún se mueve: solo días completos.
        if (q.close && q.close > 0 && fecha <= ayer) porFecha.set(fecha, q.close);
      }
      for (const [fecha, unidades] of porFecha) {
        salida.push({ divisa, fecha, eurPorUnidad: aEurPorUnidad(limpiar(new D(unidades))), fuente: "Yahoo" });
      }
    }
    return salida;
  }
}
