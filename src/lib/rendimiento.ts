/**
 * Rentabilidad, drawdown y Sharpe a partir de las valoraciones diarias. Son medidas para leer, no dinero:
 * se calculan en coma flotante y no se guardan.
 */
import { diaSemana, sumarDias, type Fecha } from "./mercado/calendario";

export type Periodo = "1W" | "1M" | "3M" | "6M" | "YTD" | "MAX";
export const PERIODOS: { clave: Periodo; rotulo: string; frase: string }[] = [
  { clave: "1W", rotulo: "1W", frase: "la última semana" },
  { clave: "1M", rotulo: "1M", frase: "el último mes" },
  { clave: "3M", rotulo: "3M", frase: "los últimos tres meses" },
  { clave: "6M", rotulo: "6M", frase: "los últimos seis meses" },
  { clave: "YTD", rotulo: "YTD", frase: "el año" },
  { clave: "MAX", rotulo: "Todo", frase: "toda la partida" },
];
export type Punto = [fecha: Fecha, total: number];

function restarMeses(fecha: Fecha, meses: number): Fecha {
  const [a, m, d] = fecha.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m - meses, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 - meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/** Día cuyo valor sirve de base. En YTD, el 31 de diciembre anterior; en «Todo», null: desde el alta. */
export function inicioPeriodo(p: Periodo, fin: Fecha): Fecha | null {
  switch (p) {
    case "1W": return sumarDias(fin, -7);
    case "1M": return restarMeses(fin, 1);
    case "3M": return restarMeses(fin, 3);
    case "6M": return restarMeses(fin, 6);
    case "YTD": return `${Number(fin.slice(0, 4)) - 1}-12-31`;
    case "MAX": return null;
  }
}

/** Sesiones laborables en un año: lunes a viernes, festivos incluidos como días planos. */
const DIAS_ANIO = 261;
/** Con menos de un mes de datos, el Sharpe es ruido y no se muestra. */
export const MINIMO_SHARPE = 20;

export interface Rendimiento {
  puntos: Punto[];
  rentabilidad: number;
  /** Mayor caída desde un máximo anterior dentro del periodo. Cero o negativo. */
  drawdown: number;
  /** Anualizado. null si hay pocos datos o la cartera no se ha movido. */
  sharpe: number | null;
  /** Se dio de alta después de empezar el periodo: se cuenta desde su alta. */
  parcial: boolean;
}

export function calcular(serie: Punto[], periodo: Periodo, fin: Fecha, tasaSinRiesgo = 0): Rendimiento {
  const inicio = inicioPeriodo(periodo, fin);
  const hasta = serie.filter(([f]) => f <= fin);
  const puntos = inicio == null ? hasta : hasta.filter(([f]) => f >= inicio);
  const parcial = inicio != null && (hasta.length === 0 || hasta[0][0] > inicio);
  if (puntos.length === 0) return { puntos, rentabilidad: 0, drawdown: 0, sharpe: null, parcial };

  let maximo = puntos[0][1], drawdown = 0;
  for (const [, v] of puntos) {
    maximo = Math.max(maximo, v);
    drawdown = Math.min(drawdown, v / maximo - 1);
  }

  // Rendimientos de lunes a viernes: el fin de semana no hay mercado y sus ceros rebajarían la volatilidad.
  // Lo que se mueva en domingo (Riad) queda recogido en el lunes.
  const laborables = puntos.filter(([f], i) => i === 0 || diaSemana(f) <= 5);
  const r = laborables.slice(1).map(([, v], i) => v / laborables[i][1] - 1);
  let sharpe: number | null = null;
  if (r.length >= MINIMO_SHARPE) {
    const media = r.reduce((s, x) => s + x, 0) / r.length;
    const desviacion = Math.sqrt(r.reduce((s, x) => s + (x - media) ** 2, 0) / (r.length - 1));
    if (desviacion > 1e-9) sharpe = ((media - tasaSinRiesgo / DIAS_ANIO) / desviacion) * Math.sqrt(DIAS_ANIO);
  }
  return { puntos, rentabilidad: puntos.at(-1)![1] / puntos[0][1] - 1, drawdown, sharpe, parcial };
}
