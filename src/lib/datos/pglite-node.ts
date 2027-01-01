import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BaseLocal } from "./pglite";

/** Crea la base en memoria leyendo del disco las mismas migraciones que se aplican en Supabase. */
export async function crearBaseLocal(): Promise<BaseLocal> {
  const { PGlite } = await import("@electric-sql/pglite");
  const raiz = join(process.cwd(), "supabase");
  const leer = (...p: string[]) => readFileSync(join(raiz, ...p), "utf8");
  return BaseLocal.arrancar(new PGlite(), [
    leer("pruebas", "entorno_supabase.sql"),
    ...readdirSync(join(raiz, "migrations")).filter((f) => f.endsWith(".sql")).sort().map((f) => leer("migrations", f)),
    leer("pruebas", "reloj.sql"),
  ]);
}
