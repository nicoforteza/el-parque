/** Forma de lo que devuelven las funciones SQL de lectura. Los importes son texto: se formatean, no se recalculan. */
export interface Participante {
  cartera_id: string; nombre: string; soy_yo: boolean; fecha_base: string; fecha: string; provisional: boolean;
  total: string; efectivo: string; rentabilidad: string; rent_dia: string | null;
  /** [fecha, total en euros], un punto por día natural. */
  serie: [string, string][]; efecto_precio: string; efecto_divisa: string; dividendos: string; costes: string;
  operaciones: number; regiones: Record<string, string>;
}
export interface Grupo {
  fecha_datos: string | null; fecha_mercado: string | null; capital_inicial: string;
  tasa_sin_riesgo: string; participantes: Participante[];
}
export interface Posicion {
  activo_id: number; ticker: string; nombre: string; bolsa: string; region: string; divisa: string; cantidad: string;
  coste_medio_local: string; coste_medio_eur: string; precio: string; precio_fecha: string; eur_per_unit: string;
  tipo_fecha: string; tipo_fuente: string; valor_local: string; valor_eur: string; peso: string;
  efecto_precio: string; efecto_divisa: string;
}
export interface Orden {
  id: number; ticker: string; nombre: string; divisa: string; lado: "compra" | "venta"; modo: "importe" | "cantidad" | "todo";
  importe_eur: string | null; cantidad: string | null; estado: "pendiente" | "rechazada" | "cancelada" | "caducada";
  motivo: string | null; enviada_en: string; fecha_sesion: string; cierre_previsto: string; limite_en: string; cancelable: boolean;
  /** Solo en las limitadas: precio en la divisa del activo y, si se pidió, cuándo se canceló. */
  precio_limite: string | null; cancelar_en: string | null;
}
export interface Operacion {
  id: number; ticker: string; nombre: string; tipo: "compra" | "venta" | "split" | "dividendo"; fecha_sesion: string;
  cantidad: string; delta_cantidad: string; precio_local: string | null; divisa: string; eur_per_unit: string | null;
  tipo_cambio_fecha: string | null; tipo_cambio_fuente: string | null; importe_local: string | null; importe_eur: string | null;
  comision_eur: string; coste_cambio_eur: string; efecto_precio_eur: string | null; efecto_divisa_eur: string | null;
}
export interface PuntoSerie { fecha: string; total: string; provisional: boolean }
export interface CarteraVista {
  cartera_id: string; nombre: string; soy_yo: boolean; fecha_base: string; efectivo: string; total: string;
  capital_inicial: string; valoracion: { fecha: string; provisional: boolean } | null;
  tasa_sin_riesgo: string; posiciones: Posicion[];
  realizado: { efecto_precio: string; efecto_divisa: string; dividendos: string; comisiones: string; costes_cambio: string };
  ordenes: Orden[]; operaciones: Operacion[]; serie: PuntoSerie[];
}
export interface Sesion {
  id: string; nombre: string; es_admin: boolean; cartera_id: string; efectivo: string; comision: string; coste_cambio: string;
  sesiones_caducidad: number; capital_inicial: string; fecha_datos: string | null;
}
export interface Ejecucion {
  id: number; origen: "programada" | "manual"; estado: "en_curso" | "correcta" | "con_avisos" | "fallida";
  iniciada_en: string; terminada_en: string | null;
  resumen: { dia?: string; activos?: number; cierres?: number; ejecutadas?: number; dias_valorados?: number; segundos?: number; error?: string };
  incidencias: { gravedad: "aviso" | "error"; codigo: string; ticker: string | null; mensaje: string }[];
}
export interface AdminVista {
  invitaciones: { id: number; codigo: string; usos: number; usos_max: number; caduca_en: string; revocada_en: string | null; activa: boolean }[];
  participantes: { id: string; nombre: string; es_admin: boolean; creado_en: string }[];
  ejecuciones: Ejecucion[];
}
