import type { Fecha } from "./calendario";

export type CodigoError =
  | "ticker_invalido" | "no_encontrado" | "tipo_no_permitido" | "bolsa_no_admitida" | "divisa_no_admitida"
  | "sin_precio" | "sin_tipo_cambio" | "ajuste_incoherente" | "limitado" | "proveedor_caido";

export class ErrorMercado extends Error {
  override name = "ErrorMercado";
  constructor(public codigo: CodigoError, mensaje: string) {
    super(mensaje);
  }
  /** Por nombre y no por clase: al recargar módulos en desarrollo, la demo en memoria sigue lanzando la clase antigua. */
  static [Symbol.hasInstance](e: unknown) {
    return Error[Symbol.hasInstance](e) && (e as Error).name === "ErrorMercado";
  }
}

export interface FichaActivo {
  ticker: string;
  nombre: string;
  tipo: "accion" | "etf";
  bolsa: string;
  bolsaNombre: string;
  pais: string;
  region: string;
  divisa: string;
  divisaCotizacion: string;
  unidadesPorDivisa: number;
  zonaHoraria: string;
}

/** Un cierre tal y como estaba vigente ese día (sin ajustar por splits posteriores) y en la divisa principal. */
export interface Barra {
  fecha: Fecha;
  cierre: string;
  volumen: number | null;
}

export interface Historial {
  ficha: FichaActivo;
  barras: Barra[];
  splits: { fecha: Fecha; numerador: string; denominador: string }[];
  /** Importe por acción, en la divisa principal y en las acciones vigentes ese día. */
  dividendos: { fecha: Fecha; importe: string }[];
}

/** Un cierre vigente conocido de antes: sirve para comprobar si el proveedor ya ha ajustado la serie por un split. */
export interface Referencia {
  fecha: Fecha;
  precio: string;
}

/**
 * Contrato de un proveedor de precios. Quien lo implemente se encarga de tres cosas que el resto da por hechas:
 * precios sin ajustar, en divisa principal, y fechas de sesión en la zona horaria de la bolsa.
 */
export interface PriceProvider {
  readonly nombre: string;
  historial(ticker: string, desde: Fecha, referencia?: Referencia | null): Promise<Historial>;
}

export interface TipoCambio {
  divisa: string;
  fecha: Fecha;
  eurPorUnidad: string;
  fuente: string;
}

export interface FxProvider {
  readonly nombre: string;
  /** Tipos desde una fecha para las divisas pedidas. Las que no tenga, las omite. */
  tipos(divisas: string[], desde: Fecha): Promise<TipoCambio[]>;
}
