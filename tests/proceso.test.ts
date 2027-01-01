import { describe, expect, it } from "vitest";
import type { ValorSimulado } from "@/lib/mercado/simulado";
import { Juego, num, tramos } from "./ayuda";

const v = (ticker: string, codigoBolsa: string, moneda: string, precio: ValorSimulado["precio"], mas: Partial<ValorSimulado> = {}): ValorSimulado =>
  ({ ticker, nombre: `${ticker} inventada`, codigoBolsa, moneda, precio, ...mas });
const fijo = (n: number) => () => n;
const TRES = [v("SAKURA.T", "JPX", "JPY", fijo(1000)), v("FARO.MC", "MCE", "EUR", fijo(10)), v("LAGO", "NYQ", "USD", fijo(50))];
const FX = { JPY: fijo(100), USD: fijo(1) };
const ops = (j: Juego) => j.sql<{ ticker: string; tipo: string; f: string }>(
  "select ticker, o.tipo, fecha_sesion::text as f from operaciones o join activos a on a.id = activo_id order by momento, o.id");

/** Ana con 50.000 € en Tokio y 50.000 € en Nueva York, sin efectivo. */
async function invertida() {
  const j = await Juego.crear(TRES, FX);
  j.hora("2027-01-12T00:10:00Z");
  const ana = await j.alta("Ana");
  await j.sql("update configuracion set comision = 0 where id");
  await j.orden(ana, "SAKURA.T", "compra", "importe", "50000");
  await j.orden(ana, "LAGO", "compra", "importe", "50000");
  await j.noche("2027-01-12");
  expect(num((await j.cartera(ana)).efectivo)).toBe(0);
  return { j, ana };
}

describe("orden de ejecución entre bolsas", () => {
  it("una venta en Tokio financia una compra en Nueva York el mismo día", async () => {
    const { j, ana } = await invertida();
    j.hora("2027-01-13T00:30:00Z"); // Tokio abierto
    const compra = await j.orden(ana, "LAGO", "compra", "importe", "50000"); // enviada antes que la venta
    await j.orden(ana, "SAKURA.T", "venta", "todo");
    await j.noche("2027-01-13");
    expect((await j.estadoOrden(compra.id)).estado).toBe("ejecutada");
    expect((await ops(j)).slice(2).map((o) => `${o.ticker} ${o.tipo}`)).toEqual(["SAKURA.T venta", "LAGO compra"]);
  });
  it("pero una venta en Nueva York no financia una compra en Tokio de la misma fecha", async () => {
    const { j, ana } = await invertida();
    j.hora("2027-01-13T00:30:00Z");
    await j.orden(ana, "LAGO", "venta", "todo");
    const compra = await j.orden(ana, "SAKURA.T", "compra", "importe", "1000");
    await j.noche("2027-01-13");
    expect(await j.estadoOrden(compra.id)).toMatchObject({ estado: "rechazada", fecha: "2027-01-13" });
  });
  it("tampoco si el cierre de Tokio llega con una noche de retraso", async () => {
    const { j, ana } = await invertida();
    j.hora("2027-01-13T00:30:00Z");
    await j.orden(ana, "LAGO", "venta", "todo");
    const compra = await j.orden(ana, "SAKURA.T", "compra", "importe", "1000");
    j.precios.averias.add("SAKURA.T");
    await j.noche("2027-01-13");
    expect((await j.estadoOrden(compra.id)).estado).toBe("pendiente");
    j.precios.averias.clear();
    await j.noche("2027-01-14");
    expect(await j.estadoOrden(compra.id)).toMatchObject({ estado: "rechazada", fecha: "2027-01-13" });
    expect(await j.integridad()).toEqual([]);
  });
  it("una compra recuperada con retraso no puede gastar lo que otra posterior ya gastó", async () => {
    const j = await Juego.crear(TRES, FX);
    await j.sql("update configuracion set comision = 0 where id");
    j.hora("2027-01-13T00:30:00Z");
    const ana = await j.alta("Ana");
    const tokio = await j.orden(ana, "SAKURA.T", "compra", "importe", "60000");
    const ny = await j.orden(ana, "LAGO", "compra", "importe", "60000");
    j.precios.averias.add("SAKURA.T");
    await j.noche("2027-01-13"); // Nueva York se ejecuta; Tokio espera su dato
    j.precios.averias.clear();
    expect((await j.noche("2027-01-14")).estado).toBe("correcta");
    expect((await j.estadoOrden(ny.id)).estado).toBe("ejecutada");
    expect((await j.estadoOrden(tokio.id)).motivo).toBe("Efectivo insuficiente: hacían falta 60.000,00 € y había 40.000,00 €.");
  });
  it("en el mismo cierre, primero las ventas y luego las compras por orden de envío", async () => {
    const j = await Juego.crear([...TRES, v("PINAR.MC", "MCE", "EUR", fijo(20))], FX);
    await j.sql("update configuracion set comision = 0 where id");
    j.hora("2027-01-12T09:00:00Z");
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "importe", "100000");
    await j.noche("2027-01-12");
    j.hora("2027-01-13T09:00:00Z");
    const a = await j.orden(ana, "PINAR.MC", "compra", "importe", "60000");
    j.hora("2027-01-13T09:01:00Z");
    const b = await j.orden(ana, "PINAR.MC", "compra", "importe", "60000");
    j.hora("2027-01-13T09:02:00Z");
    await j.orden(ana, "FARO.MC", "venta", "todo");
    await j.noche("2027-01-13");
    expect([(await j.estadoOrden(a.id)).estado, (await j.estadoOrden(b.id)).estado]).toEqual(["ejecutada", "rechazada"]);
  });
  it("Tokio, Madrid y Nueva York el mismo día: sesión asignada a cada una", async () => {
    const j = await Juego.crear(TRES, FX);
    j.hora("2027-01-13T10:00:00Z"); // Tokio ya cerró
    const ana = await j.alta("Ana");
    for (const t of ["LAGO", "FARO.MC", "SAKURA.T"]) await j.orden(ana, t, "compra", "importe", "100");
    await j.noche("2027-01-13");
    expect((await ops(j)).map((o) => `${o.ticker} ${o.f}`)).toEqual(["FARO.MC 2027-01-13", "LAGO 2027-01-13"]);
    await j.noche("2027-01-14");
    expect((await ops(j)).at(-1)).toMatchObject({ ticker: "SAKURA.T", f: "2027-01-14" });
  });
});

describe("límites y cancelación", () => {
  it("se cancela antes del cierre, no después", async () => {
    const j = await Juego.crear(TRES, FX);
    j.hora("2027-01-13T16:00:00Z");
    const ana = await j.alta("Ana"), luis = await j.alta("Luis");
    const o1 = await j.orden(ana, "FARO.MC", "compra", "importe", "100");
    const o2 = await j.orden(ana, "FARO.MC", "compra", "importe", "200");
    const cancelar = (u: string, id: number) => j.base.cliente({ usuario: u }).rpc("cancelar_orden", { p_orden: id });
    expect(await cancelar(luis, o1.id)).toBe("no_encontrada"); // la de otro, ni verla
    expect(await cancelar(ana, o1.id)).toBe("cancelada");
    j.hora("2027-01-13T16:30:00Z");
    expect(await cancelar(ana, o2.id)).toBe("limite_pasado");
    await j.noche("2027-01-13");
    expect(await cancelar(ana, o2.id)).toBe("ya_resuelta");
    expect((await ops(j)).length).toBe(1);
  });
  it("reenviar el mismo formulario no duplica la orden", async () => {
    const j = await Juego.crear(TRES, FX);
    j.hora("2027-01-13T10:00:00Z");
    const ana = await j.alta("Ana");
    const activo = await j.activo("FARO.MC");
    const { enviarOrden } = await import("@/lib/ordenes");
    const p = { usuario: ana, activoId: activo, lado: "compra", modo: "importe", valor: "100", clave: crypto.randomUUID() } as const;
    const [a, b] = [await enviarOrden(j.servidor, p, j.base.ahora()), await enviarOrden(j.servidor, p, j.base.ahora())];
    expect(a).toEqual(b);
    expect((await j.sql("select 1 from ordenes")).length).toBe(1);
  });
  it("bolsa que abre en domingo: se ejecuta con el tipo del viernes", async () => {
    const j = await Juego.crear([v("DUNA.SR", "SAU", "SAR", fijo(40))], { SAR: fijo(4) }, () => "Yahoo");
    j.hora("2027-01-08T12:00:00Z"); // viernes
    const ana = await j.alta("Ana");
    await j.orden(ana, "DUNA.SR", "compra", "cantidad", "10");
    await j.noche("2027-01-10");
    const [op] = (await j.cartera(ana)).operaciones;
    expect([op.fecha_sesion, op.tipo_cambio_fecha, num(op.importe_eur)]).toEqual(["2027-01-10", "2027-01-08", 100]);
  });
});

describe("sin volumen o sin datos", () => {
  it("sin volumen sigue pendiente y caduca a las cinco sesiones", async () => {
    const j = await Juego.crear([v("QUIETA.MC", "MCE", "EUR", fijo(10), { volumen: () => 0 })]);
    j.hora("2027-01-11T09:00:00Z");
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "QUIETA.MC", "compra", "importe", "100");
    for (const d of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"]) await j.noche(d);
    expect(await j.estadoOrden(o.id)).toMatchObject({ estado: "pendiente", intentos: 4, fecha: "2027-01-15" });
    await j.noche("2027-01-15");
    expect((await j.estadoOrden(o.id)).estado).toBe("caducada");
    expect(num((await j.cartera(ana)).efectivo)).toBe(100000);
  });
  it("si falta el cierre, la orden espera, la valoración es provisional y luego se corrige sola", async () => {
    const precio = tramos({ "2027-01-01": 10, "2027-01-13": 12, "2027-01-14": 15 });
    const j = await Juego.crear([v("FARO.MC", "MCE", "EUR", precio)]);
    j.hora("2027-01-12T09:00:00Z");
    const ana = await j.alta("Ana");
    await j.orden(ana, "FARO.MC", "compra", "cantidad", "1000");
    await j.noche("2027-01-12");
    await j.orden(ana, "FARO.MC", "venta", "cantidad", "500");
    j.precios.averias.add("FARO.MC");
    expect((await j.noche("2027-01-13")).estado).toBe("con_avisos");
    let s = (await j.cartera(ana)).serie.at(-1)!;
    expect([s.provisional, num(s.total)]).toEqual([true, 99990]);
    j.precios.averias.clear();
    await j.noche("2027-01-14");
    const c = await j.cartera(ana);
    expect(c.serie.slice(-2).map((x) => [x.fecha, x.provisional, num(x.total)]))
      .toEqual([["2027-01-13", false, 101984], ["2027-01-14", false, 103484]]); // 500 vendidas a 12 y 500 que siguen
    s = c.serie.at(-1)!;
    expect(c.operaciones[0]).toMatchObject({ tipo: "venta", fecha_sesion: "2027-01-13" });
  });
  it("si falla el BCE, lo que cotiza en otra divisa espera y lo que cotiza en euros no", async () => {
    const j = await Juego.crear(TRES, FX);
    j.hora("2027-01-12T09:00:00Z");
    const ana = await j.alta("Ana");
    const usd = await j.orden(ana, "LAGO", "compra", "importe", "100");
    const eur = await j.orden(ana, "FARO.MC", "compra", "importe", "100");
    j.fx.averia = true;
    await j.noche("2027-01-12");
    expect([(await j.estadoOrden(usd.id)).estado, (await j.estadoOrden(eur.id)).estado]).toEqual(["pendiente", "ejecutada"]);
    j.fx.averia = false;
    await j.noche("2027-01-13");
    expect(await j.estadoOrden(usd.id)).toMatchObject({ estado: "ejecutada", fecha: "2027-01-12" });
  });
  it("un valor excluido de bolsa no deja órdenes atrapadas", async () => {
    const j = await Juego.crear([v("FIN.MC", "MCE", "EUR", (f) => (f < "2027-01-12" ? 10 : null))]);
    j.hora("2027-01-12T09:00:00Z");
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "FIN.MC", "compra", "importe", "100");
    for (const d of ["2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-18"]) await j.noche(d);
    expect((await j.estadoOrden(o.id)).estado).toBe("caducada");
  });
});

describe("repetición y recuperación", () => {
  const valores = () => [
    v("SAKURA.T", "JPX", "JPY", tramos({ "2027-01-01": 1000, "2027-01-13": 1100, "2027-01-15": 900 }), { dividendos: [{ fecha: "2027-01-14", importe: 20 }] }),
    v("LAGO", "NYQ", "USD", tramos({ "2027-01-01": 50, "2027-01-14": 60 })),
  ];
  const fx = { JPY: tramos({ "2027-01-01": 100, "2027-01-14": 110 }), USD: tramos({ "2027-01-01": 1, "2027-01-15": 1.2 }) };
  const preparar = async () => {
    const j = await Juego.crear(valores(), fx);
    j.hora("2027-01-12T00:10:00Z");
    const ana = await j.alta("Ana");
    await j.orden(ana, "SAKURA.T", "compra", "importe", "30000");
    await j.orden(ana, "LAGO", "compra", "importe", "30000");
    return { j, ana };
  };
  it("ejecutarlo dos y tres veces no cambia nada", async () => {
    const { j } = await preparar();
    for (const d of ["2027-01-12", "2027-01-13", "2027-01-14"]) await j.noche(d);
    const antes = await j.huella();
    const r = await j.proceso();
    await j.proceso();
    expect(r).toMatchObject({ estado: "correcta", cierres: 0, ejecutadas: 0 });
    expect(await j.huella()).toBe(antes);
  });
  it("la base de datos también ignora un cierre repetido, sin depender del proceso", async () => {
    const j = await Juego.crear([v("QUIETA.MC", "MCE", "EUR", fijo(10), { volumen: () => 0 })]);
    j.hora("2027-01-12T09:00:00Z");
    const ana = await j.alta("Ana");
    const o = await j.orden(ana, "QUIETA.MC", "compra", "importe", "100");
    const [a] = await j.sql<{ id: number }>("select id from activos where ticker = 'QUIETA.MC'");
    const cierre = () => j.servidor.rpc("procesar_cierre", { p_momento: "2027-01-12T16:30:00Z", p_activos: [{ activo_id: a.id, fecha: "2027-01-12",
      con_volumen: false, sig_fecha: "2027-01-13", sig_cierre: "2027-01-13T16:30:00Z", sig_limite: "2027-01-13T16:30:00Z" }] });
    expect(await cierre()).toMatchObject({ activos: 1 });
    expect(await cierre()).toMatchObject({ activos: 0 });
    expect((await j.estadoOrden(o.id)).intentos).toBe(1);
  });
  it("tras varias noches fallidas recupera en orden y llega al mismo sitio", async () => {
    const a = await preparar(), b = await preparar();
    for (const d of ["2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"]) await a.j.noche(d);
    await b.j.noche("2027-01-12");
    b.j.precios.averias.add("*");
    b.j.fx.averia = true;
    await b.j.noche("2027-01-13"); // todo caído
    b.j.precios.averias.clear();
    b.j.fx.averia = false; // la del 14 ni siquiera se lanza
    await b.j.noche("2027-01-15");
    const limpia = async (j: Juego) => (await j.huella()).replace(/[0-9a-f-]{36}/g, "x").replace(/"id":\d+/g, "");
    expect(await limpia(b.j)).toBe(await limpia(a.j));
  });
  it("si se queda sin tiempo, para entre dos cierres y la siguiente vez continúa", async () => {
    const { j, ana } = await preparar();
    const { procesoNocturno } = await import("@/lib/proceso/nocturno");
    j.hora("2027-01-13T03:15:00Z");
    const r = await procesoNocturno({ db: j.servidor, precios: j.precios, fx: j.fx, ahora: () => j.base.ahora(), plazoMs: -1 });
    expect(r).toMatchObject({ estado: "con_avisos", cierres: 0 });
    expect((await j.proceso()).ejecutadas).toBe(2);
    expect((await j.cartera(ana)).serie.every((s) => !s.provisional)).toBe(true);
  });
  it("dos ejecuciones a la vez: la segunda se retira", async () => {
    const { j } = await preparar();
    await j.servidor.rpc("iniciar_ejecucion", { p_origen: "programada" });
    expect((await j.noche("2027-01-12")).estado).toBe("ocupado");
  });
  it("reconstruye efectivo y posiciones desde el registro, y detecta una manipulación", async () => {
    const { j } = await preparar();
    for (const d of ["2027-01-12", "2027-01-14"]) await j.noche(d);
    expect(await j.integridad()).toEqual([]);
    await j.sql("update posiciones set cantidad = cantidad + 1 where activo_id = (select id from activos where ticker = 'LAGO')");
    await j.sql("update carteras set efectivo = efectivo + 0.01 where true");
    expect(await j.integridad()).toHaveLength(2);
  });
});

it("el índice parte del mismo capital y del último cierre anterior al alta", async () => {
  const j = await Juego.crear([]);
  (j.precios as unknown as { valores: ValorSimulado[] }).valores[0] = v("VWCE.DE", "GER", "EUR",
    tramos({ "2027-01-01": 100, "2027-01-12": 110, "2027-01-13": 55 }), { tipo: "ETF", splits: [{ fecha: "2027-01-13", numerador: 2, denominador: 1 }] });
  j.hora("2027-01-12T09:00:00Z");
  const ana = await j.alta("Ana");
  await j.noche("2027-01-12");
  await j.noche("2027-01-13");
  expect((await j.cartera(ana)).serie.map((s) => [s.fecha, Math.round(num(s.indice))]))
    .toEqual([["2027-01-11", 100000], ["2027-01-12", 110000], ["2027-01-13", 110000]]);
});
