import Decimal from "decimal.js";

/** Cálculo decimal con margen de sobra; el resultado se guarda en `numeric`. */
export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export interface DivisaNormalizada {
  /** Código ISO de la divisa principal, la que se guarda. */
  divisa: string;
  /** Cuántas unidades de cotización hacen una unidad principal: 100 peniques = 1 libra. */
  unidades: number;
}

// Cuidado con las mayúsculas: GBp son peniques y GBP, libras.
const SUBUNIDADES: Record<string, DivisaNormalizada> = {
  GBp: { divisa: "GBP", unidades: 100 },
  GBX: { divisa: "GBP", unidades: 100 },
  ZAc: { divisa: "ZAR", unidades: 100 },
  ZAC: { divisa: "ZAR", unidades: 100 },
  ILA: { divisa: "ILS", unidades: 100 },
  ILa: { divisa: "ILS", unidades: 100 },
};

/** Devuelve null si no reconoce el código: mejor rechazar el activo que equivocarse por 100. */
export function normalizarDivisa(cotizacion: string): DivisaNormalizada | null {
  if (SUBUNIDADES[cotizacion]) return SUBUNIDADES[cotizacion];
  return /^[A-Z]{3}$/.test(cotizacion) ? { divisa: cotizacion, unidades: 1 } : null;
}

/** Único punto donde se invierte un tipo «unidades por 1 EUR» (BCE, EURxxx=X) a `eur_per_unit`. */
export function aEurPorUnidad(unidadesPorEuro: string | number): string {
  const d = new D(unidadesPorEuro);
  if (!d.isFinite() || d.lte(0)) throw new Error(`Tipo de cambio no válido: ${unidadesPorEuro}`);
  return new D(1).div(d).toSignificantDigits(25).toString();
}
