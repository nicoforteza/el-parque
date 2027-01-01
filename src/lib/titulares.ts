/**
 * Titulares por plantilla: el mismo dato da siempre la misma frase. Enuncian el hallazgo, no el tema.
 * Se comparan las cifras ya redondeadas a un decimal, que son las que ve el lector.
 */
import { eurCero, fechaDia, porcentaje } from "./formato";
import { PERIODOS, type Periodo } from "./rendimiento";
import type { CarteraVista, Participante } from "./tipos-vista";

const red = (fraccion: string | number | null) => Math.round(Number(fraccion ?? 0) * 1000) / 10;
const pct = (puntos: number) => porcentaje(Math.abs(puntos) / 100, 1).replace(",0", "");
const NUMEROS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];

function puntos(d: number): string {
  const a = Math.round(Math.abs(d) * 10) / 10;
  if (Number.isInteger(a) && a >= 1 && a <= 10) return a === 1 ? "un punto" : `${NUMEROS[a]} puntos`;
  return `${String(a).replace(".", ",")} puntos`;
}

const lista = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} ${/^h?i(?!e)/i.test(n.at(-1)!) ? "e" : "y"} ${n.at(-1)}`);

/** Titular de la clasificación en el periodo elegido. */
export function titularGrupo(ps: { nombre: string; rentabilidad: number }[], hayDatos: boolean, periodo: Periodo = "MAX"): string {
  if (ps.length === 0) return "La redacción está vacía: aún no hay participantes";
  if (!hayDatos) return "Todo listo: la primera valoración llega esta noche";
  const frase = periodo === "MAX" ? "" : PERIODOS.find((p) => p.clave === periodo)!.frase;
  const orden = [...ps].sort((a, b) => b.rentabilidad - a.rentabilidad);
  const primero = orden[0], r = red(primero.rentabilidad), en = frase && ` en ${frase}`;
  if (ps.length === 1) return r === 0 ? `${primero.nombre} no gana ni pierde${en}` : `${primero.nombre} ${r > 0 ? "gana" : "pierde"} un ${pct(r)}${en}`;
  const cabeza = orden.filter((p) => red(p.rentabilidad) === r);
  if (cabeza.length === ps.length && r === 0) return `Empate a cero: nadie gana ni pierde${en}`;
  const tono = r > 0 ? `con un ${pct(r)}` : r < 0 ? `con una pérdida del ${pct(r)}` : "sin ganar ni perder";
  if (cabeza.length > 3) return `${cabeza.length} participantes empatan en cabeza${en} ${tono}`;
  if (cabeza.length > 1) return `${lista(cabeza.map((p) => p.nombre))} empatan en cabeza${en} ${tono}`;
  const segundo = orden[1], ventaja = `${puntos(r - red(segundo.rentabilidad))} mejor que ${segundo.nombre}`;
  if (r < 0) return `Todos pierden${en}: ${primero.nombre} es quien menos, un ${pct(r)}`;
  return `${primero.nombre} lidera${frase && ` ${frase}`} ${tono}, ${ventaja}`;
}

export function titularEfectos(ps: Participante[]): string {
  const suma = (k: "efecto_precio" | "efecto_divisa") => Math.round(ps.reduce((s, p) => s + Number(p[k]), 0));
  const precio = suma("efecto_precio"), divisa = suma("efecto_divisa");
  if (ps.every((p) => p.operaciones === 0)) return "Nadie ha invertido todavía";
  const verbo = (n: number, v: [string, string]) => (n >= 0 ? v[0] : v[1]);
  const quien = ps.length === 1 ? "" : " al grupo";
  if (divisa === 0) return `Las acciones ${verbo(precio, ["suman", "restan"])} ${eurCero(Math.abs(precio))}${quien}; las divisas, nada`;
  if (precio >= 0 === divisa >= 0) {
    return `Acciones y divisas ${verbo(precio, ["suman", "restan"])} a la vez: ${eurCero(Math.abs(precio))} y ${eurCero(Math.abs(divisa))}`;
  }
  return `Las acciones ${verbo(precio, ["suman", "restan"])} ${eurCero(Math.abs(precio))}${quien} y las divisas ${verbo(divisa, ["suman", "restan"])} ${eurCero(Math.abs(divisa))}`;
}

export function titularRegiones(ps: Participante[]): string {
  const total = ps.reduce((s, p) => s + Number(p.total), 0);
  if (total <= 0) return "Sin datos de reparto todavía";
  const pesos: Record<string, number> = { efectivo: ps.reduce((s, p) => s + Number(p.efectivo), 0) };
  for (const p of ps) for (const [r, v] of Object.entries(p.regiones)) pesos[r] = (pesos[r] ?? 0) + Number(v);
  const [mayor, v] = Object.entries(pesos).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const peso = pct(red(v / total));
  if (mayor === "efectivo") return v === total ? "Todo el dinero sigue en efectivo" : `El efectivo pesa más que ninguna región: un ${peso}`;
  return `${mayor} es la región con más peso: un ${peso}`;
}

export function titularCartera(c: CarteraVista): string {
  const r = red(Number(c.total) / Number(c.capital_inicial) - 1);
  const sujeto = c.soy_yo ? "Tu cartera" : `La cartera de ${c.nombre}`;
  if (c.operaciones.length === 0) return c.soy_yo ? "Aún no has invertido: todo está en efectivo" : `${c.nombre} aún no ha invertido`;
  if (r === 0) return `${sujeto} vale lo mismo que al empezar`;
  return `${sujeto} ${r > 0 ? "gana" : "pierde"} un ${pct(r)} desde el alta`;
}

/** Titular de la evolución: a qué distancia está de su máximo. */
export function titularEvolucion(c: CarteraVista): string {
  if (c.serie.length < 2) return "La línea empieza con la próxima valoración";
  const maximo = c.serie.reduce((m, p) => (Number(p.total) >= Number(m.total) ? p : m));
  const caida = red(Number(c.serie.at(-1)!.total) / Number(maximo.total) - 1);
  return caida === 0 ? "En su máximo desde el alta" : `Un ${pct(caida)} por debajo de su máximo, del ${fechaDia(maximo.fecha)}`;
}

const PLURAL: Record<string, string> = {
  EUR: "euros", USD: "dólares", GBP: "libras", JPY: "yenes", CHF: "francos suizos", CAD: "dólares canadienses",
  AUD: "dólares australianos", HKD: "dólares de Hong Kong", CNY: "yuanes", SEK: "coronas suecas", NOK: "coronas noruegas",
  DKK: "coronas danesas", PLN: "eslotis", KRW: "wones", INR: "rupias", BRL: "reales", MXN: "pesos mexicanos",
};

/** `clave` es un código de divisa, una región o «Efectivo». */
export function titularExposicion(peso: number, clave: string, tipo: "divisa" | "region"): string {
  const p = pct(red(peso));
  if (tipo === "divisa") return `El ${p} del valor está en ${PLURAL[clave] ?? clave}`;
  return clave === "Efectivo" ? `El ${p} sigue en efectivo` : `${clave} concentra el ${p}`;
}
