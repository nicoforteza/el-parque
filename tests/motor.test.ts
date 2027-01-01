import { describe, expect, it } from "vitest";
import { leerNumero } from "@/lib/ordenes";
import type { ValorSimulado } from "@/lib/mercado/simulado";
import { descuadre, Juego, num, tramos } from "./ayuda";

const v = (ticker: string, codigoBolsa: string, moneda: string, precio: ValorSimulado["precio"], mas: Partial<ValorSimulado> = {}): ValorSimulado =>
  ({ ticker, nombre: `${ticker} inventada`, codigoBolsa, moneda, precio, ...mas });
const fijo = (n: number) => () => n;

/** Lunes 11 de enero de 2027, 10:00 en Madrid: Tokio es festivo; Madrid y Nueva York aún no han cerrado. */
const LUNES = "2027-01-11T09:00:00Z";

describe("compra, venta, precio medio y comisión", () => {
  it("compra por importe: la comisión va incluida y el coste medio no la lleva", async () => {
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", fijo(7))]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "importe", "1.000");
    expect(num((await j.cartera(ana)).efectivo)).toBe(100000);
    await j.noche("2027-01-11");
    const c = await j.cartera(ana);
    const [op] = c.operaciones;
    expect(op.cantidad).toBe("142.714428"); // trunc(1000 / 1,001 / 7; 6)
    expect(num(op.comision_eur)).toBe(1);
    expect(num(c.efectivo)).toBe(99000);
    expect(num(c.posiciones[0].coste_medio_eur)).toBe(7);
    expect(num(c.total)).toBeCloseTo(99999, 2);
    expect(await j.integridad()).toEqual([]);
  });

  it("dos compras promedian, la venta parcial no cambia el medio y la total cierra la posición", async () => {
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", tramos({ "2027-01-01": 10, "2027-01-12": 20, "2027-01-13": 30 }))]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "100");
    await j.noche("2027-01-11");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "300");
    await j.noche("2027-01-12");
    let p = (await j.cartera(ana)).posiciones[0];
    expect([num(p.cantidad), num(p.coste_medio_local)]).toEqual([400, 17.5]);
    await j.orden(ana, "FARO.MC", "venta", "cantidad", "150,5");
    await j.noche("2027-01-13");
    let c = await j.cartera(ana);
    p = c.posiciones[0];
    expect([num(p.cantidad), num(p.coste_medio_local)]).toEqual([249.5, 17.5]);
    expect(num(c.realizado.efecto_precio)).toBeCloseTo(150.5 * 12.5, 8);
    // 100000 − 1000 − 1 − 6000 − 6 + 4515 − 4,52 (4,515 redondeado)
    expect(num(c.efectivo)).toBe(97503.48);
    await j.orden(ana, "FARO.MC", "venta", "todo");
    await j.noche("2027-01-14");
    c = await j.cartera(ana);
    expect(c.posiciones).toEqual([]);
    expect(num(c.total)).toBe(num(c.efectivo));
    expect(await j.integridad()).toEqual([]);
  });

  it("nunca se pasa del importe pedido, tampoco por redondeo", async () => {
    const j = await Juego.crear([v("RARA.MC", "MCE", "EUR", fijo(3.337))]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    const importes = ["1", "9,99", "33,33", "104,55", "777,77", "1234,56"];
    for (const i of importes) await j.orden(ana, "RARA.MC", "compra", "importe", i);
    await j.noche("2027-01-11");
    const gastos = await j.sql<{ g: string; i: string }>(`select -sum(m.importe_eur) as g, max(q.importe_eur) as i
      from movimientos_efectivo m join operaciones o on o.id = m.operacion_id join ordenes q on q.id = o.orden_id group by o.id`);
    expect(gastos).toHaveLength(importes.length);
    for (const { g, i } of gastos) {
      expect(num(g)).toBeLessThanOrEqual(num(i));
      expect(num(g)).toBeGreaterThan(num(i) - 0.03);
    }
  });
});

describe("divisas: efecto precio + efecto divisa = total", () => {
  // Precio y tipo cambian el martes 12. Compra el lunes a 50 USD y 1,25 USD por euro (0,80 €/USD).
  const caso = async (p1: number, x1: number) => {
    const j = await Juego.crear([v("LAGO", "NMS", "USD", tramos({ "2027-01-01": 50, "2027-01-12": p1 }))],
      { USD: tramos({ "2027-01-01": 1.25, "2027-01-12": x1 }) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "LAGO", "compra", "cantidad", "100");
    await j.noche("2027-01-11");
    await j.noche("2027-01-12");
    const p = (await j.cartera(ana)).posiciones[0];
    expect(descuadre(p)).toBeCloseTo(0, 8);
    return [num(p.efecto_precio), num(p.efecto_divisa), num(p.valor_eur)];
  };
  it("solo se mueve la acción", async () => expect(await caso(60, 1.25)).toEqual([800, 0, 4800]));
  it("solo se mueve la divisa", async () => expect(await caso(50, 1)).toEqual([0, 1000, 5000]));
  it("se mueven las dos", async () => expect(await caso(60, 1)).toEqual([800, 1200, 6000]));

  it("dos compras con tipos distintos, con venta parcial después", async () => {
    const j = await Juego.crear([v("LAGO", "NMS", "USD", tramos({ "2027-01-01": 50, "2027-01-12": 80, "2027-01-13": 70 }))],
      { USD: tramos({ "2027-01-01": 1.25, "2027-01-12": 1, "2027-01-13": 1.6 }) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "LAGO", "compra", "cantidad", "100");
    await j.noche("2027-01-11");
    await j.orden(ana, "LAGO", "compra", "cantidad", "50");
    await j.noche("2027-01-12");
    let p = (await j.cartera(ana)).posiciones[0];
    expect(num(p.coste_medio_local)).toBe(60); // (100×50 + 50×80) / 150
    expect(num(p.coste_medio_eur)).toBeCloseTo(8000 / 150, 10); // (4000 € + 4000 €) / 150
    await j.orden(ana, "LAGO", "venta", "cantidad", "30");
    await j.noche("2027-01-13");
    const c = await j.cartera(ana);
    p = c.posiciones[0];
    expect(descuadre(p)).toBeCloseTo(0, 8);
    const venta = c.operaciones.find((o) => o.tipo === "venta")!;
    expect(num(venta.efecto_precio_eur) + num(venta.efecto_divisa_eur)).toBeCloseTo(30 * (70 * 0.625 - 8000 / 150), 8);
    // Todo cuadra: capital + efectos − comisiones = valor total (salvo el redondeo de cada movimiento).
    const efectos = [p.efecto_precio, p.efecto_divisa, c.realizado.efecto_precio, c.realizado.efecto_divisa].reduce((s, x) => s + num(x), 0);
    expect(Math.abs(100000 + efectos - num(c.realizado.comisiones) - num(c.total))).toBeLessThan(0.02);
  });

  it("activo en euros: tipo 1, sin coste de cambio aunque esté configurado", async () => {
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", fijo(10)), v("LAGO", "NMS", "USD", fijo(50))], { USD: fijo(1.25) });
    await j.sql("update configuracion set coste_cambio = 0.005 where id");
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "100");
    await j.orden(ana, "LAGO", "compra", "importe", "1000");
    await j.noche("2027-01-11");
    const ops = (await j.cartera(ana)).operaciones;
    const faro = ops.find((o) => o.ticker === "FARO.MC")!, lago = ops.find((o) => o.ticker === "LAGO")!;
    expect([num(faro.eur_per_unit), num(faro.coste_cambio_eur), faro.tipo_cambio_fuente]).toEqual([1, 0, "EUR"]);
    expect(num(lago.coste_cambio_eur)).toBe(4.97);
    expect(num((await j.cartera(ana)).efectivo)).toBeGreaterThanOrEqual(100000 - 1001 - 1000);
  });

  it("Londres en peniques: 250 GBp son 2,50 £, no 250 £", async () => {
    const j = await Juego.crear([v("NIEBLA.L", "LSE", "GBp", fijo(250))], { GBP: fijo(0.8) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "NIEBLA.L", "compra", "cantidad", "1000");
    await j.noche("2027-01-11");
    const p = (await j.cartera(ana)).posiciones[0];
    expect([num(p.precio), p.divisa, num(p.valor_eur)]).toEqual([2.5, "GBP", 3125]);
  });

  it("divisa fuera del BCE: usa el tipo de Yahoo y guarda la fuente; sin tipo, rechaza el activo", async () => {
    const j = await Juego.crear([v("JADE.TW", "TAI", "TWD", fijo(360)), v("ANDES.SN", "SGO", "CLP", fijo(1000))],
      { TWD: fijo(36) }, () => "Yahoo");
    j.hora("2027-01-11T02:00:00Z");
    const ana = await j.alta("Ana");
    await j.orden(ana, "JADE.TW", "compra", "cantidad", "10");
    await j.noche("2027-01-11");
    const [op] = (await j.cartera(ana)).operaciones;
    expect([num(op.importe_eur).toFixed(6), op.tipo_cambio_fuente]).toEqual(["100.000000", "Yahoo"]);
    await expect(j.activo("ANDES.SN")).rejects.toMatchObject({ codigo: "sin_tipo_cambio" });
  });

  it("festivo del BCE: usa el último tipo anterior y guarda su fecha", async () => {
    // Viernes Santo: Nueva York cierra, pero Tokio abre y el BCE no publica.
    const j = await Juego.crear([v("SAKURA.T", "JPX", "JPY", fijo(1600))], { JPY: tramos({ "2027-01-01": 160, "2027-03-26": 999 }) });
    j.hora("2027-03-26T01:00:00Z");
    const ana = await j.alta("Ana");
    await j.orden(ana, "SAKURA.T", "compra", "cantidad", "10");
    await j.noche("2027-03-26");
    const [op] = (await j.cartera(ana)).operaciones;
    expect([op.fecha_sesion, op.tipo_cambio_fecha, num(op.importe_eur)]).toEqual(["2027-03-26", "2027-03-25", 100]);
  });
});

describe("rechazos", () => {
  it("efectivo insuficiente, y varias órdenes que juntas lo superan", async () => {
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", fijo(10))]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    const a = await j.orden(ana, "FARO.MC", "compra", "importe", "60000");
    const b = await j.orden(ana, "FARO.MC", "compra", "importe", "50000");
    const c = await j.orden(ana, "FARO.MC", "compra", "importe", "40000");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(a.id)).estado).toBe("ejecutada");
    expect(await j.estadoOrden(b.id)).toMatchObject({ estado: "rechazada", motivo: "Efectivo insuficiente: hacían falta 50.000,00 € y había 40.000,00 €." });
    expect((await j.estadoOrden(c.id)).estado).toBe("ejecutada"); // la segunda no se ejecutó a medias: deja sitio a la tercera
    expect(num((await j.cartera(ana)).efectivo)).toBeGreaterThanOrEqual(0);
    expect(await j.integridad()).toEqual([]);
  });
  it("acciones insuficientes: se rechaza entera", async () => {
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", fijo(10))]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    const sin = await j.orden(ana, "FARO.MC", "venta", "cantidad", "1");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(sin.id)).motivo).toMatch(/No tenías acciones/);
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "5");
    await j.noche("2027-01-12");
    const mas = await j.orden(ana, "FARO.MC", "venta", "cantidad", "5,000001");
    await j.noche("2027-01-13");
    expect((await j.estadoOrden(mas.id)).motivo).toBe("Acciones insuficientes: querías vender 5,000001 y tenías 5.");
    expect(num((await j.cartera(ana)).posiciones[0].cantidad)).toBe(5);
  });
});

describe("números escritos a la española", () => {
  it.each([["1.234,56", "1234.56"], ["1.000", "1000"], ["1234.5", "1234.5"], ["0,000001", "0.000001"], [" 2.500 € ", "2500"], ["007", "7"]])(
    "%s → %s", (a, b) => expect(leerNumero(a, 6)).toBe(b));
  it.each(["", "0", "-5", "1e5", "abc", "1,2,3", "0,0000001", "1.00.0"])("rechaza «%s»", (a) => expect(leerNumero(a, 6)).toBeNull());
});

describe("splits y dividendos", () => {
  const split = [{ fecha: "2027-01-13", numerador: 4, denominador: 1 }];
  // Precios vigentes: 400 hasta el 12 y 100 desde el split del 13.
  const conSplit = v("NUBE", "NMS", "USD", tramos({ "2027-01-01": 400, "2027-01-12": 440, "2027-01-13": 110 }), { splits: split });

  it("el split cambia cantidad y medio, no el valor; y el índice del registro sigue cuadrando", async () => {
    const j = await Juego.crear([conSplit], { USD: fijo(1) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "NUBE", "compra", "cantidad", "10");
    await j.noche("2027-01-11");
    await j.noche("2027-01-12");
    const antes = await j.cartera(ana);
    await j.noche("2027-01-13");
    const c = await j.cartera(ana);
    expect(c.posiciones[0]).toMatchObject({ cantidad: "40" });
    expect(num(c.posiciones[0].coste_medio_local)).toBe(100);
    expect(num(c.total)).toBe(num(antes.total));
    expect(await j.integridad()).toEqual([]);
  });

  it("split durante una recuperación: los cierres anteriores no se ajustan dos veces", async () => {
    const seguido = await Juego.crear([conSplit], { USD: fijo(1) });
    const caido = await Juego.crear([conSplit], { USD: fijo(1) });
    for (const j of [seguido, caido]) {
      j.hora(LUNES);
      const ana = await j.alta("Ana");
      await j.orden(ana, "NUBE", "compra", "cantidad", "10");
      await j.orden(ana, "NUBE", "compra", "importe", "1000");
    }
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"]) await seguido.noche(d);
    // El otro no se ejecuta hasta después del split: Yahoo ya sirve 100 donde el lunes cotizaba a 400.
    await caido.noche("2027-01-14");
    const ver = async (j: Juego) => j.sql(`select tipo, fecha_sesion::text, trim_scale(cantidad)::text as q, trim_scale(precio_local)::text as p from operaciones order by id`);
    expect(await ver(caido)).toEqual(await ver(seguido));
    expect((await ver(caido))[0]).toMatchObject({ tipo: "compra", q: "10", p: "400" });
    const serie = (j: Juego) => j.sql("select fecha::text, trim_scale(total)::text as t from valoraciones order by 1");
    expect(await serie(caido)).toEqual(await serie(seguido));
  });

  it("Yahoo publica el split antes de ajustar la serie: lo detecta con el cierre guardado", async () => {
    const j = await Juego.crear([conSplit], { USD: fijo(1) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "NUBE", "compra", "cantidad", "10");
    await j.noche("2027-01-11");
    j.precios.ajusta = false;
    await j.noche("2027-01-13"); // recupera el 12 y el 13 juntos
    expect((await j.sql("select trim_scale(precio)::text as p from cierres c join activos a on a.id = activo_id where ticker = 'NUBE' order by fecha")).map((x) => x.p))
      .toEqual(["400", "440", "110"]);
    expect((await j.cartera(ana)).posiciones[0].cantidad).toBe("40");
  });

  it("una orden de venta enviada antes del split se convierte a acciones nuevas", async () => {
    const j = await Juego.crear([conSplit], { USD: fijo(1) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "NUBE", "compra", "cantidad", "10");
    await j.noche("2027-01-11");
    j.hora("2027-01-12T22:00:00Z"); // tras el cierre del 12: entra en la sesión del split
    await j.orden(ana, "NUBE", "venta", "cantidad", "5");
    await j.noche("2027-01-13");
    expect((await j.cartera(ana)).posiciones[0].cantidad).toBe("20");
  });

  it("dividendo: cobra quien tenía la acción antes de la fecha ex-dividendo, al tipo del día", async () => {
    const j = await Juego.crear([v("RENTA.L", "LSE", "GBp", fijo(1000), { dividendos: [{ fecha: "2027-01-13", importe: 25 }] })], { GBP: fijo(0.8) });
    j.hora(LUNES);
    const ana = await j.alta("Ana"), luis = await j.alta("Luis");
    await j.orden(ana, "RENTA.L", "compra", "cantidad", "100");
    await j.noche("2027-01-12");
    j.hora("2027-01-13T09:00:00Z");
    await j.orden(luis, "RENTA.L", "compra", "cantidad", "100"); // compra el mismo día ex: no cobra
    await j.orden(ana, "RENTA.L", "venta", "todo"); // vende el día ex: sí cobra
    await j.noche("2027-01-13");
    expect((await j.cartera(ana)).realizado.dividendos).toBe("31.25"); // 100 × 0,25 £ / 0,8
    expect(num((await j.cartera(luis)).realizado.dividendos)).toBe(0);
    expect(await j.integridad()).toEqual([]);
  });

  it("dividendo publicado con retraso: se abona una vez y rehace las valoraciones", async () => {
    const valor = v("FARO.MC", "MCE", "EUR", fijo(10));
    const j = await Juego.crear([valor]);
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "100");
    await j.noche("2027-01-11"); await j.noche("2027-01-12"); await j.noche("2027-01-13");
    valor.dividendos = [{ fecha: "2027-01-12", importe: 0.5 }];
    await j.noche("2027-01-14"); await j.noche("2027-01-15");
    const c = await j.cartera(ana);
    expect(c.realizado.dividendos).toBe("50.00");
    expect(c.serie.map((s) => num(s.total))).toEqual([100000, 99999, 100049, 100049, 100049, 100049]);
  });

  it("un dividendo absurdo (error de unidades) no se abona y queda anotado", async () => {
    const j = await Juego.crear([v("RENTA.L", "LSE", "GBp", fijo(100), { dividendos: [{ fecha: "2027-01-12", importe: 60 }] })], { GBP: fijo(1) });
    j.hora(LUNES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "RENTA.L", "compra", "cantidad", "100");
    await j.noche("2027-01-11");
    expect((await j.noche("2027-01-12")).estado).toBe("con_avisos");
    expect(num((await j.cartera(ana)).realizado.dividendos)).toBe(0);
  });
});
