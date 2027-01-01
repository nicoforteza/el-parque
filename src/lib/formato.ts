/** Formatos en español. Aceptan texto para no perder decimales: Intl formatea cadenas decimales sin pasar por float. */
type Numero = string | number | null | undefined;

const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat("es-ES", { useGrouping: "always", ...o } as Intl.NumberFormatOptions);
const F = {
  dos: nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  cero: nf({ maximumFractionDigits: 0 }),
  uno: nf({ minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  cantidad: nf({ maximumFractionDigits: 6 }),
  precio: nf({ minimumFractionDigits: 2, maximumFractionDigits: 4 }),
  tipo: nf({ minimumSignificantDigits: 4, maximumSignificantDigits: 5 }),
};
const dar = (f: Intl.NumberFormat, n: Numero) => f.format((n ?? 0) as unknown as number).replace("-", "−");
/** Añade «+» a lo positivo. Lo que se redondea a cero va sin signo. */
const firmar = (s: string) => (/[1-9]/.test(s) ? (s.startsWith("−") ? s : `+${s}`) : s.replace("−", ""));
const NB = "\u00a0";

export const eur = (n: Numero) => `${dar(F.dos, n)}${NB}€`;
export const eurCero = (n: Numero) => `${dar(F.cero, n)}${NB}€`;
export const eurConSigno = (n: Numero) => `${firmar(dar(F.dos, n))}${NB}€`;
export const numero2 = (n: Numero) => dar(F.dos, n);
export const decimal1 = (n: Numero) => dar(F.uno, n);
export const entero = (n: Numero) => dar(F.cero, n);
export const conSigno = firmar;
export const porcentaje = (fraccion: Numero, decimales: 1 | 2 = 2) =>
  `${dar(decimales === 1 ? F.uno : F.dos, Number(fraccion ?? 0) * 100)}${NB}%`;
export const porcentajeConSigno = (fraccion: Numero, decimales: 1 | 2 = 2) => firmar(porcentaje(fraccion, decimales));
export const acciones = (n: Numero) => dar(F.cantidad, n);
/** Importe en divisa local, con su código siempre a la vista. */
export const local = (n: Numero, divisa: string) => `${dar(F.precio, n)}${NB}${divisa === "EUR" ? "€" : divisa}`;
export const localDos = (n: Numero, divisa: string) => `${dar(F.dos, n)}${NB}${divisa === "EUR" ? "€" : divisa}`;
export const tipoCambio = (eurPorUnidad: Numero, divisa: string) => `1${NB}${divisa} = ${dar(F.tipo, eurPorUnidad)}${NB}€`;

const df = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-ES", o);
const FECHA = {
  corta: df({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
  dia: df({ day: "numeric", month: "short", timeZone: "UTC" }),
  larga: df({ weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
  media: df({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
  hora: df({ hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }),
  diaMadrid: df({ weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Madrid" }),
  momento: df({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }),
};
const aFecha = (f: string) => new Date(`${f.slice(0, 10)}T00:00:00Z`);
export const fechaCorta = (f: string) => FECHA.corta.format(aFecha(f));
export const fechaDia = (f: string) => FECHA.dia.format(aFecha(f));
export const fechaLarga = (f: string) => FECHA.larga.format(aFecha(f));
export const fechaMedia = (f: string) => FECHA.media.format(aFecha(f)).replace(",", "");
export const horaMadrid = (iso: string) => FECHA.hora.format(new Date(iso));
export const diaMadrid = (iso: string) => FECHA.diaMadrid.format(new Date(iso)).replace(",", "");
export const momentoMadrid = (iso: string) => FECHA.momento.format(new Date(iso));
/** «1 orden», «2 órdenes». */
export const contar = (n: number, uno: string, varios: string) => `${entero(n)} ${n === 1 ? uno : varios}`;

/** Pie de los gráficos. En la demo no se atribuye a nadie lo que es inventado. */
export const fuente = (real: string, demo: boolean) => `Fuente: ${demo ? "datos inventados para la demo" : real}.`;

export const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const enlaceYahoo = (ticker: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}/`;
export const BUSCADOR_YAHOO = "https://finance.yahoo.com/lookup/";
