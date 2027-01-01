import { describe, expect, it } from "vitest";
import { eur, eurConSigno, porcentajeConSigno, tipoCambio } from "@/lib/formato";
import { titularEfectos, titularGrupo, titularRegiones } from "@/lib/titulares";
import type { Participante } from "@/lib/tipos-vista";

const p = (nombre: string, r: number, mas: Partial<Participante> = {}) =>
  ({ nombre, total: String(100000 * (1 + r)), efectivo: "0", efecto_precio: "0", efecto_divisa: "0", operaciones: 1, regiones: {}, ...mas }) as Participante;
const r = (nombre: string, rentabilidad: number) => ({ nombre, rentabilidad });
const limpio = (s: string) => s.replaceAll("\u00a0", " ");

describe("titular del grupo", () => {
  it.each([
    ["líder", [r("Luis", 0.052), r("Marta", 0.082)], "MAX", "Marta lidera con un 8,2 %, tres puntos mejor que Luis"],
    ["con decimales", [r("Luis", 0.052), r("Marta", 0.0849)], "MAX", "Marta lidera con un 8,5 %, 3,3 puntos mejor que Luis"],
    ["en un periodo", [r("Luis", -0.008), r("Marta", 0.002)], "1M", "Marta lidera el último mes con un 0,2 %, un punto mejor que Luis"],
    ["en el año", [r("Luis", 0), r("Marta", 0.02)], "YTD", "Marta lidera el año con un 2 %, dos puntos mejor que Luis"],
    ["empate", [r("Luis", 0.0821), r("Inés", 0.0819), r("Ana", 0)], "MAX", "Luis e Inés empatan en cabeza con un 8,2 %"],
    ["empate múltiple", ["A", "B", "C", "D"].map((n) => r(n, 0.03)).concat(r("E", 0)), "1W", "4 participantes empatan en cabeza en la última semana con un 3 %"],
    ["empate a cero", [r("Luis", 0), r("Marta", 0)], "MAX", "Empate a cero: nadie gana ni pierde"],
    ["todos pierden", [r("Luis", -0.05), r("Marta", -0.012)], "1M", "Todos pierden en el último mes: Marta es quien menos, un 1,2 %"],
    ["un solo usuario", [r("Marta", 0.02)], "MAX", "Marta gana un 2 %"],
    ["un solo usuario que pierde", [r("Marta", -0.02)], "1W", "Marta pierde un 2 % en la última semana"],
  ] as const)("%s", (_, ps, periodo, t) => expect(limpio(titularGrupo([...ps], true, periodo))).toBe(t));
  it("sin datos", () => {
    expect(titularGrupo([], false)).toMatch(/aún no hay participantes/);
    expect(titularGrupo([r("Marta", 0)], false)).toMatch(/primera valoración/);
  });
});

it("titulares de efectos y regiones", () => {
  const e = (a: number, b: number) => limpio(titularEfectos([p("X", 0, { efecto_precio: String(a), efecto_divisa: String(b) }), p("Y", 0)]));
  expect(e(12300, -2100)).toBe("Las acciones suman 12.300 € al grupo y las divisas restan 2.100 €");
  expect(e(-500, -20)).toBe("Acciones y divisas restan a la vez: 500 € y 20 €");
  expect(e(-500, 0)).toBe("Las acciones restan 500 € al grupo; las divisas, nada");
  expect(titularEfectos([p("X", 0, { operaciones: 0 })])).toBe("Nadie ha invertido todavía");
  expect(limpio(titularRegiones([p("X", 0, { efectivo: "20000", regiones: { Europa: "45000", "Asia-Pacífico": "35000" } })])))
    .toBe("Europa es la región con más peso: un 45 %");
  expect(titularRegiones([p("X", 0, { efectivo: "100000" })])).toBe("Todo el dinero sigue en efectivo");
});

it("formato español, con signo y divisa", () => {
  expect(limpio(eur("1234.56"))).toBe("1.234,56 €");
  expect(limpio(eur("99999999999.125"))).toBe("99.999.999.999,13 €");
  expect(limpio(eurConSigno("-1234.5"))).toBe("−1.234,50 €");
  expect(limpio(eurConSigno("0.001"))).toBe("0,00 €");
  expect(limpio(eurConSigno("-0.001"))).toBe("0,00 €");
  expect(limpio(porcentajeConSigno("0.0824"))).toBe("+8,24 %");
  expect(limpio(tipoCambio("0.0061234", "JPY"))).toBe("1 JPY = 0,0061234 €");
});
