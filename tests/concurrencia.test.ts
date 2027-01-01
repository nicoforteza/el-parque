/**
 * Concurrencia real: necesita un Postgres de verdad (PGlite solo tiene una conexión).
 *   DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
 * Crea y borra su propia base de datos. Sin DATABASE_URL se salta; en CI se ejecuta siempre.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL;
const nombre = `parque_${randomUUID().slice(0, 8)}`;
let raiz: pg.Client, pool: pg.Pool;

describe.skipIf(!url)("concurrencia en Postgres real", () => {
  beforeAll(async () => {
    raiz = new pg.Client(url);
    await raiz.connect();
    await raiz.query(`create database ${nombre}`);
    const u = new URL(url!);
    u.pathname = `/${nombre}`;
    pool = new pg.Pool({ connectionString: u.toString(), max: 12 });
    const entorno = readFileSync("supabase/pruebas/entorno_supabase.sql", "utf8")
      // Los roles son globales: puede que ya existan de otra ejecución.
      .replace(/create role (\w+)([^;]*);/g, "do $x$ begin create role $1$2; exception when duplicate_object then null; end $x$;");
    await pool.query(entorno);
    for (const f of readdirSync("supabase/migrations").sort()) await pool.query(readFileSync(`supabase/migrations/${f}`, "utf8"));
  });
  afterAll(async () => {
    await pool?.end();
    await raiz?.query(`drop database if exists ${nombre}`);
    await raiz?.end();
  });

  const alta = async (codigo: string) => {
    const id = randomUUID();
    await pool.query("insert into auth.users values ($1, $2)", [id, `${id}@example.test`]);
    await pool.query("select public.alta_usuario($1, $2, $3)", [id, `U${id.slice(0, 8)}`, codigo]);
    return id;
  };

  it("un código de un uso no da dos altas", async () => {
    await pool.query("insert into invitaciones (codigo, caduca_en) values ('UNO', '2100-01-01')");
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => alta("UNO")));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("ocho procesos a la vez sobre el mismo cierre ejecutan cada orden una sola vez", async () => {
    await pool.query("insert into invitaciones (codigo, usos_max, caduca_en) values ('GRUPO', 20, '2100-01-01')");
    const usuarios = await Promise.all(Array.from({ length: 6 }, () => alta("GRUPO")));
    const { rows: [a] } = await pool.query(`select public.guardar_activo('{"ticker":"FARO.MC","nombre":"Faro","tipo":"accion","bolsa":"XMAD",
      "bolsa_nombre":"Madrid","pais":"España","region":"Europa","divisa":"EUR","divisa_cotizacion":"EUR","unidades_por_divisa":"1",
      "zona_horaria":"Europe/Madrid","cierre_visto":"10","cierre_visto_fecha":"2027-01-01"}'::jsonb) as id`);
    // Un cierre dentro de dos segundos, para probar también los límites con el reloj real.
    const cierre = new Date(Date.now() + 2000), fecha = cierre.toISOString().slice(0, 10);
    const enviar = (u: string, importe: number) => pool.query(
      "select public.crear_orden($1, $2, 'compra', 'importe', $3, null, $4, $5, $5, $6)", [u, a.id, importe, fecha, cierre, randomUUID()]);
    await Promise.all(usuarios.flatMap((u) => [enviar(u, 60000), enviar(u, 50000), enviar(u, 30000)]));
    await new Promise((r) => setTimeout(r, 2100));
    await expect(enviar(usuarios[0], 1)).rejects.toThrow(/limite_pasado/);
    await pool.query("select public.guardar_mercado($1)", [JSON.stringify({ cierres: [{ activo_id: a.id, fecha, precio: "10", volumen: 1, fuente: "x" }] })]);
    const lote = JSON.stringify([{ activo_id: a.id, fecha, con_volumen: true, sig_fecha: fecha, sig_cierre: cierre, sig_limite: cierre }]);
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => pool.query("select public.procesar_cierre($1, $2)", [cierre, lote])));
    expect(r.filter((x) => x.status === "rejected")).toEqual([]);
    const { rows } = await pool.query("select estado, count(*)::int as n from ordenes group by 1 order by 1");
    expect(rows).toEqual([{ estado: "ejecutada", n: 12 }, { estado: "rechazada", n: 6 }]);
    expect((await pool.query("select count(*)::int as n from operaciones")).rows[0].n).toBe(12);
    expect((await pool.query("select * from public.verificar_integridad()")).rows).toEqual([]);
    expect((await pool.query("select min(efectivo)::numeric as m from carteras")).rows[0].m >= 0).toBe(true);
  });

  it("solo arranca una ejecución a la vez", async () => {
    const r = await Promise.all(Array.from({ length: 6 }, () => pool.query("select public.iniciar_ejecucion('programada') as id")));
    expect(r.filter((x) => x.rows[0].id != null)).toHaveLength(1);
  });
});
