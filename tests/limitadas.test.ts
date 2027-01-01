import { describe, expect, it } from "vitest";
import type { Rango, ValorSimulado } from "@/lib/mercado/simulado";
import { interpretarTramos, YahooPrecios, type RespuestaChart } from "@/lib/mercado/yahoo";
import { enviarOrden } from "@/lib/ordenes";
import { Juego, num, tramos } from "./ayuda";

const v = (ticker: string, codigoBolsa: string, moneda: string, precio: ValorSimulado["precio"], mas: Partial<ValorSimulado> = {}): ValorSimulado =>
  ({ ticker, nombre: `${ticker} inventada`, codigoBolsa, moneda, precio, ...mas });
const fijo = (n: number) => () => n;
/** Por tramos de fechas, como `tramos`, pero con el rango del día. */
const rangos = (t: Record<string, Rango>) => (f: string) =>
  Object.entries(t).sort().reduce((r, [d, x]) => (d <= f ? x : r), Object.values(t)[0]);

/** Madrid abre a las 8:00 UTC y cierra a las 16:30. El simulador toca los extremos a un tercio (10:50) y dos tercios (13:40). */
const ABIERTA = "2027-01-11T09:00:00Z", ANTES = "2027-01-11T06:00:00Z";
const faro = (r: Record<string, Rango>, cierre: ValorSimulado["precio"] = fijo(101), mas: Partial<ValorSimulado> = {}) =>
  v("FARO.MC", "MCE", "EUR", cierre, { rango: rangos(r), ...mas });
const QUIETO: Rango = { apertura: 100, minimo: 99, maximo: 102 };
const ultima = async (j: Juego, u: string) => (await j.cartera(u)).operaciones[0];

describe("orden limitada: un día completo", () => {
  it("compra cuando el mínimo toca el límite, aunque no esté entre la apertura y el cierre, y paga el límite", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": { apertura: 100, minimo: 94, maximo: 102 } })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
    const op = await ultima(j, ana);
    expect([num(op.precio_local), op.fecha_sesion]).toEqual([95, "2027-01-11"]);
    expect(num((await j.cartera(ana)).efectivo)).toBe(100000 - 950 - 0.95);
    expect(await j.integridad()).toEqual([]);
  });
  it("si no se alcanza, sigue activa los días que hagan falta", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO, "2027-01-22": { apertura: 97, minimo: 94, maximo: 98 } })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-21"]) await j.noche(d);
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", intentos: 0, fecha: "2027-01-22" });
    await j.noche("2027-01-22");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "ejecutada", fecha: "2027-01-22" });
    expect(num((await ultima(j, ana)).precio_local)).toBe(95);
  });
  it("si abre por debajo del límite de compra, paga la apertura", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": { apertura: 90, minimo: 88, maximo: 102 } })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    await j.noche("2027-01-11");
    expect(num((await ultima(j, ana)).precio_local)).toBe(90);
  });
  it("vende al límite si el máximo lo toca, o a la apertura si abre más cara", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO, "2027-01-12": { apertura: 105, minimo: 100, maximo: 111 }, "2027-01-13": { apertura: 115, minimo: 100, maximo: 116 } })]);
    j.hora(ABIERTA);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "20");
    await j.noche("2027-01-11");
    await j.orden(ana, "FARO.MC", "venta", "cantidad", "5", "110");
    await j.noche("2027-01-12");
    expect(num((await ultima(j, ana)).precio_local)).toBe(110);
    await j.orden(ana, "FARO.MC", "venta", "todo", undefined, "110");
    await j.noche("2027-01-13");
    expect(num((await ultima(j, ana)).precio_local)).toBe(115);
    expect((await j.cartera(ana)).posiciones).toEqual([]);
    expect(await j.integridad()).toEqual([]);
  });
  it("sin efectivo cuando se alcanza, se rechaza entera", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO, "2027-01-12": { apertura: 100, minimo: 90, maximo: 102 } })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "importe", "80000");
    const o = await j.orden(ana, "FARO.MC", "compra", "importe", "50000", "95");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("pendiente");
    await j.noche("2027-01-12");
    expect((await j.estadoOrden(o.id)).motivo).toMatch(/^Efectivo insuficiente/);
  });
  it("las órdenes al cierre no cambian: pagan el cierre aunque haya rango", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": { apertura: 90, minimo: 80, maximo: 120 } })]);
    j.hora(ABIERTA);
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "10");
    await j.noche("2027-01-11");
    expect(num((await ultima(j, ana)).precio_local)).toBe(101);
  });
});

describe("orden limitada enviada con la bolsa abierta", () => {
  // Abre a 100, toca 90 a las 10:50, 110 a las 13:40 y cierra a 101.
  const DIA = { "2027-01-11": { apertura: 100, minimo: 90, maximo: 110 }, "2027-01-12": QUIETO };
  const enviar = async (hora: string, lado: "compra" | "venta", limite: string) => {
    const j = await Juego.crear([faro(DIA)]);
    j.hora(ABIERTA);
    const ana = await j.alta("Ana");
    j.hora(hora);
    const o = await j.orden(ana, "FARO.MC", lado, "cantidad", "10", limite);
    return { j, ana, o };
  };
  it("un precio tocado antes de enviarla no cuenta", async () => {
    const { j, o } = await enviar("2027-01-11T14:00:00Z", "compra", "95"); // el 90 fue a las 10:50
    await j.noche("2027-01-11");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", fecha: "2027-01-12" });
  });
  it("uno tocado después, el mismo día, sí", async () => {
    const { j, ana, o } = await enviar("2027-01-11T09:00:00Z", "compra", "95");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
    expect(await ultima(j, ana)).toMatchObject({ fecha_sesion: "2027-01-11" });
    expect(num((await ultima(j, ana)).precio_local)).toBe(95);
  });
  it("si el mercado ya está mejor que el límite, paga el primer precio posterior, no el límite", async () => {
    const { j, ana } = await enviar("2027-01-11T10:47:00Z", "compra", "105"); // el tramo siguiente abre a las 10:50, en 90
    await j.noche("2027-01-11");
    expect(num((await ultima(j, ana)).precio_local)).toBe(90);
  });
  it("sin tramos posteriores aún cuenta el cierre, que llega después de enviarla", async () => {
    const { j, ana } = await enviar("2027-01-11T16:28:00Z", "compra", "103");
    await j.noche("2027-01-11");
    expect(num((await ultima(j, ana)).precio_local)).toBe(101);
  });
  it("sin precios de ese día no se ejecuta, queda anotado y sigue activa", async () => {
    const { j, o } = await enviar("2027-01-11T09:00:00Z", "compra", "95");
    j.precios.sinIntradia = true;
    expect((await j.noche("2027-01-11")).estado).toBe("con_avisos");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", fecha: "2027-01-12" });
    expect((await j.estadoOrden(o.id)).motivo).toMatch(/Faltan los precios/);
    expect((await j.sql<{ codigo: string }>("select codigo from incidencias")).map((x) => x.codigo)).toContain("falta_intradia");
    expect(await j.noche("2027-01-12")).toMatchObject({ estado: "correcta" });
    expect((await j.estadoOrden(o.id)).motivo).toBeNull();
  });
  it("donde no conocemos las medias sesiones, el cierre de ese día no cuenta: pudo ser anterior al envío", async () => {
    const j = await Juego.crear([v("TUCAN.SA", "SAO", "BRL", fijo(101), { rango: () => ({ apertura: 100, minimo: 90, maximo: 110 }) })], { BRL: fijo(5) });
    const [a] = [await import("@/lib/mercado/calendario")].map((c) => c.sesion("BVMF", "2027-01-11")!);
    j.hora(new Date(a.cierre.getTime() - 2 * 60 * 1000).toISOString());
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "TUCAN.SA", "compra", "cantidad", "10", "103");
    expect(o.sesion.fecha).toBe("2027-01-11");
    await j.noche("2027-01-11");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", fecha: "2027-01-12" });
  });
  it("una orden al cierre para mañana no hace que una limitada se salte la sesión de hoy", async () => {
    const j = await Juego.crear([v("TUCAN.SA", "SAO", "BRL", fijo(101), { rango: () => ({ apertura: 100, minimo: 90, maximo: 110 }) })], { BRL: fijo(5) });
    j.hora("2027-01-11T13:10:00Z"); // São Paulo, recién abierta: las órdenes al cierre ya van a la sesión siguiente
    const ana = await j.alta("Ana"), luis = await j.alta("Luis");
    const alCierre = await j.orden(luis, "TUCAN.SA", "compra", "cantidad", "10");
    const o = await j.orden(ana, "TUCAN.SA", "compra", "cantidad", "10", "95");
    expect([alCierre.sesion.fecha, o.sesion.fecha]).toEqual(["2027-01-12", "2027-01-11"]);
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
    expect((await j.estadoOrden(alCierre.id)).estado).toBe("pendiente");
    await j.noche("2027-01-12");
    expect((await j.estadoOrden(alCierre.id)).estado).toBe("ejecutada");
    expect(await j.integridad()).toEqual([]);
  });
  it("si el rango del día no es creíble, no se fía de los tramos: solo vale el cierre", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": { apertura: 100, minimo: 1, maximo: 110 } })]);
    j.hora(ABIERTA);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("pendiente");
  });
  it("un tramo fuera del rango del día no ejecuta nada", async () => {
    const { j, o } = await enviar("2027-01-11T14:00:00Z", "compra", "95"); // el 90 del día fue antes de enviarla
    j.precios.intradia = async () => [{ inicio: "2027-01-11T15:00:00Z", fin: "2027-01-11T15:05:00Z", apertura: "60", minimo: "60", maximo: "61" }];
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("pendiente");
  });
  it("solo se piden precios de 5 minutos cuando hacen falta", async () => {
    const { j } = await enviar("2027-01-11T14:00:00Z", "compra", "50");
    await j.noche("2027-01-11");
    await j.noche("2027-01-12");
    await j.noche("2027-01-13");
    expect(j.precios.peticionesIntradia).toBe(1);
  });
});

describe("cancelar una orden limitada", () => {
  const DIA = { "2027-01-11": { apertura: 100, minimo: 90, maximo: 110 } };
  const preparar = async () => {
    const j = await Juego.crear([faro(DIA)]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    const cancelar = (hora: string) => { j.hora(hora); return j.base.cliente({ usuario: ana }).rpc("cancelar_orden", { p_orden: o.id }); };
    return { j, ana, o, cancelar };
  };
  it("antes de que abra la bolsa, al momento", async () => {
    const { j, o, cancelar } = await preparar();
    expect(await cancelar("2027-01-11T07:59:00Z")).toBe("cancelada");
    expect((await j.estadoOrden(o.id)).estado).toBe("cancelada");
  });
  it("con la bolsa abierta no deshace un precio ya alcanzado", async () => {
    const { j, o, cancelar } = await preparar();
    expect(await cancelar("2027-01-11T14:00:00Z")).toBe("cancelacion_pedida");
    expect(await cancelar("2027-01-11T14:05:00Z")).toBe("cancelacion_pedida");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
  });
  it("tampoco si se alcanzó en los mismos cinco minutos en que se cancela", async () => {
    const j = await Juego.crear([faro(DIA)]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "99,9"); // abre a 100 y cae enseguida
    j.hora("2027-01-11T08:04:00Z");
    expect(await j.base.cliente({ usuario: ana }).rpc("cancelar_orden", { p_orden: o.id })).toBe("cancelacion_pedida");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
  });
  it("recién enviada, antes de que empiece otro tramo, se cancela al momento", async () => {
    const j = await Juego.crear([faro(DIA)]);
    j.hora("2027-01-11T09:01:00Z");
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    j.hora("2027-01-11T09:04:00Z");
    expect(await j.base.cliente({ usuario: ana }).rpc("cancelar_orden", { p_orden: o.id })).toBe("cancelada");
  });
  it("pero sí evita los que lleguen después", async () => {
    const { j, o, cancelar } = await preparar();
    expect(await cancelar("2027-01-11T08:30:00Z")).toBe("cancelacion_pedida");
    await j.noche("2027-01-11");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "cancelada", motivo: "Cancelada por ti." });
  });
  it("tras el cierre cuenta la sesión entera", async () => {
    const { j, o, cancelar } = await preparar();
    expect(await cancelar("2027-01-11T18:00:00Z")).toBe("cancelacion_pedida");
    await j.noche("2027-01-11");
    expect((await j.estadoOrden(o.id)).estado).toBe("ejecutada");
  });
  it("si falló una noche, cuentan las sesiones enteras anteriores a la cancelación", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO, "2027-01-12": { apertura: 100, minimo: 90, maximo: 110 } })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "95");
    j.hora("2027-01-12T14:00:00Z"); // la noche del 11 no se ejecutó; el 12 ya ha tocado 90
    expect(await j.base.cliente({ usuario: ana }).rpc("cancelar_orden", { p_orden: o.id })).toBe("cancelacion_pedida");
    await j.noche("2027-01-12");
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "ejecutada", fecha: "2027-01-12" });
  });
  it("otro participante no puede ni verla", async () => {
    const { j, o } = await preparar();
    const luis = await j.alta("Luis");
    expect(await j.base.cliente({ usuario: luis }).rpc("cancelar_orden", { p_orden: o.id })).toBe("no_encontrada");
  });
});

describe("splits, divisas, falta de negociación y recuperación", () => {
  it("un split ajusta el precio límite y las acciones", async () => {
    const j = await Juego.crear([v("NUBE", "NMS", "USD", tramos({ "2027-01-01": 400, "2027-01-13": 100 }), {
      splits: [{ fecha: "2027-01-13", numerador: 4, denominador: 1 }],
      rango: rangos({ "2027-01-01": { apertura: 400, minimo: 396, maximo: 404 }, "2027-01-13": { apertura: 100, minimo: 99, maximo: 101 }, "2027-01-14": { apertura: 98, minimo: 94, maximo: 101 } }),
    })], { USD: fijo(1) });
    j.hora("2027-01-11T09:00:00Z");
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "NUBE", "compra", "cantidad", "10", "380"); // 95 tras el split
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-13"]) await j.noche(d);
    expect((await j.estadoOrden(o.id)).estado).toBe("pendiente"); // sin ajustar, 380 se habría comprado a 100
    await j.noche("2027-01-14");
    const op = await ultima(j, ana);
    expect([op.cantidad, num(op.precio_local)]).toEqual(["40", 95]);
  });
  it("un split posterior no estropea el rango ni los tramos de un día recuperado", async () => {
    const j = await Juego.crear([v("NUBE", "NMS", "USD", tramos({ "2027-01-01": 400, "2027-01-13": 100 }), {
      splits: [{ fecha: "2027-01-13", numerador: 4, denominador: 1 }],
      rango: rangos({ "2027-01-01": { apertura: 400, minimo: 360, maximo: 420 }, "2027-01-13": { apertura: 100, minimo: 99, maximo: 101 } }),
    })], { USD: fijo(1) });
    j.hora("2027-01-11T14:40:00Z"); // Nueva York, abierta
    const ana = await j.alta("Ana");
    await j.orden(ana, "NUBE", "compra", "cantidad", "10", "380");
    await j.noche("2027-01-14"); // todo de golpe: Yahoo ya sirve el 11 dividido entre 4
    expect((await j.cartera(ana)).operaciones.find((o) => o.tipo === "compra")).toMatchObject({ cantidad: "10", fecha_sesion: "2027-01-11" });
    expect(num((await j.cartera(ana)).operaciones.find((o) => o.tipo === "compra")!.precio_local)).toBe(380);
    expect((await j.cartera(ana)).posiciones[0].cantidad).toBe("40");
  });
  it("Londres: el límite se escribe en libras aunque cotice en peniques", async () => {
    const j = await Juego.crear([v("NIEBLA.L", "LSE", "GBp", fijo(250), { rango: fijo2({ apertura: 250, minimo: 238, maximo: 255 }) })], { GBP: fijo(0.8) });
    j.hora(ABIERTA);
    const ana = await j.alta("Ana");
    await j.orden(ana, "NIEBLA.L", "compra", "cantidad", "1000", "2,40");
    await j.noche("2027-01-11");
    const op = await ultima(j, ana);
    expect([num(op.precio_local), op.divisa, num(op.importe_eur)]).toEqual([2.4, "GBP", 3000]);
  });
  it("sin volumen no caduca; si el valor deja de cotizar, sí", async () => {
    const j = await Juego.crear([
      v("QUIETA.MC", "MCE", "EUR", fijo(10), { volumen: () => 0 }), v("FIN.MC", "MCE", "EUR", (f) => (f < "2027-01-12" ? 10 : null)),
    ]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const quieta = await j.orden(ana, "QUIETA.MC", "compra", "importe", "100", "10"), fin = await j.orden(ana, "FIN.MC", "compra", "importe", "100", "5");
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-18", "2027-01-19"]) await j.noche(d);
    expect(await j.estadoOrden(quieta.id)).toMatchObject({ estado: "pendiente", fecha: "2027-01-20" });
    expect((await j.estadoOrden(fin.id)).estado).toBe("caducada");
  });
  it("noche a noche o recuperando varias de golpe, el registro es el mismo; y repetir no cambia nada", async () => {
    const montar = async () => {
      const j = await Juego.crear([faro({ "2027-01-11": QUIETO, "2027-01-13": { apertura: 100, minimo: 94, maximo: 112 } })]);
      j.hora(ABIERTA);
      const ana = await j.alta("Ana");
      await j.orden(ana, "FARO.MC", "compra", "cantidad", "10");
      await j.orden(ana, "FARO.MC", "compra", "cantidad", "3", "95");
      await j.orden(ana, "FARO.MC", "venta", "cantidad", "4", "110");
      return j;
    };
    const limpia = async (j: Juego) => (await j.huella()).replace(/[0-9a-f-]{36}/g, "x").replace(/"id":\d+/g, "");
    const a = await montar(), b = await montar();
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"]) await a.noche(d);
    await b.noche("2027-01-14");
    expect((await a.sql("select 1 from operaciones")).length).toBe(3);
    expect(await limpia(b)).toBe(await limpia(a));
    const antes = await a.huella();
    await a.proceso();
    expect(await a.huella()).toBe(antes);
    expect(await a.integridad()).toEqual([]);
  });
  it("un lote sin las horas de apertura, como el de la versión anterior de la web, no interrumpe la noche", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO })]);
    j.hora(ANTES);
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FARO.MC", "compra", "cantidad", "10", "50");
    const [a] = await j.sql<{ id: number }>("select id from activos where ticker = 'FARO.MC'");
    await j.servidor.rpc("guardar_mercado", { p: { cierres: [{ activo_id: a.id, fecha: "2027-01-11", precio: "101", volumen: 1, fuente: "x" }] } });
    await j.servidor.rpc("procesar_cierre", { p_momento: "2027-01-11T16:30:00Z", p_activos: [{ activo_id: a.id, fecha: "2027-01-11",
      con_volumen: true, sig_fecha: "2027-01-12", sig_cierre: "2027-01-12T16:30:00Z", sig_limite: "2027-01-12T16:30:00Z" }] });
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", fecha: "2027-01-12" });
  });
  it("rechaza un precio límite que no se entiende", async () => {
    const j = await Juego.crear([faro({ "2027-01-11": QUIETO })]);
    j.hora(ABIERTA);
    const ana = await j.alta("Ana"), activoId = await j.activo("FARO.MC");
    for (const precioLimite of ["abc", "0", "-5"]) {
      expect(await enviarOrden(j.servidor, { usuario: ana, activoId, lado: "compra", modo: "cantidad", valor: "1", precioLimite, clave: crypto.randomUUID() }, j.base.ahora()))
        .toMatchObject({ ok: false, error: expect.stringMatching(/precio límite/) });
    }
    expect(await j.sql("select 1 from ordenes")).toEqual([]);
  });
});

function fijo2(r: Rango) { return () => r; }

describe("datos de Yahoo para las órdenes limitadas", () => {
  const meta = { symbol: "NIEBLA.L", currency: "GBp", exchangeName: "LSE", instrumentType: "EQUITY", exchangeTimezoneName: "Europe/London" };
  const q = (iso: string, open: number, low: number, high: number, close: number) => ({ date: new Date(iso), open, low, high, close, volume: 1 });
  const sesion = { fecha: "2027-01-12", apertura: new Date("2027-01-12T08:00:00Z"), cierre: new Date("2027-01-12T16:30:00Z") };
  const respuesta = (quotes: RespuestaChart["quotes"]): RespuestaChart => ({ meta, quotes });
  it("convierte a libras y descarta lo que no es de esa sesión: la última barra puede ser de otro día", () => {
    const t = interpretarTramos(respuesta([
      q("2027-01-12T08:00:00Z", 250, 249, 251, 250.5), q("2027-01-12T08:05:00Z", 250.5, 240, 251, 248),
      q("2027-01-12T16:30:00Z", 200, 200, 200, 200), q("2027-01-14T12:30:00Z", 300, 300, 300, 300),
    ]), sesion, { cierre: "2.48", unidades: 100, factorSplits: "1" });
    expect(t).toEqual([
      { inicio: "2027-01-12T08:00:00.000Z", fin: "2027-01-12T08:05:00.000Z", apertura: "2.5", minimo: "2.49", maximo: "2.51" },
      { inicio: "2027-01-12T08:05:00.000Z", fin: "2027-01-12T08:10:00.000Z", apertura: "2.505", minimo: "2.4", maximo: "2.51" },
    ]);
  });
  it("descarta un tramo en unidades equivocadas", () => {
    const t = interpretarTramos(respuesta([q("2027-01-12T08:00:00Z", 2.5, 2.49, 2.51, 2.5), q("2027-01-12T08:05:00Z", 250, 249, 251, 250)]), sesion,
      { cierre: "2.5", unidades: 100, factorSplits: "1" });
    expect(t.map((x) => x.minimo)).toEqual(["2.49"]);
  });
  it("deshace un split posterior solo si la serie lo lleva aplicado, y rechaza lo que no cuadra", () => {
    const con = (precio: number, cierre: string) => interpretarTramos(respuesta([q("2027-01-12T08:00:00Z", precio, precio, precio, precio)]), sesion,
      { cierre, unidades: 100, factorSplits: "4" });
    expect(con(250, "10")[0].minimo).toBe("10");
    expect(con(1000, "10")[0].minimo).toBe("10");
    expect(() => con(500, "10")).toThrow(/no cuadran/);
  });
  it("un rango diario imposible se ignora y queda solo el cierre", async () => {
    const p = new YahooPrecios(async () => respuesta([q("2027-01-12T08:00:00Z", 250, 2.5, 251, 250), q("2027-01-13T08:00:00Z", 250, 240, 255, 250)]), 1);
    const { barras } = await p.historial("NIEBLA.L", "2027-01-01");
    expect(barras[0]).toEqual({ fecha: "2027-01-12", cierre: "2.5", volumen: 1 });
    expect(barras[1]).toMatchObject({ apertura: "2.5", minimo: "2.4", maximo: "2.55" });
  });
});
