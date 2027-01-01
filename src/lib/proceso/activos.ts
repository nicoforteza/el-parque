import type { BaseDatos } from "../datos/base";
import { sumarDias } from "../mercado/calendario";
import { diaBce } from "../mercado/bce";
import { ErrorMercado, type Barra, type FichaActivo, type FxProvider, type PriceProvider, type TipoCambio } from "../mercado/tipos";

export const filaTipo = (t: TipoCambio) => ({ divisa: t.divisa, fecha: t.fecha, eur_per_unit: t.eurPorUnidad, fuente: t.fuente });

export const filaActivo = (f: FichaActivo, b: Barra) => ({
  ticker: f.ticker, nombre: f.nombre.slice(0, 120), tipo: f.tipo, bolsa: f.bolsa, bolsa_nombre: f.bolsaNombre, pais: f.pais,
  region: f.region, divisa: f.divisa, divisa_cotizacion: f.divisaCotizacion,
  unidades_por_divisa: String(f.unidadesPorDivisa), zona_horaria: f.zonaHoraria,
  cierre_visto: b.cierre, cierre_visto_fecha: b.fecha,
});

/**
 * ¿Ya se sabe qué tipo corresponde a esa fecha? Sí, si está el de ese día o uno posterior.
 * Si no, solo en los días en que la fuente no publica: entonces vale el último anterior.
 */
export function tipoDefinitivo(tipos: TipoCambio[], divisa: string, fecha: string): boolean {
  if (divisa === "EUR") return true;
  const suyos = tipos.filter((t) => t.divisa === divisa);
  const ultimo = suyos.reduce((m, t) => (t.fecha > m ? t.fecha : m), "");
  if (ultimo >= fecha) return suyos.some((t) => t.fecha <= fecha && t.fecha >= sumarDias(fecha, -10));
  if (!ultimo || ultimo < sumarDias(fecha, -10)) return false;
  // Entre el último tipo y la fecha no debe haber ningún día con publicación prevista.
  for (let d = sumarDias(ultimo, 1); d <= fecha; d = sumarDias(d, 1)) if (diaBce(d)) return false;
  return true;
}

export interface ActivoValidado {
  id: number;
  ficha: FichaActivo;
  cierre: Barra;
  tipo: { eurPorUnidad: string; fecha: string; fuente: string };
}

/** Comprueba un ticker con el proveedor y lo da de alta. Sin precio o sin tipo de cambio fiable, lo rechaza. */
export async function validarActivo(
  db: BaseDatos, precios: PriceProvider, fx: FxProvider, ticker: string, ahora: Date,
): Promise<ActivoValidado> {
  const hoy = ahora.toISOString().slice(0, 10);
  const h = await precios.historial(ticker, sumarDias(hoy, -20));
  // El último cierre de un día completo; la barra de la sesión en curso no es un cierre.
  const cierre = h.barras.filter((b) => b.fecha < hoy).at(-1);
  if (!cierre) throw new ErrorMercado("sin_precio", `${h.ficha.ticker} no tiene cierres en las últimas semanas.`);

  let tipo = { eurPorUnidad: "1", fecha: cierre.fecha, fuente: "EUR" };
  if (h.ficha.divisa !== "EUR") {
    let t = await db.rpc<typeof tipo | null>("ultimo_tipo", { p_divisa: h.ficha.divisa });
    if (!t || t.fecha < sumarDias(hoy, -6)) {
      const tipos = await fx.tipos([h.ficha.divisa], sumarDias(hoy, -20));
      if (tipos.length) await db.rpc("guardar_mercado", { p: { tipos: tipos.map(filaTipo) } });
      const reciente = tipos.sort((x, y) => x.fecha.localeCompare(y.fecha)).at(-1);
      t = reciente && reciente.fecha >= sumarDias(hoy, -10) ? reciente : null;
    }
    if (!t) {
      throw new ErrorMercado("sin_tipo_cambio",
        `No hay un tipo de cambio fiable para ${h.ficha.divisa}, así que ${h.ficha.ticker} no se puede comprar.`);
    }
    tipo = { eurPorUnidad: t.eurPorUnidad, fecha: t.fecha, fuente: t.fuente };
  }
  const id = await db.rpc<number>("guardar_activo", { p: filaActivo(h.ficha, cierre) });
  return { id, ficha: h.ficha, cierre, tipo };
}
