import type { Fecha, Sesion } from "../mercado/calendario";
import { enParalelo } from "../mercado/red";
import { ErrorMercado, type Historial, type PriceProvider } from "../mercado/tipos";

/** Lo que hay que saber de una orden limitada pendiente para decidir qué precios necesita. */
export interface LimitadaPendiente { fecha_sesion: Fecha; enviada_en: string; cancelar_en: string | null }

interface ActivoConLimitadas { id: number; ticker: string; limitadas: LimitadaPendiente[] }
export interface FilaTramo {
  activo_id: number; fecha: Fecha; inicio: string; fin: string; apertura: string; minimo: string; maximo: string;
}

/** ¿Alguna orden estuvo activa solo una parte de esta sesión? Misma regla que `privado.ventana_parcial`. */
export const necesitaTramos = (limitadas: LimitadaPendiente[], s: Sesion) =>
  limitadas.some((o) => {
    if (o.fecha_sesion > s.fecha) return false;
    const enviada = Date.parse(o.enviada_en), cancelada = o.cancelar_en ? Date.parse(o.cancelar_en) : Infinity;
    return enviada < s.cierre.getTime() && cancelada > s.apertura.getTime()
      && (enviada > s.apertura.getTime() || cancelada < s.cierre.getTime());
  });

/** Descarga los precios de 5 minutos de las sesiones que los necesitan. Si faltan, avisa y las órdenes siguen activas. */
export async function descargarTramos(
  precios: PriceProvider, activos: ActivoConLimitadas[], pendientes: Map<number, Sesion[]>, historiales: Map<number, Historial>,
  aLaVez: number, avisar: (ticker: string, mensaje: string) => Promise<void>,
): Promise<FilaTramo[]> {
  const peticiones = activos.flatMap((activo) => {
    const historial = historiales.get(activo.id);
    if (!historial) return [];
    const negociadas = new Set(historial.barras.filter((b) => (b.volumen ?? 0) > 0).map((b) => b.fecha));
    return pendientes.get(activo.id)!
      .filter((s) => negociadas.has(s.fecha) && necesitaTramos(activo.limitadas, s))
      .map((sesion) => ({ activo, historial, sesion }));
  });
  const filas: FilaTramo[] = [];
  await enParalelo(peticiones, aLaVez, async ({ activo, historial, sesion }) => {
    try {
      const tramos = await precios.intradia(historial, sesion);
      if (!tramos.length) throw new ErrorMercado("sin_precio", "El proveedor no ha devuelto ninguno.");
      filas.push(...tramos.map((t) => ({ activo_id: activo.id, fecha: sesion.fecha, ...t })));
    } catch (e) {
      await avisar(activo.ticker, `Faltan los precios de 5 minutos del ${sesion.fecha}: las órdenes limitadas enviadas o canceladas ese día no se ejecutan en esa sesión. ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  return filas;
}
