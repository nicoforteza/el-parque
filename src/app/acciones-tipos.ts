export interface Mensaje { aviso?: string; error?: string }

export interface ActivoComprobado {
  activoId: number; ticker: string; nombre: string; tipo: "accion" | "etf"; bolsa: string; pais: string;
  divisa: string; cotizaEn: string; cierre: string; cierreFecha: string;
  eurPorUnidad: string; tipoFecha: string; tipoFuente: string;
  cierreSesion: string; limite: string; limiteEs: "cierre" | "apertura";
  comision: string; costeCambio: string; efectivo: string; tengo: string;
}
export type RespuestaTicker = { ok: true; activo: ActivoComprobado } | { ok: false; error: string };
export type RespuestaOrden = { ok: true; cierre: string; limite: string } | { ok: false; error: string };
