/**
 * Titulares por plantilla: el mismo dato da siempre la misma frase. Enuncian el hallazgo, no el tema.
 * Se comparan las cifras ya redondeadas a un decimal, que son las que ve el lector.
 */
import { eurCero, porcentaje } from "./formato";
import type { CarteraVista, Participante } from "./tipos-vista";

const red = (fraccion: string | number | null) => Math.round(Number(fraccion ?? 0) * 1000) / 10;
const pct = (puntos: number) => porcentaje(Math.abs(puntos) / 100, 1).replace(",0", "");
const NUMEROS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];

function puntos(d: number): string {
  const a = Math.round(Math.abs(d) * 10) / 10;
  if (Number.isInteger(a) && a >= 1 && a <= 10) return a === 1 ? "un punto" : `${NUMEROS[a]} puntos`;
  return `${String(a).replace(".", ",")} puntos`;
}

function frenteAlIndice(r: number, indice: string | null): string {
  if (indice == null) return "";
  const d = Math.round((r - red(indice)) * 10) / 10;
  if (d === 0) return ", igual que el índice";
  return `, ${puntos(d)} por ${d > 0 ? "encima" : "debajo"} del índice`;
}

const lista = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} ${/^h?i(?!e)/i.test(n.at(-1)!) ? "e" : "y"} ${n.at(-1)}`);

export function titularGrupo(ps: Participante[], hayDatos: boolean): string {
  if (ps.length === 0) return "La redacción está vacía: aún no hay participantes";
  if (!hayDatos) return "Todo listo: la primera valoración llega esta noche";
  const orden = [...ps].sort((a, b) => Number(b.rentabilidad) - Number(a.rentabilidad));
  const primero = orden[0], r = red(primero.rentabilidad);
  if (ps.length === 1) {
    if (r === 0) return `${primero.nombre} sigue donde empezó${frenteAlIndice(r, primero.indice_rentabilidad)}`;
    return `${primero.nombre} ${r > 0 ? "gana" : "pierde"} un ${pct(r)}${frenteAlIndice(r, primero.indice_rentabilidad)}`;
  }
  const cabeza = orden.filter((p) => red(p.rentabilidad) === r);
  if (cabeza.length === ps.length && r === 0) return "Empate a cero: nadie ha ganado ni perdido todavía";
  const tono = r > 0 ? `con un ${pct(r)}` : r < 0 ? `con una pérdida del ${pct(r)}` : "sin ganar ni perder";
  if (cabeza.length > 3) return `${cabeza.length} participantes empatan en cabeza ${tono}`;
  if (cabeza.length > 1) return `${lista(cabeza.map((p) => p.nombre))} empatan en cabeza ${tono}`;
  if (r < 0) return `Todos pierden: ${primero.nombre} es quien menos, un ${pct(r)}${frenteAlIndice(r, primero.indice_rentabilidad)}`;
  return `${primero.nombre} lidera ${tono}${frenteAlIndice(r, primero.indice_rentabilidad)}`;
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
  const ultimo = c.serie.at(-1);
  const indice = ultimo?.indice && c.serie.length > 1 ? String(Number(ultimo.indice) / Number(c.capital_inicial) - 1) : null;
  if (c.operaciones.length === 0) return c.soy_yo ? "Aún no has invertido: todo está en efectivo" : `${c.nombre} aún no ha invertido`;
  if (r === 0) return `${sujeto} vale lo mismo que al empezar${frenteAlIndice(r, indice)}`;
  return `${sujeto} ${r > 0 ? "gana" : "pierde"} un ${pct(r)}${frenteAlIndice(r, indice)}`;
}

/** Titular de la evolución: cuántos días de los valorados ha ido por delante. */
export function titularEvolucion(c: CarteraVista): string {
  const s = c.serie.slice(1).filter((p) => p.indice != null);
  if (s.length === 0) return "La comparación empieza con la próxima valoración";
  const delante = s.filter((p) => Number(p.total) > Number(p.indice)).length;
  const parte = Math.round((delante / s.length) * 100);
  if (delante === 0) return "Nunca ha ido por delante del índice";
  if (delante === s.length) return "Siempre por delante del índice";
  return `Por delante del índice el ${parte} % de los días`.replace(" %", "\u00a0%");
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
