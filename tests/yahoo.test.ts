import { describe, expect, it } from "vitest";
import { clienteYahoo, interpretarChart, YahooDivisas, YahooPrecios, type RespuestaChart } from "@/lib/mercado/yahoo";
import { validarActivo } from "@/lib/proceso/activos";
import { Juego } from "./ayuda";

const meta = (x: Partial<RespuestaChart["meta"]> = {}): RespuestaChart["meta"] =>
  ({ symbol: "NUBE", currency: "USD", exchangeName: "NMS", instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York", longName: "Nube Inventada", ...x });
const dia = (f: string, h = "14:30") => new Date(`${f}T${h}:00Z`);

describe("traducción de la respuesta de Yahoo", () => {
  const r: RespuestaChart = {
    meta: meta(),
    // Yahoo ajusta hacia atrás: el 11 y el 12 se negoció a 400 y 440, y los sirve divididos entre 4.
    quotes: [
      { date: dia("2027-01-11"), close: 100.00000381469727, volume: 10 },
      { date: dia("2027-01-12"), close: 110, volume: 10 },
      { date: dia("2027-01-13"), close: 110, volume: null },
      { date: dia("2027-01-14"), close: null, volume: null },
    ],
    events: { splits: [{ date: dia("2027-01-13"), numerator: 4, denominator: 1 }], dividends: [{ date: dia("2027-01-12"), amount: 0.25 }] },
  };
  it("deshace el ajuste por splits en cierres y dividendos, y limpia el ruido de la coma flotante", () => {
    const h = interpretarChart(r);
    expect(h.barras).toEqual([
      { fecha: "2027-01-11", cierre: "400", volumen: 10 }, { fecha: "2027-01-12", cierre: "440", volumen: 10 },
      { fecha: "2027-01-13", cierre: "110", volumen: null },
    ]);
    expect(h.dividendos).toEqual([{ fecha: "2027-01-12", importe: "1" }]);
  });
  it("contrasta con el cierre guardado: ajustada, sin ajustar o incoherente", () => {
    expect(interpretarChart(r, { fecha: "2027-01-11", precio: "400" }).barras[1].cierre).toBe("440");
    expect(interpretarChart(r, { fecha: "2027-01-11", precio: "100" }).barras[1].cierre).toBe("110");
    expect(() => interpretarChart(r, { fecha: "2027-01-11", precio: "250" })).toThrow(/no cuadra/);
  });
  it("la fecha es la de la bolsa, no la UTC", () => {
    const t = { meta: meta({ symbol: "7000.T", exchangeName: "JPX", currency: "JPY", exchangeTimezoneName: "Asia/Tokyo" }),
      quotes: [{ date: new Date("2027-01-12T00:00:00Z"), close: 1, volume: 1 }] };
    expect(interpretarChart(t).barras[0].fecha).toBe("2027-01-12");
    const nz = { meta: meta({ symbol: "KIWI.NZ", exchangeName: "NZE", currency: "NZD", exchangeTimezoneName: "Pacific/Auckland" }),
      quotes: [{ date: new Date("2027-01-11T21:00:00Z"), close: 1, volume: 1 }] };
    expect(interpretarChart(nz).barras[0].fecha).toBe("2027-01-12");
  });
  it("convierte peniques a libras", () => {
    const h = interpretarChart({ meta: meta({ symbol: "NIEBLA.L", exchangeName: "LSE", currency: "GBp", exchangeTimezoneName: "Europe/London" }),
      quotes: [{ date: dia("2027-01-12"), close: 2543.5, volume: 1 }] });
    expect([h.ficha.divisa, h.barras[0].cierre]).toEqual(["GBP", "25.435"]);
  });
  it.each(["CRYPTOCURRENCY", "FUTURE", "OPTION", "INDEX", "CURRENCY", "MUTUALFUND"])("rechaza %s", (instrumentType) => {
    expect(() => interpretarChart({ meta: meta({ instrumentType }), quotes: [] })).toThrow(/Solo se admiten/);
  });
  it("rechaza bolsas sin calendario", () => {
    expect(() => interpretarChart({ meta: meta({ symbol: "X.QA", exchangeName: "DOH" }), quotes: [] })).toThrow(/calendario/);
  });
});

describe("cliente", () => {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
  const noExiste = { chart: { result: null, error: { code: "Not Found", description: "No data found, symbol may be delisted" } } };
  const bien = {
    chart: { error: null, result: [{ meta: { ...meta(), priceHint: 2 }, timestamp: [1799764200],
      indicators: { quote: [{ open: [1], high: [1], low: [1], close: [12.5], volume: [100] }], adjclose: [{ adjclose: [12] }] } }] },
  };
  it("lee la respuesta real de la librería, sin usar el cierre ajustado por dividendos", async () => {
    const urls: string[] = [];
    const p = new YahooPrecios(clienteYahoo((async (u: string) => { urls.push(String(u)); return json(bien); }) as typeof fetch), 1);
    expect((await p.historial("NUBE", "2027-01-01")).barras).toEqual([{ fecha: "2027-01-12", cierre: "12.5", volumen: 100 }]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/v8/finance/chart/NUBE?");
  });
  it("reintenta ante un 429 y no ante un ticker inexistente", async () => {
    let n = 0;
    const p = new YahooPrecios(clienteYahoo((async () => (++n < 3 ? new Response("Too Many Requests", { status: 429 }) : json(bien))) as typeof fetch), 1);
    expect((await p.historial("NUBE", "2027-01-01")).barras).toHaveLength(1);
    expect(n).toBe(3);
    n = 0;
    const q = new YahooPrecios(clienteYahoo((async () => { n++; return json(noExiste, 404); }) as typeof fetch), 1);
    await expect(q.historial("NOEXISTE", "2027-01-01")).rejects.toMatchObject({ codigo: "no_encontrado" });
    expect(n).toBe(1);
  });
  it("si Yahoo se cae, lo dice", async () => {
    const p = new YahooPrecios(clienteYahoo((async () => new Response("<html>", { status: 502 })) as typeof fetch), 1);
    await expect(p.historial("NUBE", "2027-01-01")).rejects.toMatchObject({ codigo: "proveedor_caido" });
  });
  it.each(["^IBEX", "EURUSD=X", "ES=F", "../x", "a b", ""])("ni siquiera pregunta por «%s»", async (t) => {
    const p = new YahooPrecios(async () => { throw new Error("no debería llamar"); }, 1);
    await expect(p.historial(t, "2027-01-01")).rejects.toMatchObject({ codigo: "ticker_invalido" });
  });
  it("divisas: EURTWD=X a 36 son 1/36 € por dólar taiwanés, sin la barra de hoy", async () => {
    const fx = new YahooDivisas(async () => ({
      meta: meta({ symbol: "EURTWD=X", currency: "TWD", instrumentType: "CURRENCY", exchangeName: "CCY", exchangeTimezoneName: "Europe/London" }),
      quotes: [{ date: dia("2027-01-12", "00:00"), close: 36, volume: 0 }, { date: dia("2027-01-13", "00:00"), close: 37, volume: 0 }],
    }), 1, () => new Date("2027-01-13T03:00:00Z"));
    const t = await fx.tipos(["TWD"], "2027-01-01");
    expect(t).toHaveLength(1);
    expect(Number(t[0].eurPorUnidad)).toBeCloseTo(1 / 36, 12);
  });
});

it("validar un ticker: enseña el último cierre completo y rechaza lo que no existe o no es acción ni ETF", async () => {
  const j = await Juego.crear([
    { ticker: "FARO.MC", nombre: "Faro", codigoBolsa: "MCE", moneda: "EUR", precio: (f) => Number(f.slice(8)) },
    { ticker: "MONEDA", nombre: "Moneda", tipo: "CRYPTOCURRENCY", codigoBolsa: "NMS", moneda: "USD", precio: () => 1 },
  ]);
  j.hora("2027-01-13T20:00:00Z"); // Madrid ya cerró, pero el día no ha terminado
  const validar = (t: string) => validarActivo(j.servidor, j.precios, j.fx, t, j.base.ahora());
  expect((await validar("FARO.MC")).cierre).toMatchObject({ fecha: "2027-01-12", cierre: "12" });
  await expect(validar("NADA")).rejects.toMatchObject({ codigo: "no_encontrado" });
  await expect(validar("MONEDA")).rejects.toMatchObject({ codigo: "tipo_no_permitido" });
  j.precios.averias.add("*");
  await expect(validar("FARO.MC")).rejects.toMatchObject({ codigo: "proveedor_caido" });
});
