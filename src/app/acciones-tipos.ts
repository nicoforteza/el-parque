export interface Mensaje { aviso?: string; error?: string }

export interface ActivoComprobado {
  activoId: number; ticker: string; nombre: string; tipo: "accion" | "etf"; bolsa: string; pais: string;
  divisa: string; cotizaEn: string; cierre: string; cierreFecha: string;
  eurPorUnidad: string; tipoFecha: string; tipoFuente: string;
  cierreSesion: string; limite: string; limiteEs: "cierre" | "apertura";
  /** Primera sesión que cuenta para una orden limitada, y si ya ha abierto. */
  limitada: { abierta: boolean; apertura: string };
  comision: string; costeCambio: string; efectivo: string; tengo: string;
}
export type RespuestaTicker = { ok: true; activo: ActivoComprobado } | { ok: false; error: string };
export type RespuestaOrden = { ok: true; cierre: string } | { ok: false; error: string };
