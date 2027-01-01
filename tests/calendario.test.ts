import { describe, expect, it } from "vitest";
import { horaLocalAUtc, sesion, sesionParaOrden, sesionesEntre, calendariosPorCaducar } from "@/lib/mercado/calendario";
import { diaBce } from "@/lib/mercado/bce";

const orden = (bolsa: string, iso: string) => sesionParaOrden(bolsa, new Date(iso)).fecha;
const cierre = (bolsa: string, f: string) => sesion(bolsa, f)?.cierre.toISOString() ?? null;

describe("sesión asignada a una orden", () => {
  it("antes del cierre entra en la sesión de hoy; a partir del cierre, en la siguiente", () => {
    expect(orden("XMAD", "2027-01-12T16:29:59Z")).toBe("2027-01-12"); // 17:29:59 en Madrid
    expect(orden("XMAD", "2027-01-12T16:30:00Z")).toBe("2027-01-13");
  });
  it("Tokio, Madrid y Nueva York el mismo instante: cada una según su reloj", () => {
    const t = "2027-01-12T10:00:00Z"; // Tokio ya cerró (06:30 UTC)
    expect([orden("XTKS", t), orden("XMAD", t), orden("XNYS", t)]).toEqual(["2027-01-13", "2027-01-12", "2027-01-12"]);
    expect(cierre("XTKS", "2027-01-12")).toBe("2027-01-12T06:30:00.000Z");
    expect(cierre("XMAD", "2027-01-12")).toBe("2027-01-12T16:30:00.000Z");
    expect(cierre("XNYS", "2027-01-12")).toBe("2027-01-12T21:00:00.000Z");
  });
  it("fecha local distinta de la UTC: por la noche en UTC ya es mañana en Tokio", () => {
    expect(orden("XTKS", "2027-01-12T20:00:00Z")).toBe("2027-01-13");
  });
  it("festivo local: salta a la siguiente sesión de esa bolsa", () => {
    expect(sesion("XTKS", "2027-01-11")).toBeNull(); // mayoría de edad en Japón
    expect(orden("XTKS", "2027-01-10T23:00:00Z")).toBe("2027-01-12");
    expect(orden("XMAD", "2027-03-26T09:00:00Z")).toBe("2027-03-30"); // Viernes Santo y Lunes de Pascua
  });
  it("media sesión: el límite es el cierre anticipado", () => {
    expect(cierre("XNYS", "2026-11-27")).toBe("2026-11-27T18:00:00.000Z"); // 13:00 en Nueva York
    expect(orden("XNYS", "2026-11-27T18:30:00Z")).toBe("2026-11-30");
    expect(cierre("XMAD", "2026-12-24")).toBe("2026-12-24T13:00:00.000Z");
  });
  it("sin medias sesiones confirmadas, el límite es la apertura", () => {
    const s = sesion("XSAU", "2027-01-10")!; // domingo
    expect(s.limiteEs).toBe("apertura");
    expect(s.limite).toEqual(s.apertura);
    expect(s.apertura.toISOString()).toBe("2027-01-10T07:00:00.000Z");
    expect(orden("XSAU", "2027-01-10T06:59:00Z")).toBe("2027-01-10");
    expect(orden("XSAU", "2027-01-10T07:01:00Z")).toBe("2027-01-11");
  });
  it("Riad abre en domingo y descansa viernes y sábado", () => {
    expect(sesionesEntre("XSAU", "2027-01-06", "2027-01-12").map((s) => s.fecha))
      .toEqual(["2027-01-07", "2027-01-10", "2027-01-11", "2027-01-12"]);
  });
});

describe("cambios de hora desfasados", () => {
  it("entre el 14 y el 28 de marzo de 2027, Nueva York cierra una hora antes vista desde Madrid", () => {
    const enMadrid = (f: string) => sesion("XNYS", f)!.cierre.toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", timeStyle: "short" });
    expect([enMadrid("2027-03-12"), enMadrid("2027-03-15"), enMadrid("2027-03-25"), enMadrid("2027-03-29")])
      .toEqual(["22:00", "21:00", "21:00", "22:00"]);
    expect(orden("XNYS", "2027-03-15T20:30:00Z")).toBe("2027-03-16"); // con el horario de invierno habría entrado
    expect(orden("XNYS", "2027-03-12T20:30:00Z")).toBe("2027-03-12");
  });
  it("otoño: Europa cambia una semana antes", () => {
    expect(cierre("XNYS", "2026-10-28")).toBe("2026-10-28T20:00:00.000Z");
    expect(cierre("XMAD", "2026-10-28")).toBe("2026-10-28T16:30:00.000Z");
    expect(cierre("XMAD", "2026-10-23")).toBe("2026-10-23T15:30:00.000Z");
  });
  it("hora local a UTC en el hemisferio sur", () => {
    expect(horaLocalAUtc("2027-01-12", "16:00", "Australia/Sydney").toISOString()).toBe("2027-01-12T05:00:00.000Z");
    expect(horaLocalAUtc("2027-07-12", "16:00", "Australia/Sydney").toISOString()).toBe("2027-07-12T06:00:00.000Z");
  });
});

it("días sin tipos del BCE", () => {
  expect(["2027-01-01", "2027-03-26", "2027-03-29", "2027-12-27", "2027-05-01", "2027-01-09"].map(diaBce))
    .toEqual([false, false, false, true, false, false]);
});

it("avisa de los calendarios que van a caducar", () => {
  expect(calendariosPorCaducar(new Date("2027-01-15T00:00:00Z"))).toEqual([]);
  expect(calendariosPorCaducar(new Date("2027-11-15T00:00:00Z")).map((x) => x.bolsa)).toContain("XSHG");
});
