import type { PGlite, Transaction } from "@electric-sql/pglite";
import { ErrorDatos, type BaseDatos, type Identidad } from "./base";

/** Postgres en memoria con las migraciones reales. Solo para tests y modo demo. */
export class BaseLocal {
  private constructor(readonly pg: PGlite) {}
  /** Reloj del juego; null = hora real. */
  reloj: Date | null = null;

  /** Arranca con los ficheros SQL en orden: entorno de Supabase, migraciones y reloj. */
  static async arrancar(pg: PGlite, sql: string[]): Promise<BaseLocal> {
    const base = new BaseLocal(pg);
    for (const fichero of sql) await base.pg.exec(fichero);
    return base;
  }

  ahora = () => this.reloj ?? new Date();

  /** Ejecuta algo con el rol y la identidad que tendría en Supabase, y con el reloj del juego. */
  async como<T>(quien: Identidad | "anonimo", f: (tx: Transaction) => Promise<T>): Promise<T> {
    const rol = quien === "servidor" ? "service_role" : quien === "anonimo" ? "anon" : "authenticated";
    return this.pg.transaction(async (tx) => {
      await tx.query("select set_config('prueba.ahora', $1, true), set_config('request.jwt.claims', $2, true)", [
        this.reloj?.toISOString() ?? "", typeof quien === "object" ? JSON.stringify({ sub: quien.usuario }) : "",
      ]);
      await tx.exec(`set local role ${rol}`);
      return f(tx);
    }) as Promise<T>;
  }

  cliente(quien: Identidad | "anonimo"): BaseDatos {
    return {
      rpc: async <T>(funcion: string, args: Record<string, unknown> = {}): Promise<T> => {
        if (!/^[a-z_]+$/.test(funcion)) throw new Error("Nombre de función no válido");
        const claves = Object.keys(args);
        const lista = claves.map((k, i) => `${k} => $${i + 1}`).join(", ");
        try {
          return await this.como(quien, async (tx) => {
            const conjunto = (await tx.query<{ r: boolean }>(
              "select proretset as r from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [funcion])).rows[0]?.r;
            const r = await tx.query<{ v: unknown }>(`select to_jsonb(x) as v from public.${funcion}(${lista}) x`,
              claves.map((k) => args[k]));
            return (conjunto ? r.rows.map((x) => x.v) : (r.rows[0]?.v ?? null)) as T;
          });
        } catch (e) {
          throw new ErrorDatos(funcion, (e as Error).message, (e as { code?: string }).code);
        }
      },
    };
  }
}
