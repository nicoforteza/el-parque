import type { BaseDatos } from "../datos/base";
import {
  calendariosPorCaducar, sesion, sesionesEntre, siguienteSesion, sumarDias, type Fecha, type Sesion,
} from "../mercado/calendario";
import { enParalelo } from "../mercado/red";
import { ErrorMercado, type FxProvider, type Historial, type PriceProvider, type Referencia, type TipoCambio } from "../mercado/tipos";
import { filaTipo, tipoDefinitivo } from "./activos";
import { descargarTramos, type FilaTramo, type LimitadaPendiente } from "./intradia";

/** Tiempo que se deja pasar tras el cierre oficial para dar el precio por definitivo. */
const MARGEN_CIERRE_MS = 2 * 60 * 60 * 1000;
const PETICIONES_A_LA_VEZ = 3;
const SESIONES_SIN_DATOS = 5;

interface ActivoEstado {
  id: number; ticker: string; bolsa: string; divisa: string; zona_horaria: string; procesado_hasta: Fecha;
  ultimo_cierre: Referencia | null;
  limitadas: LimitadaPendiente[];
  eventos: { fecha: Fecha; tipo: "split" | "dividendo"; aplicado: boolean }[];
}
interface Estado {
  activos: ActivoEstado[];
  primera_base: Fecha | null; ultima_valorada: Fecha | null; primera_provisional: Fecha | null;
}
interface Incidencia { gravedad: "aviso" | "error"; codigo: string; ticker: string | null; mensaje: string }

export interface ResumenProceso {
  estado: "correcta" | "con_avisos" | "fallida" | "ocupado";
  dia: Fecha; activos: number; cierres: number; ejecutadas: number; dias_valorados: number;
  incidencias: number; segundos: number; error?: string;
}

export interface Dependencias {
  db: BaseDatos;
  precios: PriceProvider;
  fx: FxProvider;
  ahora?: () => Date;
  origen?: "programada" | "manual";
  usuario?: string | null;
  /** Presupuesto de tiempo. Al agotarse, para entre dos cierres y deja el resto para la próxima vez. */
  plazoMs?: number;
}

/**
 * El proceso diario. Descarga datos, recorre los cierres pendientes en orden cronológico y valora las carteras.
 * Es seguro repetirlo: cada activo recuerda hasta qué sesión está procesado, y la base de datos lo comprueba.
 */
export async function procesoNocturno(dep: Dependencias): Promise<ResumenProceso> {
  const { db, precios, fx, ahora = () => new Date(), origen = "programada", usuario = null, plazoMs = 230_000 } = dep;
  const inicioReal = Date.now();
  const instante = ahora();
  // Solo días ya terminados en todo el mundo: relanzarlo de día no adelanta nada.
  const dia = sumarDias(instante.toISOString().slice(0, 10), -1);
  const r: ResumenProceso = {
    estado: "correcta", dia, activos: 0, cierres: 0, ejecutadas: 0, dias_valorados: 0, incidencias: 0, segundos: 0,
  };

  const id = await db.rpc<number | null>("iniciar_ejecucion", { p_origen: origen, p_usuario: usuario });
  if (id == null) return { ...r, estado: "ocupado" };

  const anotar = async (i: Incidencia) => {
    r.incidencias++;
    r.estado = "con_avisos";
    await db.rpc("registrar_incidencia", {
      p_ejecucion: id, p_gravedad: i.gravedad, p_codigo: i.codigo, p_ticker: i.ticker, p_mensaje: i.mensaje,
    });
  };
  const terminar = async () => {
    r.segundos = Math.round((Date.now() - inicioReal) / 1000);
    await db.rpc("terminar_ejecucion", { p_id: id, p_estado: r.estado, p_resumen: r });
    return r;
  };

  try {
    const estado = await db.rpc<Estado>("estado_proceso");
    for (const c of calendariosPorCaducar(instante, [...new Set(estado.activos.map((a) => a.bolsa))])) {
      await anotar({ gravedad: "aviso", codigo: "calendario", ticker: null,
        mensaje: `El calendario de ${c.bolsa} termina el ${c.hasta}. Ejecuta scripts/calendarios/generar.py.` });
    }

    // 1 · Sesiones pendientes de cada activo y descarga de sus datos.
    const pendientes = new Map<number, Sesion[]>();
    for (const a of estado.activos) {
      const s = sesionesEntre(a.bolsa, a.procesado_hasta, dia)
        .filter((x) => x.cierre.getTime() + MARGEN_CIERRE_MS <= instante.getTime());
      if (s.length) pendientes.set(a.id, s);
    }
    const porDescargar = estado.activos.filter((a) => pendientes.has(a.id));
    r.activos = porDescargar.length;
    const historiales = new Map<number, Historial>();
    const sinRespuesta = new Set<number>();
    await enParalelo(porDescargar, PETICIONES_A_LA_VEZ, async (a) => {
      try {
        const desde = sumarDias(a.procesado_hasta < sumarDias(dia, -30) ? a.procesado_hasta : sumarDias(dia, -30), -10);
        const h = await precios.historial(a.ticker, desde, a.ultimo_cierre);
        if (h.ficha.divisa !== a.divisa) {
          throw new ErrorMercado("divisa_no_admitida", `Ahora cotiza en ${h.ficha.divisa} y antes en ${a.divisa}. Requiere revisión.`);
        }
        historiales.set(a.id, h);
      } catch (e) {
        if (!(e instanceof ErrorMercado && e.codigo === "no_encontrado")) sinRespuesta.add(a.id);
        await anotar({ gravedad: "error", codigo: e instanceof ErrorMercado ? e.codigo : "descarga", ticker: a.ticker, mensaje: texto(e) });
      }
    });

    const divisas = [...new Set(estado.activos.map((a) => a.divisa))].filter((d) => d !== "EUR");
    let tipos: TipoCambio[] = [];
    const masAntigua = [...pendientes.values()].reduce((m, s) => (s[0].fecha < m ? s[0].fecha : m), sumarDias(dia, -45));
    if (divisas.length && pendientes.size) {
      try {
        tipos = await fx.tipos(divisas, sumarDias(masAntigua, -12));
      } catch (e) {
        await anotar({ gravedad: "error", codigo: "tipos_cambio", ticker: null, mensaje: texto(e) });
      }
    }
    const tramos = await descargarTramos(precios, porDescargar, pendientes, historiales, PETICIONES_A_LA_VEZ,
      (ticker, mensaje) => anotar({ gravedad: "aviso", codigo: "falta_intradia", ticker, mensaje }));
    await guardarMercado(db, estado.activos, historiales, tipos, tramos, dia, anotar);

    // 2 · Cola de cierres: todo lo que cierra en el mismo instante va junto.
    interface Entrada { activo: ActivoEstado; sesion: Sesion; conVolumen: boolean }
    const cola = new Map<number, Entrada[]>();
    const primeraSinProcesar = new Map<number, Fecha>();
    for (const a of porDescargar) {
      const h = historiales.get(a.id);
      const barras = new Map(h?.barras.map((b) => [b.fecha, b]));
      const ultimaBarra = h?.barras.at(-1)?.fecha ?? "";
      for (const s of pendientes.get(a.id)!) {
        const barra = barras.get(s.fecha);
        // Sin barra pero con otra posterior: ese día no negoció. Sin ninguna posterior: el dato aún no ha llegado.
        const falta = !h || (!barra && ultimaBarra <= s.fecha);
        if (falta || !tipoDefinitivo(tipos, a.divisa, s.fecha)) {
          primeraSinProcesar.set(a.id, s.fecha);
          if (h) {
            await anotar({ gravedad: "error", codigo: falta ? "falta_cierre" : "falta_tipo", ticker: a.ticker,
              mensaje: falta ? `Falta el cierre del ${s.fecha}. Las órdenes esperan y la valoración es provisional.`
                : `Falta el tipo de cambio de ${a.divisa} del ${s.fecha}. Las órdenes esperan y la valoración es provisional.` });
          }
          break;
        }
        const clave = s.cierre.getTime();
        const conVolumen = !!barra && (barra.volumen ?? 0) > 0;
        cola.set(clave, [...(cola.get(clave) ?? []), { activo: a, sesion: s, conVolumen }]);
      }
    }
    let agotado: Fecha | null = null;
    for (const [momento, entradas] of [...cola].sort((x, y) => x[0] - y[0])) {
      if (Date.now() - inicioReal > plazoMs) {
        agotado = entradas.reduce((m, e) => (e.sesion.fecha < m ? e.sesion.fecha : m), entradas[0].sesion.fecha);
        await anotar({ gravedad: "aviso", codigo: "tiempo", ticker: null,
          mensaje: `Se agotó el tiempo antes del cierre del ${agotado}. La próxima ejecución continúa desde ahí.` });
        break;
      }
      const res = await db.rpc<{ ejecutadas: number }>("procesar_cierre", {
        p_momento: new Date(momento).toISOString(),
        p_activos: entradas.map(({ activo, sesion: s, conVolumen }) => {
          const sig = siguienteSesion(activo.bolsa, s.fecha);
          return { activo_id: activo.id, fecha: s.fecha, con_volumen: conVolumen, sig_fecha: sig.fecha,
            sig_cierre: sig.cierre.toISOString(), sig_limite: sig.limite.toISOString(),
            apertura: s.apertura.toISOString(), sig_apertura: sig.apertura.toISOString() };
        }),
      });
      r.cierres++;
      r.ejecutadas += res.ejecutadas;
      if (r.cierres % 20 === 0) await db.rpc("latido", { p_id: id });
    }

    // Valores que el proveedor ya no publica: a las cinco sesiones, sus órdenes caducan.
    for (const a of porDescargar) {
      const desde = primeraSinProcesar.get(a.id);
      if (!desde || sinRespuesta.has(a.id) || !fxDisponible(tipos, a.divisa)) continue;
      const perdidas = pendientes.get(a.id)!.filter((s) => s.fecha >= desde);
      if (perdidas.length < SESIONES_SIN_DATOS) continue;
      const n = await db.rpc<number>("caducar_sin_datos", { p_activo: a.id, p_hasta: perdidas.at(-1)!.fecha });
      if (n) await anotar({ gravedad: "aviso", codigo: "sin_cotizacion", ticker: a.ticker, mensaje: `Sin precios en ${perdidas.length} sesiones: caducan ${n} órdenes.` });
    }

    // Splits y dividendos publicados con retraso, sobre sesiones ya procesadas.
    let rehacerDesde: Fecha | null = null;
    for (const e of await db.rpc<{ id: number; ticker: string; bolsa: string; tipo: string; fecha: Fecha }[]>("eventos_atrasados")) {
      const s = sesion(e.bolsa, e.fecha);
      if (!s) continue;
      const res = await db.rpc<string>("aplicar_evento_tardio", { p_evento: e.id, p_momento: s.cierre.toISOString() });
      if (res === "requiere_revision") {
        await anotar({ gravedad: "error", codigo: "split_tardio", ticker: e.ticker,
          mensaje: `Split del ${e.fecha} conocido después de operar. No se aplica solo: revísalo a mano.` });
      } else if (res === "aplicado" && (!rehacerDesde || e.fecha < rehacerDesde)) rehacerDesde = e.fecha;
    }

    // 3 · Valoración de cada día, desde el primero sin valorar, provisional o afectado por un dato tardío.
    if (estado.primera_base) {
      const candidatas = [
        sumarDias(estado.ultima_valorada ?? estado.primera_base, 1), estado.primera_provisional, rehacerDesde,
      ].filter((x): x is Fecha => !!x);
      for (let d = candidatas.reduce((m, x) => (x < m ? x : m)); d <= dia; d = sumarDias(d, 1)) {
        const incompletos = agotado && d >= agotado
          ? estado.activos.map((a) => a.id)
          : [...primeraSinProcesar].filter(([, f]) => f <= d).map(([a]) => a);
        await db.rpc("valorar_dia", { p_fecha: d, p_incompletos: incompletos });
        r.dias_valorados++;
      }
    }

    for (const x of await db.rpc<{ cartera_id: string; detalle: string }[]>("verificar_integridad")) {
      await anotar({ gravedad: "error", codigo: "integridad", ticker: null, mensaje: `Cartera ${x.cartera_id}: ${x.detalle}` });
    }
    return await terminar();
  } catch (e) {
    r.estado = "fallida";
    r.error = texto(e).slice(0, 300);
    return await terminar();
  }
}

const texto = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fxDisponible = (tipos: TipoCambio[], divisa: string) => divisa === "EUR" || tipos.some((t) => t.divisa === divisa);

async function guardarMercado(
  db: BaseDatos, activos: ActivoEstado[], historiales: Map<number, Historial>, tipos: TipoCambio[], tramos: FilaTramo[], dia: Fecha,
  anotar: (i: Incidencia) => Promise<void>,
) {
  const cierres: object[] = [];
  const eventos: object[] = [];
  for (const a of activos) {
    const h = historiales.get(a.id);
    if (!h) continue;
    for (const b of h.barras) {
      if (b.fecha <= a.procesado_hasta || b.fecha > dia) continue;
      if (!sesion(a.bolsa, b.fecha)) {
        await anotar({ gravedad: "aviso", codigo: "sesion_inesperada", ticker: a.ticker, mensaje: `Hay precio del ${b.fecha}, que el calendario de ${a.bolsa} da por festivo. Se ignora.` });
        continue;
      }
      cierres.push({ activo_id: a.id, fecha: b.fecha, precio: b.cierre, volumen: b.volumen, fuente: "Yahoo",
        apertura: b.apertura, minimo: b.minimo, maximo: b.maximo });
    }
    const nuevos = [
      ...h.splits.map((s) => ({ tipo: "split" as const, fecha: s.fecha, numerador: s.numerador, denominador: s.denominador, importe_local: null })),
      ...h.dividendos.map((d) => ({ tipo: "dividendo" as const, fecha: d.fecha, numerador: null, denominador: null, importe_local: d.importe })),
    ];
    for (const e of nuevos) {
      // Si la fecha no es de sesión, cuenta en la siguiente.
      const fecha = (sesion(a.bolsa, e.fecha) ?? siguienteSesion(a.bolsa, e.fecha)).fecha;
      if (fecha > dia || a.eventos.some((x) => x.tipo === e.tipo && x.fecha === fecha)) continue;
      const cercano = a.eventos.find((x) => x.tipo === e.tipo && Math.abs(Date.parse(x.fecha) - Date.parse(fecha)) <= 3 * 864e5);
      if (cercano) {
        await anotar({ gravedad: "aviso", codigo: "evento_duplicado", ticker: a.ticker, mensaje: `${e.tipo} del ${fecha} muy cercano al del ${cercano.fecha}: parece el mismo con otra fecha y se ignora.` });
        continue;
      }
      if (e.tipo === "dividendo") {
        const previo = h.barras.filter((b) => b.fecha <= fecha).at(-1);
        // Más de un 25 % del precio suele ser un error de unidades (libras por peniques).
        if (previo && Number(e.importe_local) > 0.25 * Number(previo.cierre)) {
          await anotar({ gravedad: "error", codigo: "dividendo_dudoso", ticker: a.ticker, mensaje: `Dividendo de ${e.importe_local} ${a.divisa} el ${fecha}, con un cierre de ${previo.cierre}. No se abona: revísalo a mano.` });
          continue;
        }
      }
      eventos.push({ activo_id: a.id, ...e, fecha, fuente: "Yahoo" });
    }
  }
  await db.rpc("guardar_mercado", { p: { cierres, tramos, tipos: tipos.filter((t) => t.fecha <= dia).map(filaTipo), eventos } });
}
