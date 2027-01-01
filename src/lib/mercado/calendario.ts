import datos from "./calendarios.json";

/** Fecha local de una sesión, siempre "AAAA-MM-DD". */
export type Fecha = string;

interface CalendarioBolsa {
  zona: string;
  abre: string;
  cierra: string;
  dias: number[];
  limite: string;
  desde: Fecha;
  hasta: Fecha;
  festivos: string[];
  especiales: Record<string, string[]>;
}

const CALENDARIOS = datos.bolsas as unknown as Record<string, CalendarioBolsa>;

export interface Sesion {
  bolsa: string;
  fecha: Fecha;
  apertura: Date;
  cierre: Date;
  /** Hasta cuándo se puede enviar o cancelar una orden para esta sesión. */
  limite: Date;
  limiteEs: "cierre" | "apertura";
}

export class CalendarioAgotado extends Error {
  constructor(bolsa: string, hasta: Fecha) {
    super(`El calendario de ${bolsa} termina el ${hasta}. Hay que regenerar calendarios.json.`);
  }
}

export function calendarioDe(bolsa: string): CalendarioBolsa {
  const c = CALENDARIOS[bolsa];
  if (!c) throw new Error(`Bolsa sin calendario: ${bolsa}`);
  return c;
}

export function sumarDias(fecha: Fecha, dias: number): Fecha {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** 1 = lunes … 7 = domingo. */
export const diaSemana = (fecha: Fecha) => new Date(`${fecha}T00:00:00Z`).getUTCDay() || 7;

const formatos = new Map<string, Intl.DateTimeFormat>();
function partes(instante: Date, zona: string) {
  let f = formatos.get(zona);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatos.set(zona, f);
  }
  return Object.fromEntries(f.formatToParts(instante).map((p) => [p.type, p.value]));
}

export function fechaEnZona(instante: Date, zona: string): Fecha {
  const p = partes(instante, zona);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Convierte una hora local a UTC con el desfase vigente ese día: los cambios de hora salen solos. */
export function horaLocalAUtc(fecha: Fecha, hora: string, zona: string): Date {
  const objetivo = Date.parse(`${fecha}T${hora}:00Z`);
  const desfase = (t: number) => {
    const p = partes(new Date(t), zona);
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - t;
  };
  const aprox = objetivo - desfase(objetivo);
  return new Date(objetivo - desfase(aprox));
}

export function sesion(bolsa: string, fecha: Fecha): Sesion | null {
  const c = calendarioDe(bolsa);
  if (fecha > c.hasta) throw new CalendarioAgotado(bolsa, c.hasta);
  const especial = c.especiales[fecha];
  if (!especial && (!c.dias.includes(diaSemana(fecha)) || c.festivos.includes(fecha))) return null;
  const [abre, cierra] = especial ?? [c.abre, c.cierra];
  const apertura = horaLocalAUtc(fecha, abre, c.zona);
  const cierre = horaLocalAUtc(fecha, cierra, c.zona);
  const limiteEs = c.limite === "cierre" ? "cierre" : "apertura";
  return { bolsa, fecha, apertura, cierre, limiteEs, limite: limiteEs === "cierre" ? cierre : apertura };
}

/** Primera sesión posterior a una fecha. */
export function siguienteSesion(bolsa: string, despuesDe: Fecha): Sesion {
  for (let f = sumarDias(despuesDe, 1); ; f = sumarDias(f, 1)) {
    const s = sesion(bolsa, f);
    if (s) return s;
  }
}

/**
 * Primera sesión que cuenta para una orden enviada ahora: la primera cuyo límite no ha pasado.
 * Una orden limitada vale hasta el cierre aunque el límite sea la apertura, porque solo mira precios posteriores al envío.
 */
export function sesionParaOrden(bolsa: string, ahora: Date, limitada = false): Sesion {
  let s = siguienteSesion(bolsa, sumarDias(fechaEnZona(ahora, calendarioDe(bolsa).zona), -1));
  while ((limitada ? s.cierre : s.limite).getTime() <= ahora.getTime()) s = siguienteSesion(bolsa, s.fecha);
  return s;
}

/** Sesiones con fecha en (desde, hasta]. */
export function sesionesEntre(bolsa: string, desde: Fecha, hasta: Fecha): Sesion[] {
  const salida: Sesion[] = [];
  for (let f = sumarDias(desde, 1); f <= hasta; f = sumarDias(f, 1)) {
    const s = sesion(bolsa, f);
    if (s) salida.push(s);
  }
  return salida;
}

/** Calendarios a los que les quedan menos de `margen` días. */
export function calendariosPorCaducar(ahora: Date, bolsas = Object.keys(CALENDARIOS), margen = 60) {
  const tope = sumarDias(ahora.toISOString().slice(0, 10), margen);
  return bolsas.filter((x) => calendarioDe(x).hasta < tope).map((x) => ({ bolsa: x, hasta: calendarioDe(x).hasta }));
}
