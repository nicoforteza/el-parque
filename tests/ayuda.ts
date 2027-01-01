import { randomUUID } from "node:crypto";
import type { BaseLocal } from "@/lib/datos/pglite";
import { crearBaseLocal } from "@/lib/datos/pglite-node";
import { DivisasSimuladas, PreciosSimulados, type ValorSimulado } from "@/lib/mercado/simulado";
import { sumarDias, type Fecha } from "@/lib/mercado/calendario";
import { enviarOrden, type PeticionOrden } from "@/lib/ordenes";
import { validarActivo } from "@/lib/proceso/activos";
import { procesoNocturno } from "@/lib/proceso/nocturno";

export const INDICE: ValorSimulado = {
  ticker: "VWCE.DE", nombre: "Índice mundial inventado", tipo: "ETF", codigoBolsa: "GER", moneda: "EUR", precio: () => 100,
};

/** Precio por tramos: el último cuya fecha ya ha llegado. */
export const tramos = (t: Record<Fecha, number>) => (f: Fecha) =>
  Object.entries(t).sort().reduce((v, [d, p]) => (d <= f ? p : v), Object.values(t)[0]);

export const num = Number;

/** Un juego completo con datos inventados y reloj manual, sobre Postgres real (PGlite). */
export class Juego {
  constructor(
    readonly base: BaseLocal, readonly precios: PreciosSimulados, readonly fx: DivisasSimuladas,
  ) {}

  static async crear(valores: ValorSimulado[], divisas: Record<string, (f: Fecha) => number> = {},
    fuente?: (d: string) => string) {
    const base = await crearBaseLocal();
    const ahora = () => base.ahora();
    const j = new Juego(base, new PreciosSimulados([INDICE, ...valores], ahora), new DivisasSimuladas(divisas, ahora, fuente));
    return j;
  }

  get servidor() { return this.base.cliente("servidor"); }
  hora(iso: string) { this.base.reloj = new Date(iso); }
  sql = async <T = Record<string, unknown>>(q: string, p: unknown[] = []) => (await this.base.pg.query<T>(q, p)).rows;

  async alta(nombre: string): Promise<string> {
    const id = randomUUID();
    await this.sql("insert into auth.users values ($1, $2)", [id, `${nombre.toLowerCase()}@example.test`]);
    const codigo = `PRUEBA${nombre.toUpperCase()}`;
    await this.sql("insert into invitaciones (codigo, caduca_en) values ($1, '2100-01-01')", [codigo]);
    await this.servidor.rpc("alta_usuario", { p_usuario: id, p_nombre: nombre, p_codigo: codigo });
    return id;
  }

  async activo(ticker: string) {
    return (await validarActivo(this.servidor, this.precios, this.fx, ticker, this.base.ahora())).id;
  }

  async orden(usuario: string, ticker: string, lado: "compra" | "venta", modo: PeticionOrden["modo"], valor?: string) {
    const [a] = await this.sql<{ id: number }>("select id from activos where ticker = $1", [ticker]);
    const r = await enviarOrden(this.servidor,
      { usuario, activoId: a?.id ?? (await this.activo(ticker)), lado, modo, valor, clave: randomUUID() }, this.base.ahora());
    if (!r.ok) throw new Error(r.error);
    return r;
  }

  /** Ejecuta el proceso la madrugada siguiente a una fecha. */
  async noche(dia: Fecha) {
    this.hora(`${sumarDias(dia, 1)}T03:15:00Z`);
    return this.proceso();
  }
  proceso() {
    return procesoNocturno({ db: this.servidor, precios: this.precios, fx: this.fx, ahora: () => this.base.ahora() });
  }

  cartera = (usuario: string, cartera?: string) =>
    this.base.cliente({ usuario }).rpc<Cartera>("leer_cartera", { p_cartera: cartera ?? null });
  grupo = (usuario: string) => this.base.cliente({ usuario }).rpc<{ fecha_datos: string; participantes: Record<string, string>[] }>("leer_grupo");
  async estadoOrden(id: number) {
    return (await this.sql<{ estado: string; motivo: string | null; fecha: string; intentos: number }>(
      "select estado, motivo, fecha_sesion::text as fecha, intentos from ordenes where id = $1", [id]))[0];
  }
  /** Comprueba que el registro explica el estado. */
  integridad = () => this.servidor.rpc<unknown[]>("verificar_integridad");
  /** Huella del registro, para comparar antes y después de repetir algo. */
  async huella() {
    const [r] = await this.sql(`select
      (select json_agg(o order by o.id) from (select id, cartera_id, tipo, delta_cantidad, importe_eur from operaciones) o) as ops,
      (select json_agg(m order by m.id) from (select id, tipo, importe_eur from movimientos_efectivo) m) as movs,
      (select json_agg(c order by c.id) from (select id, efectivo from carteras) c) as carteras,
      (select json_agg(v order by v.cartera_id, v.fecha) from (select cartera_id, fecha, total, provisional from valoraciones) v) as vals`);
    return JSON.stringify(r);
  }
}

export interface Cartera {
  cartera_id: string; efectivo: string; total: string;
  posiciones: Record<string, string>[]; ordenes: Record<string, string>[]; operaciones: Record<string, string>[];
  realizado: Record<string, string>; serie: { fecha: string; total: string; indice: string | null; provisional: boolean }[];
}

/** Efecto precio + efecto divisa = Q × (P1·X1 − P0·X0). */
export function descuadre(p: Record<string, string>) {
  const q = num(p.cantidad), p0 = num(p.coste_medio_local), x0 = num(p.coste_medio_eur) / p0;
  return num(p.efecto_precio) + num(p.efecto_divisa) - q * (num(p.precio) * num(p.eur_per_unit) - p0 * x0);
}
