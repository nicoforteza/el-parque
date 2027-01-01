import { describe, expect, it } from "vitest";
import { eur, eurConSigno, porcentajeConSigno, tipoCambio } from "@/lib/formato";
import { titularEfectos, titularGrupo, titularRegiones } from "@/lib/titulares";
import type { Participante } from "@/lib/tipos-vista";

const p = (nombre: string, r: number, indice: number | null = 0.052, mas: Partial<Participante> = {}) =>
  ({ nombre, rentabilidad: String(r), indice_rentabilidad: indice == null ? null : String(indice), total: String(100000 * (1 + r)),
    efectivo: "0", efecto_precio: "0", efecto_divisa: "0", operaciones: 1, regiones: {}, ...mas }) as Participante;
const limpio = (s: string) => s.replaceAll("\u00a0", " ");

describe("titular del grupo", () => {
  it.each([
    ["líder", [p("Luis", 0.01), p("Marta", 0.082)], "Marta lidera con un 8,2 %, tres puntos por encima del índice"],
    ["con decimales", [p("Luis", 0.01), p("Marta", 0.0849)], "Marta lidera con un 8,5 %, 3,3 puntos por encima del índice"],
    ["por debajo", [p("Luis", 0.01), p("Marta", 0.042)], "Marta lidera con un 4,2 %, un punto por debajo del índice"],
    ["igual que el índice", [p("Luis", 0.01), p("Marta", 0.0521)], "Marta lidera con un 5,2 %, igual que el índice"],
    ["sin índice", [p("Luis", 0.01), p("Marta", 0.05, null)], "Marta lidera con un 5 %"],
    ["empate", [p("Luis", 0.0821), p("Inés", 0.0819), p("Ana", 0)], "Luis e Inés empatan en cabeza con un 8,2 %"],
    ["empate múltiple", ["A", "B", "C", "D"].map((n) => p(n, 0.03)).concat(p("E", 0)), "4 participantes empatan en cabeza con un 3 %"],
    ["empate a cero", [p("Luis", 0), p("Marta", 0)], "Empate a cero: nadie ha ganado ni perdido todavía"],
    ["todos pierden", [p("Luis", -0.05), p("Marta", -0.012, -0.022)], "Todos pierden: Marta es quien menos, un 1,2 %, un punto por encima del índice"],
    ["un solo usuario", [p("Marta", 0.02)], "Marta gana un 2 %, 3,2 puntos por debajo del índice"],
    ["un solo usuario que pierde", [p("Marta", -0.02, null)], "Marta pierde un 2 %"],
  ])("%s", (_, ps, t) => expect(limpio(titularGrupo(ps, true))).toBe(t));
  it("sin datos", () => {
    expect(titularGrupo([], false)).toMatch(/aún no hay participantes/);
    expect(titularGrupo([p("Marta", 0)], false)).toMatch(/primera valoración/);
  });
});

it("titulares de efectos y regiones", () => {
  const e = (a: number, b: number) => limpio(titularEfectos([p("X", 0, 0, { efecto_precio: String(a), efecto_divisa: String(b) }), p("Y", 0)]));
  expect(e(12300, -2100)).toBe("Las acciones suman 12.300 € al grupo y las divisas restan 2.100 €");
  expect(e(-500, -20)).toBe("Acciones y divisas restan a la vez: 500 € y 20 €");
  expect(e(-500, 0)).toBe("Las acciones restan 500 € al grupo; las divisas, nada");
  expect(titularEfectos([p("X", 0, 0, { operaciones: 0 })])).toBe("Nadie ha invertido todavía");
  expect(limpio(titularRegiones([p("X", 0, 0, { efectivo: "20000", regiones: { Europa: "45000", "Asia-Pacífico": "35000" } })])))
    .toBe("Europa es la región con más peso: un 45 %");
  expect(titularRegiones([p("X", 0, 0, { efectivo: "100000" })])).toBe("Todo el dinero sigue en efectivo");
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
