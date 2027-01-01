import { diaSemana, sumarDias, type Fecha } from "./calendario";
import { aEurPorUnidad } from "./divisas";
import { conReintentos } from "./red";
import { ErrorMercado, type FxProvider, type TipoCambio } from "./tipos";

const BASE = "https://www.ecb.europa.eu/stats/eurofxref/";

/** Lee el XML del BCE, que publica unidades de divisa por 1 EUR, e invierte cada tipo una sola vez. */
export function leerXmlBce(xml: string): TipoCambio[] {
  const salida: TipoCambio[] = [];
  for (const dia of xml.matchAll(/<Cube\s+time=["'](\d{4}-\d{2}-\d{2})["']\s*>([\s\S]*?)<\/Cube>/g)) {
    for (const t of dia[2].matchAll(/<Cube\s+currency=["']([A-Z]{3})["']\s+rate=["']([\d.]+)["']\s*\/>/g)) {
      salida.push({ divisa: t[1], fecha: dia[1], eurPorUnidad: aEurPorUnidad(t[2]), fuente: "BCE" });
    }
  }
  return salida;
}

/** Domingo de Pascua (algoritmo de Meeus/Jones/Butcher). */
function pascua(anio: number): Fecha {
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** ¿Publica tipos el BCE ese día? No lo hace en fin de semana ni en los cierres de TARGET. */
export function diaBce(fecha: Fecha): boolean {
  if (diaSemana(fecha) > 5) return false;
  const p = pascua(Number(fecha.slice(0, 4)));
  return !["01-01", "05-01", "12-25", "12-26"].includes(fecha.slice(5)) && fecha !== sumarDias(p, -2) && fecha !== sumarDias(p, 1);
}

export class BceDivisas implements FxProvider {
  readonly nombre = "BCE";
  constructor(private traer: typeof fetch = fetch, private ahora: () => Date = () => new Date(), private esperaBase = 1000) {}

  async tipos(divisas: string[], desde: Fecha): Promise<TipoCambio[]> {
    const hace85 = sumarDias(this.ahora().toISOString().slice(0, 10), -85);
    const fichero = desde >= hace85 ? "eurofxref-hist-90d.xml" : "eurofxref-hist.xml";
    const todos = await conReintentos(async () => {
      const r = await this.traer(BASE + fichero, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
      if (!r.ok) throw new ErrorMercado("proveedor_caido", `El BCE responde ${r.status}.`);
      const tipos = leerXmlBce(await r.text());
      if (tipos.length === 0) throw new ErrorMercado("proveedor_caido", "El fichero de tipos del BCE ha llegado vacío.");
      return tipos;
    }, { esperaBase: this.esperaBase });
    return todos.filter((t) => t.fecha >= desde && divisas.includes(t.divisa));
  }
}

/** El BCE manda; lo que no publique, a Yahoo. Una divisa suspendida por el BCE (como el rublo) cuenta como no publicada. */
export class DivisasCombinadas implements FxProvider {
  readonly nombre = "BCE y Yahoo Finance";
  constructor(private bce: FxProvider, private resto: FxProvider) {}

  async tipos(divisas: string[], desde: Fecha): Promise<TipoCambio[]> {
    const pedidas = [...new Set(divisas)].filter((d) => d !== "EUR");
    if (pedidas.length === 0) return [];
    const delBce = await this.bce.tipos(pedidas, desde);
    const ultimo = delBce.reduce((m, t) => (t.fecha > m ? t.fecha : m), "");
    const vivas = new Set(delBce.filter((t) => t.fecha === ultimo).map((t) => t.divisa));
    const faltan = pedidas.filter((d) => !vivas.has(d));
    const otras = faltan.length ? await this.resto.tipos(faltan, desde) : [];
    return [...delBce.filter((t) => vivas.has(t.divisa)), ...otras];
  }
}
