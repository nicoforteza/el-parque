/** Como quién se llama a la base de datos. `servidor` equivale al rol service_role de Supabase. */
export type Identidad = { usuario: string } | "servidor";

/**
 * Única puerta a la base de datos: llamar a una función SQL por su nombre.
 * Hay dos implementaciones: Supabase (producción) y PGlite (tests y modo demo), con las mismas migraciones.
 */
export interface BaseDatos {
  rpc<T = unknown>(funcion: string, args?: Record<string, unknown>): Promise<T>;
}

export class ErrorDatos extends Error {
  override name = "ErrorDatos";
  constructor(public funcion: string, mensaje: string, public codigo?: string) {
    super(mensaje);
  }
  /** Por nombre y no por clase, igual que `ErrorMercado`. */
  static [Symbol.hasInstance](e: unknown) {
    return Error[Symbol.hasInstance](e) && (e as Error).name === "ErrorDatos";
  }
}
