/**
 * Mundo ficticio del modo demo. Empresas, precios y tipos de cambio son inventados:
 * sirven para enseñar la aplicación, no describen ningún mercado real.
 */
import { randomUUID } from "./uuid";
import type { BaseLocal } from "./datos/pglite";
import { siguienteSesion, sumarDias, type Fecha } from "./mercado/calendario";
import { DivisasSimuladas, PreciosSimulados, type Rango, type ValorSimulado } from "./mercado/simulado";
import { enviarOrden } from "./ordenes";
import { validarActivo } from "./proceso/activos";
import { procesoNocturno } from "./proceso/nocturno";

const ORIGEN = "2026-06-01";

/** Generador determinista (mulberry32): la demo cuenta siempre la misma historia. */
function azar(semilla: number) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paseo aleatorio diario con deriva y volatilidad anuales. */
function paseo(inicio: number, deriva: number, vol: number, semilla: number, decimales = 2) {
  const r = azar(semilla), serie: number[] = [inicio];
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return (fecha: Fecha) => {
    const n = Math.max(0, Math.round((Date.parse(fecha) - Date.parse(ORIGEN)) / 864e5));
    while (serie.length <= n) serie.push(serie.at(-1)! * Math.exp(deriva / 365 + (vol / Math.sqrt(365)) * normal()));
    return Number(serie[n].toFixed(decimales));
  };
}

/** Apertura, mínimo y máximo inventados alrededor del cierre, siempre los mismos para cada valor y día. */
const rangoInventado = (ticker: string, precio: ValorSimulado["precio"]) => (fecha: Fecha): Rango => {
  const r = azar([...`${ticker}${fecha}`].reduce((s, c) => Math.imul(s, 31) + c.charCodeAt(0), 7));
  const cierre = precio(fecha) ?? 1, apertura = cierre * (1 + (r() - 0.5) * 0.02);
  return { apertura, minimo: Math.min(apertura, cierre) * (1 - r() * 0.012), maximo: Math.max(apertura, cierre) * (1 + r() * 0.012) };
};

const valor = (ticker: string, nombre: string, codigoBolsa: string, moneda: string, precio: ValorSimulado["precio"], mas: Partial<ValorSimulado> = {}) =>
  ({ ticker, nombre, codigoBolsa, moneda, precio, rango: rangoInventado(ticker, precio), ...mas });

export function mundoDemo(inicio: Fecha): { valores: ValorSimulado[]; divisas: Record<string, (f: Fecha) => number> } {
  const nube = paseo(412, 0.55, 0.3, 11);
  const split = siguienteSesion("XNYS", sumarDias(inicio, 110)).fecha;
  return {
    valores: [
      valor("MUNDO.DE", "ETF Mundo Entero Acumulación (ficticio)", "GER", "EUR", paseo(128, 0.16, 0.11, 3), { tipo: "ETF" }),
      valor("FARO.MC", "Faros del Cantábrico", "MCE", "EUR", paseo(18.4, 0.5, 0.24, 21), { dividendos: [{ fecha: siguienteSesion("XMAD", sumarDias(inicio, 33)).fecha, importe: 0.32 }] }),
      valor("OLIVAR.MC", "Olivar Renovables", "MCE", "EUR", paseo(7.25, -0.45, 0.33, 22)),
      valor("TELAR.PA", "Telares de Lyon", "PAR", "EUR", paseo(311, 0.25, 0.22, 23)),
      valor("NIEBLA.L", "Niebla & Hijos", "LSE", "GBp", paseo(842, 0.3, 0.2, 24, 1), { dividendos: [{ fecha: siguienteSesion("XLON", sumarDias(inicio, 21)).fecha, importe: 14.5 }] }),
      valor("RELOJ.SW", "Relojería Alpina", "EBS", "CHF", paseo(96, 0.1, 0.16, 25)),
      valor("NUBE", "Nube Cúbica", "NMS", "USD", (f) => (f < split ? nube(f) : Number((nube(f) / 4).toFixed(2))), { splits: [{ fecha: split, numerador: 4, denominador: 1 }] }),
      valor("LAGO", "Lago Mayor Foods", "NYQ", "USD", paseo(63.2, 0.2, 0.18, 27), { dividendos: [{ fecha: siguienteSesion("XNYS", sumarDias(inicio, 47)).fecha, importe: 0.41 }] }),
      valor("SAKURA.T", "Sakura Robótica", "JPX", "JPY", paseo(3480, 0.7, 0.3, 28, 0)),
      valor("JADE.TW", "Jade Semiconductores", "TAI", "TWD", paseo(655, 0.4, 0.34, 29, 0)),
      valor("TUCAN.SA", "Tucán Papel", "SAO", "BRL", paseo(41, -0.2, 0.3, 30)),
      valor("DUNA.SR", "Dunas del Golfo", "SAU", "SAR", paseo(33, 0.15, 0.2, 31)),
    ],
    divisas: {
      USD: paseo(1.16, 0.2, 0.07, 41, 4), GBP: paseo(0.868, -0.08, 0.05, 42, 5), CHF: paseo(0.934, -0.05, 0.04, 43, 4),
      JPY: paseo(178, 0.3, 0.08, 44, 2), TWD: paseo(35.4, -0.1, 0.06, 45, 3), BRL: paseo(6.3, 0.1, 0.12, 46, 4), SAR: paseo(4.35, 0.2, 0.07, 47, 4),
    },
  };
}

type Apunte = [dia: number, quien: string, ticker: string, lado: "compra" | "venta", modo: "importe" | "cantidad" | "todo", valor?: string];
const PARTICIPANTES: [string, number][] = [["Marta", 0], ["Álex", 0], ["Luis", 1], ["Carmen", 3], ["Jorge", 24], ["Inés", 118]];
const HISTORIA: Apunte[] = [
  [0, "Marta", "SAKURA.T", "compra", "importe", "24000"], [0, "Marta", "NUBE", "compra", "importe", "26000"], [1, "Marta", "FARO.MC", "compra", "importe", "20000"],
  [0, "Álex", "MUNDO.DE", "compra", "importe", "35000"], [1, "Álex", "NIEBLA.L", "compra", "importe", "18000"], [2, "Álex", "LAGO", "compra", "cantidad", "250"],
  [2, "Luis", "LAGO", "compra", "importe", "45000"], [2, "Luis", "NUBE", "compra", "importe", "30000"], [3, "Luis", "TUCAN.SA", "compra", "importe", "15000"],
  [4, "Carmen", "OLIVAR.MC", "compra", "importe", "30000"], [4, "Carmen", "TELAR.PA", "compra", "importe", "25000"], [5, "Carmen", "RELOJ.SW", "compra", "importe", "15000"],
  [25, "Jorge", "JADE.TW", "compra", "importe", "40000"], [25, "Jorge", "DUNA.SR", "compra", "importe", "12000"],
  [61, "Álex", "SAKURA.T", "compra", "importe", "12000"], [77, "Marta", "FARO.MC", "venta", "cantidad", "400"], [78, "Marta", "JADE.TW", "compra", "importe", "15000"],
  [103, "Carmen", "OLIVAR.MC", "venta", "todo"], [104, "Carmen", "SAKURA.T", "compra", "importe", "20000"], [119, "Inés", "MUNDO.DE", "compra", "importe", "60000"],
  [140, "Álex", "NUBE", "compra", "importe", "9000"], [160, "Luis", "TUCAN.SA", "venta", "todo"], [170, "Álex", "LAGO", "venta", "cantidad", "100"],
  [182, "Álex", "FARO.MC", "compra", "importe", "90000"], // se rechaza: no hay tanto efectivo
];
const DIAS = 197;

export interface Demo {
  base: BaseLocal; precios: PreciosSimulados; fx: DivisasSimuladas; usuario: string; ahora: () => Date;
  avanzar(): Promise<void>;
}

/** Juega seis meses y medio con el motor real y deja la partida lista para curiosear. */
export async function crearDemo(base: BaseLocal, hoy: Date): Promise<Demo> {
  const fin = hoy.toISOString().slice(0, 10) > "2028-10-01" ? "2028-10-01" : hoy.toISOString().slice(0, 10);
  const inicio = [sumarDias(fin, -DIAS), "2026-06-10"].sort().at(-1)!;
  const { valores, divisas } = mundoDemo(inicio);
  const ahora = () => base.ahora();
  const precios = new PreciosSimulados(valores, ahora);
  const fx = new DivisasSimuladas(divisas, ahora, (d) => (["TWD", "SAR"].includes(d) ? "Yahoo" : "BCE"));
  const db = base.cliente("servidor");
  const noche = (f: Fecha) => {
    base.reloj = new Date(`${f}T03:15:00Z`);
    return procesoNocturno({ db, precios, fx, ahora });
  };
  await base.pg.exec("insert into public.invitaciones (codigo, usos_max, usos, caduca_en) values ('DEMO', 50, 0, '2100-01-01')");

  const ids = new Map<string, string>();
  const activos = new Map<string, number>();
  const dias = [...new Set([...PARTICIPANTES.map((p) => p[1]), ...HISTORIA.map((h) => h[0])])].sort((a, b) => a - b);
  for (const d of dias) {
    const fecha = sumarDias(inicio, d);
    if (fecha >= fin) break;
    await noche(fecha);
    base.reloj = new Date(`${fecha}T08:00:00Z`);
    for (const [nombre] of PARTICIPANTES.filter((p) => p[1] === d)) {
      const id = randomUUID();
      ids.set(nombre, id);
      await base.pg.query("insert into auth.users values ($1, $2)", [id, `${id}@demo.invalid`]);
      await db.rpc("alta_usuario", { p_usuario: id, p_nombre: nombre, p_codigo: "DEMO" });
    }
    for (const [, quien, ticker, lado, modo, v] of HISTORIA.filter((h) => h[0] === d)) {
      if (!activos.has(ticker)) activos.set(ticker, (await validarActivo(db, precios, fx, ticker, ahora())).id);
      const r = await enviarOrden(db, { usuario: ids.get(quien)!, activoId: activos.get(ticker)!, lado, modo, valor: v, clave: randomUUID() }, ahora());
      if (!r.ok) throw new Error(`Demo: ${r.error}`);
    }
  }
  await noche(fin);
  base.reloj = new Date(`${fin}T08:30:00Z`);
  const usuario = ids.get("Álex")!;
  await base.pg.query("update public.perfiles set es_admin = true where id = $1", [usuario]);
  await base.pg.exec("update public.invitaciones set revocada_en = now() where codigo = 'DEMO'");
  await base.cliente({ usuario }).rpc("crear_invitacion", { p_usos: 3, p_dias: 14 });
  for (const [ticker, valorOrden] of [["TELAR.PA", "2500"], ["SAKURA.T", "1500"]]) {
    const id = (await validarActivo(db, precios, fx, ticker, ahora())).id;
    await enviarOrden(db, { usuario, activoId: id, lado: "compra", modo: "importe", valor: valorOrden, clave: randomUUID() }, ahora());
  }
  // Una orden limitada a la espera, un 1,5 % por debajo del último cierre.
  const mundo = await validarActivo(db, precios, fx, "MUNDO.DE", ahora());
  await enviarOrden(db, { usuario, activoId: mundo.id, lado: "compra", modo: "importe", valor: "1000",
    precioLimite: (Number(mundo.cierre.cierre) * 0.985).toFixed(2), clave: randomUUID() }, ahora());
  return {
    base, precios, fx, usuario, ahora,
    async avanzar() {
      const siguiente = sumarDias(ahora().toISOString().slice(0, 10), 1);
      await noche(siguiente);
      base.reloj = new Date(`${siguiente}T08:30:00Z`);
    },
  };
}
