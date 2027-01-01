import { describe, expect, it } from "vitest";
import { sumarDias } from "@/lib/mercado/calendario";
import { calcular, inicioPeriodo, type Punto } from "@/lib/rendimiento";

const desde = (f: string, valores: number[]): Punto[] => valores.map((v, i) => [sumarDias(f, i), v]);

describe("periodos", () => {
  it.each([
    ["1W", "2027-01-08", "2027-01-01"], ["1M", "2027-03-31", "2027-02-28"], ["3M", "2027-01-15", "2026-10-15"],
    ["6M", "2027-08-31", "2027-02-28"], ["YTD", "2027-03-10", "2026-12-31"], ["YTD", "2026-12-31", "2025-12-31"],
  ] as const)("%s hasta el %s empieza el %s", (p, fin, inicio) => expect(inicioPeriodo(p, fin)).toBe(inicio));

  const serie = desde("2026-12-25", [100, 100, 100, 100, 100, 100, 110, 110, 121, 99]); // 31-dic = 110, 3-ene = 99
  it("la rentabilidad parte del valor del día base", () => {
    expect(calcular(serie, "YTD", "2027-01-03").rentabilidad).toBeCloseTo(99 / 110 - 1, 12);
    expect(calcular(serie, "1W", "2027-01-03").rentabilidad).toBeCloseTo(-0.01, 12);
    expect(calcular(serie, "MAX", "2027-01-03").rentabilidad).toBeCloseTo(-0.01, 12);
  });
  it("quien llegó después del inicio se cuenta desde su alta y queda marcado", () => {
    expect(calcular(serie, "3M", "2027-01-03")).toMatchObject({ parcial: true });
    expect(calcular(serie, "1W", "2027-01-03").parcial).toBe(false);
    expect(calcular(serie, "MAX", "2027-01-03").parcial).toBe(false);
  });
});

describe("máximo drawdown", () => {
  it("es la mayor caída desde un máximo anterior, no la diferencia entre extremos", () => {
    expect(calcular(desde("2027-01-01", [100, 80, 120, 90, 130, 117]), "MAX", "2027-02-01").drawdown).toBeCloseTo(-0.25, 12);
  });
  it("es cero si solo sube, y solo mira dentro del periodo", () => {
    expect(calcular(desde("2027-01-01", [100, 101, 102]), "MAX", "2027-02-01").drawdown).toBe(0);
    const s = desde("2027-01-01", [100, 50, ...Array(10).fill(60)]);
    expect(calcular(s, "MAX", "2027-01-12").drawdown).toBe(-0.5);
    expect(calcular(s, "1W", "2027-01-12").drawdown).toBe(0);
  });
});

describe("ratio de Sharpe", () => {
  // Lunes 4 de enero: sube un 1 % y baja un 0,5 % en días laborables alternos; el fin de semana no se mueve.
  const serie: Punto[] = [["2027-01-03", 100]];
  let n = 0;
  for (let f = "2027-01-04"; f <= "2027-02-12"; f = sumarDias(f, 1)) {
    const laborable = new Date(f).getUTCDay() % 6 !== 0;
    serie.push([f, serie.at(-1)![1] * (laborable ? (n++ % 2 ? 0.995 : 1.01) : 1)]);
  }
  it("usa días laborables y anualiza", () => {
    expect(n).toBe(30);
    const media = 0.0025, desviacion = 0.0075 * Math.sqrt(30 / 29);
    expect(calcular(serie, "MAX", "2027-02-12").sharpe).toBeCloseTo((media / desviacion) * Math.sqrt(261), 8);
    expect(calcular(serie, "MAX", "2027-02-12", 0.0261).sharpe).toBeCloseTo(((media - 0.0001) / desviacion) * Math.sqrt(261), 8);
  });
  it("no se da con menos de 20 días ni si la cartera no se mueve", () => {
    expect(calcular(serie, "1W", "2027-02-12").sharpe).toBeNull();
    expect(calcular(desde("2027-01-01", Array(60).fill(100)), "MAX", "2027-03-01").sharpe).toBeNull();
  });
});

it("sin valoraciones no falla", () => {
  expect(calcular([], "1M", "2027-01-01")).toMatchObject({ rentabilidad: 0, drawdown: 0, sharpe: null });
});
