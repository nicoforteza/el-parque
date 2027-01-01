import { describe, expect, it } from "vitest";
import { BceDivisas, DivisasCombinadas, leerXmlBce } from "@/lib/mercado/bce";
import { aEurPorUnidad, normalizarDivisa } from "@/lib/mercado/divisas";
import type { FxProvider } from "@/lib/mercado/tipos";
import { tipoDefinitivo } from "@/lib/proceso/activos";

const XML = `<gesmes:Envelope><Cube>
<Cube time="2027-01-12"><Cube currency="USD" rate="1.25"/><Cube currency="JPY" rate="160"/></Cube>
<Cube time='2027-01-11'><Cube currency='USD' rate='1.20'/></Cube></Cube></gesmes:Envelope>`;

describe("convención eur_per_unit", () => {
  it("el BCE publica unidades por euro: 1,25 dólares por euro son 0,80 € por dólar", () => {
    expect(leerXmlBce(XML)).toEqual([
      { divisa: "USD", fecha: "2027-01-12", eurPorUnidad: "0.8", fuente: "BCE" },
      { divisa: "JPY", fecha: "2027-01-12", eurPorUnidad: "0.00625", fuente: "BCE" },
      { divisa: "USD", fecha: "2027-01-11", eurPorUnidad: "0.8333333333333333333333333", fuente: "BCE" },
    ]);
  });
  it("un yen vale mucho menos que un euro: si se invirtiera, este test fallaría", () => {
    expect(Number(aEurPorUnidad(160))).toBeLessThan(0.01);
    expect(() => aEurPorUnidad(0)).toThrow();
  });
});

describe("subunidades", () => {
  it("distingue peniques de libras, centavos sudafricanos y agorot", () => {
    expect(normalizarDivisa("GBp")).toEqual({ divisa: "GBP", unidades: 100 });
    expect(normalizarDivisa("GBP")).toEqual({ divisa: "GBP", unidades: 1 });
    expect(normalizarDivisa("ZAc")).toEqual({ divisa: "ZAR", unidades: 100 });
    expect(normalizarDivisa("ILA")).toEqual({ divisa: "ILS", unidades: 100 });
    expect(normalizarDivisa("EUR")).toEqual({ divisa: "EUR", unidades: 1 });
  });
  it("rechaza lo que no conoce en vez de adivinar", () => {
    expect(normalizarDivisa("XXp")).toBeNull();
  });
});

describe("fuentes", () => {
  const ahora = () => new Date("2027-01-13T03:00:00Z");
  it("usa el BCE y deja a Yahoo solo lo que falta", async () => {
    const pedidas: string[][] = [];
    const yahoo: FxProvider = {
      nombre: "y", tipos: async (d) => { pedidas.push(d); return [{ divisa: "TWD", fecha: "2027-01-12", eurPorUnidad: "0.028", fuente: "Yahoo" }]; },
    };
    const bce = new BceDivisas((async () => new Response(XML)) as typeof fetch, ahora, 1);
    const t = await new DivisasCombinadas(bce, yahoo).tipos(["USD", "TWD", "EUR"], "2027-01-01");
    expect(pedidas).toEqual([["TWD"]]);
    expect(t.map((x) => `${x.divisa}/${x.fuente}`)).toEqual(["USD/BCE", "USD/BCE", "TWD/Yahoo"]);
  });
  it("reintenta si el BCE falla y se rinde con un error claro", async () => {
    let n = 0;
    const bce = new BceDivisas((async () => (++n < 3 ? new Response("", { status: 503 }) : new Response(XML))) as typeof fetch, ahora, 1);
    expect(await bce.tipos(["USD"], "2027-01-12")).toHaveLength(1);
    expect(n).toBe(3);
    await expect(new BceDivisas((async () => new Response("<html/>")) as typeof fetch, ahora, 1).tipos(["USD"], "2027-01-12"))
      .rejects.toThrow(/vacío/);
  });
  it("sabe si el tipo de una fecha ya es definitivo", () => {
    const t = [{ divisa: "USD", fecha: "2027-03-25", eurPorUnidad: "0.8", fuente: "BCE" }];
    expect(tipoDefinitivo(t, "USD", "2027-03-25")).toBe(true);
    expect(tipoDefinitivo(t, "USD", "2027-03-29")).toBe(true); // Semana Santa: el BCE no publica
    expect(tipoDefinitivo(t, "USD", "2027-03-30")).toBe(false); // ya debería haber tipo
    expect(tipoDefinitivo([], "USD", "2027-03-25")).toBe(false);
    expect(tipoDefinitivo([], "EUR", "2027-03-25")).toBe(true);
  });
});
