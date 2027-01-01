import { expect, it, vi } from "vitest";

/**
 * En desarrollo, al guardar un fichero o cambiar .env.local se recargan los módulos, pero la demo sigue viva en memoria
 * y lanza errores de la clase antigua. Deben reconocerse igual; si no, la pantalla da un error 500 en vez del mensaje.
 */
it("los errores propios se reconocen aunque se hayan recargado los módulos", async () => {
  const antes = { ...(await import("@/lib/mercado/tipos")), ...(await import("@/lib/datos/base")) };
  vi.resetModules();
  const despues = { ...(await import("@/lib/mercado/tipos")), ...(await import("@/lib/datos/base")) };
  expect(despues.ErrorMercado).not.toBe(antes.ErrorMercado);

  const mercado = new antes.ErrorMercado("no_encontrado", "No existe el ticker NADA.");
  const datos = new antes.ErrorDatos("crear_orden", "limite_pasado", "P0001");
  expect(mercado instanceof despues.ErrorMercado).toBe(true);
  expect(datos instanceof despues.ErrorDatos).toBe(true);

  expect(datos instanceof despues.ErrorMercado).toBe(false);
  expect(mercado instanceof despues.ErrorDatos).toBe(false);
  for (const ajeno of [new Error("otro"), { name: "ErrorMercado" }, null, undefined]) {
    expect((ajeno as unknown) instanceof despues.ErrorMercado).toBe(false);
  }
});
