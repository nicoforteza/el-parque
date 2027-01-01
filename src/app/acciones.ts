"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { dependencias, MODO_DEMO, obtenerContexto, obtenerDemo } from "@/lib/contexto";
import { ErrorDatos } from "@/lib/datos/base";
import { clienteAdmin, clienteUsuario, comoBaseDatos } from "@/lib/datos/supabase";
import { contar, eur, tipoCambio } from "@/lib/formato";
import { sesionParaOrden, sumarDias } from "@/lib/mercado/calendario";
import { ErrorMercado } from "@/lib/mercado/tipos";
import { TICKER_VALIDO } from "@/lib/mercado/yahoo";
import { enviarOrden, type PeticionOrden } from "@/lib/ordenes";
import { validarActivo } from "@/lib/proceso/activos";
import { procesoNocturno } from "@/lib/proceso/nocturno";
import type { CarteraVista } from "@/lib/tipos-vista";
import type { ActivoComprobado, Mensaje, RespuestaOrden, RespuestaTicker } from "./acciones-tipos";

const CADUCADA = "Tu sesión ha caducado. Vuelve a entrar.";
const texto = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

// ------------------------------------------------------------------ operar

export async function comprobarTicker(ticker: string): Promise<RespuestaTicker> {
  const c = await obtenerContexto();
  if (!c) return { ok: false, error: CADUCADA };
  const limpio = String(ticker).trim().toUpperCase();
  if (!TICKER_VALIDO.test(limpio)) {
    return { ok: false, error: "Eso no parece un ticker de Yahoo Finance. Ejemplos: AAPL, SAN.MC, 7203.T. Ni índices (^), ni divisas (=X), ni futuros (=F)." };
  }
  const { db, precios, fx, ahora } = await dependencias();
  if (!(await db.rpc<boolean>("consumir_limite", { p_clave: `ticker:${c.usuario}`, p_max: 40, p_segundos: 3600 }))) {
    return { ok: false, error: "Has comprobado muchos tickers en la última hora. Espera un poco y vuelve a probar." };
  }
  try {
    const v = await validarActivo(db, precios, fx, limpio, ahora());
    const s = sesionParaOrden(v.ficha.bolsa, ahora()), sl = sesionParaOrden(v.ficha.bolsa, ahora(), true);
    const cartera = await c.db.rpc<CarteraVista>("leer_cartera");
    const activo: ActivoComprobado = {
      activoId: v.id, ticker: v.ficha.ticker, nombre: v.ficha.nombre, tipo: v.ficha.tipo, bolsa: v.ficha.bolsaNombre,
      pais: v.ficha.pais, divisa: v.ficha.divisa, cotizaEn: v.ficha.divisaCotizacion, cierre: v.cierre.cierre, cierreFecha: v.cierre.fecha,
      eurPorUnidad: v.tipo.eurPorUnidad, tipoFecha: v.tipo.fecha, tipoFuente: v.tipo.fuente,
      cierreSesion: s.cierre.toISOString(), limite: s.limite.toISOString(), limiteEs: s.limiteEs,
      limitada: { abierta: sl.apertura <= ahora(), apertura: sl.apertura.toISOString() },
      comision: c.sesion.comision, costeCambio: v.ficha.divisa === "EUR" ? "0" : c.sesion.coste_cambio,
      efectivo: cartera.efectivo, tengo: cartera.posiciones.find((p) => p.activo_id === v.id)?.cantidad ?? "0",
    };
    return { ok: true, activo };
  } catch (e) {
    if (e instanceof ErrorMercado) {
      if (MODO_DEMO && e.codigo === "no_encontrado") {
        return { ok: false, error: `${limpio} no está en la demo, que solo tiene los valores inventados de la lista. Los reales se buscan al conectar la app a Supabase.` };
      }
      const pasajero = e.codigo === "limitado" || e.codigo === "proveedor_caido";
      return { ok: false, error: pasajero ? "Yahoo Finance no responde ahora mismo. Prueba de nuevo en unos minutos." : e.message };
    }
    throw e;
  }
}

export async function enviarOrdenAccion(p: Omit<PeticionOrden, "usuario">): Promise<RespuestaOrden> {
  const c = await obtenerContexto();
  if (!c) return { ok: false, error: CADUCADA };
  const { db, ahora } = await dependencias();
  const r = await enviarOrden(db, {
    usuario: c.usuario, activoId: p.activoId, lado: p.lado, modo: p.modo, valor: p.valor, precioLimite: p.precioLimite, clave: p.clave,
  }, ahora());
  if (!r.ok) return r;
  revalidatePath("/cartera");
  return { ok: true, cierre: r.sesion.cierre.toISOString() };
}

export async function cancelarOrden(_: Mensaje, f: FormData): Promise<Mensaje> {
  const c = await obtenerContexto();
  if (!c) return { error: CADUCADA };
  const r = await c.db.rpc<string>("cancelar_orden", { p_orden: Number(f.get("orden")) });
  revalidatePath("/cartera");
  if (r === "cancelada") return { aviso: "Orden cancelada." };
  if (r === "cancelacion_pedida") {
    return { aviso: "Cancelación pedida. Si tu precio se alcanzó antes de pedirla, la orden se ejecutará igualmente: se sabrá con la próxima actualización." };
  }
  return { error: r === "limite_pasado" ? "Ya no se puede cancelar: el límite de la sesión ha pasado." : "Esa orden ya estaba resuelta." };
}

// ------------------------------------------------------------------ cuenta

const huellaIp = async () => {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() ?? "sin-ip";
  return createHash("sha256").update(`${ip}|${process.env.CRON_SECRET ?? ""}`).digest("hex").slice(0, 24);
};

export async function entrar(_: Mensaje, f: FormData): Promise<Mensaje> {
  if (MODO_DEMO) redirect("/");
  const cliente = await clienteUsuario();
  const { error } = await cliente.auth.signInWithPassword({ email: texto(f, "email"), password: String(f.get("clave") ?? "") });
  if (error) {
    return { error: error.status === 429 ? "Demasiados intentos. Espera unos minutos." : "El email o la contraseña no son correctos." };
  }
  redirect("/");
}

export async function registrarse(_: Mensaje, f: FormData): Promise<Mensaje> {
  if (MODO_DEMO) redirect("/");
  const email = texto(f, "email").toLowerCase(), clave = String(f.get("clave") ?? ""), nombre = texto(f, "nombre"), codigo = texto(f, "codigo");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Escribe un email válido." };
  if (nombre.length < 2 || nombre.length > 24) return { error: "El nombre visible debe tener entre 2 y 24 caracteres." };
  if (clave.length < 10) return { error: "La contraseña debe tener al menos 10 caracteres." };

  const admin = clienteAdmin(), db = comoBaseDatos(admin);
  if (!(await db.rpc<boolean>("consumir_limite", { p_clave: `alta:${await huellaIp()}`, p_max: 10, p_segundos: 3600 }))) {
    return { error: "Demasiados intentos. Vuelve a probar dentro de una hora." };
  }
  if (!(await db.rpc<boolean>("comprobar_codigo", { p_codigo: codigo }))) {
    return { error: "El código de invitación no es válido, ha caducado o ya se ha usado." };
  }
  const { data, error } = await admin.auth.admin.createUser({ email, password: clave, email_confirm: true });
  if (error || !data.user) {
    if (error?.code === "email_exists") return { error: "Ya hay una cuenta con ese email. Entra o recupera la contraseña." };
    if (error?.code === "weak_password") return { error: "Esa contraseña es demasiado fácil de adivinar. Elige otra." };
    return { error: "No se ha podido crear la cuenta. Vuelve a intentarlo." };
  }
  try {
    await db.rpc("alta_usuario", { p_usuario: data.user.id, p_nombre: nombre, p_codigo: codigo });
  } catch (e) {
    // Sin cartera no hay cuenta: se deshace para que pueda volver a intentarlo.
    await admin.auth.admin.deleteUser(data.user.id);
    if (e instanceof ErrorDatos && e.codigo === "23505") return { error: "Ese nombre visible ya está cogido. Elige otro." };
    return { error: "El código de invitación ha dejado de ser válido." };
  }
  const cliente = await clienteUsuario();
  const { error: fallo } = await cliente.auth.signInWithPassword({ email, password: clave });
  redirect(fallo ? "/entrar" : "/");
}

export async function salir() {
  if (!MODO_DEMO) await (await clienteUsuario()).auth.signOut({ scope: "local" });
  redirect(MODO_DEMO ? "/" : "/entrar");
}

export async function pedirRecuperacion(_: Mensaje, f: FormData): Promise<Mensaje> {
  if (MODO_DEMO) redirect("/");
  const cliente = await clienteUsuario();
  const { error } = await cliente.auth.resetPasswordForEmail(texto(f, "email"));
  if (error?.status === 429) return { error: "Ya se han pedido varios correos. Espera una hora o pide un enlace al administrador." };
  // Se responde lo mismo exista o no la cuenta.
  return { aviso: "Si hay una cuenta con ese email, recibirás un enlace en unos minutos. Si no llega, el administrador puede darte uno." };
}

/** Se confirma con un botón, no al abrir el enlace: los antivirus de correo abren los enlaces y los gastarían. */
export async function confirmarEnlace(_: Mensaje, f: FormData): Promise<Mensaje> {
  if (MODO_DEMO) redirect("/");
  const cliente = await clienteUsuario();
  const { error } = await cliente.auth.verifyOtp({ type: "recovery", token_hash: texto(f, "token") });
  if (error) return { error: "El enlace ha caducado o ya se ha usado. Pide otro." };
  redirect("/nueva-contrasena");
}

export async function cambiarContrasena(_: Mensaje, f: FormData): Promise<Mensaje> {
  if (MODO_DEMO) redirect("/");
  const clave = String(f.get("clave") ?? "");
  if (clave.length < 10) return { error: "La contraseña debe tener al menos 10 caracteres." };
  const cliente = await clienteUsuario();
  const { data } = await cliente.auth.getClaims();
  if (!data?.claims) return { error: "El enlace ha caducado. Pide otro." };
  const { error } = await cliente.auth.updateUser({ password: clave });
  if (error) {
    return { error: error.code === "same_password" ? "Es la misma contraseña que ya tenías." : "No se ha podido cambiar. Pide otro enlace y vuelve a intentarlo." };
  }
  redirect("/");
}

// ------------------------------------------------------------------ administración

async function comoAdmin() {
  const c = await obtenerContexto();
  return c?.sesion.es_admin ? c : null;
}
const SOLO_ADMIN = { error: "Solo el administrador puede hacer esto." };

export async function crearCodigo(_: Mensaje, f: FormData): Promise<Mensaje> {
  const c = await comoAdmin();
  if (!c) return SOLO_ADMIN;
  const usos = Math.min(50, Math.max(1, Math.trunc(Number(f.get("usos"))) || 1));
  const dias = Math.min(365, Math.max(1, Math.trunc(Number(f.get("dias"))) || 14));
  const codigo = await c.db.rpc<string>("crear_invitacion", { p_usos: usos, p_dias: dias });
  revalidatePath("/admin");
  return { aviso: `Código creado: ${codigo}` };
}

export async function revocarCodigo(_: Mensaje, f: FormData): Promise<Mensaje> {
  const c = await comoAdmin();
  if (!c) return SOLO_ADMIN;
  await c.db.rpc("revocar_invitacion", { p_id: Number(f.get("id")) });
  revalidatePath("/admin");
  return { aviso: "Código revocado." };
}

export async function relanzarProceso(): Promise<Mensaje> {
  const c = await comoAdmin();
  if (!c) return SOLO_ADMIN;
  const r = await procesoNocturno({ ...(await dependencias()), origen: "manual", usuario: c.usuario });
  revalidatePath("/", "layout");
  if (r.estado === "ocupado") return { error: "Ya hay una ejecución en marcha. Espera a que termine." };
  if (r.estado === "fallida") return { error: `El proceso ha fallado: ${r.error}` };
  return { aviso: `Proceso terminado en ${r.segundos} s: ${contar(r.cierres, "cierre", "cierres")} y ${contar(r.ejecutadas, "orden ejecutada", "órdenes ejecutadas")}${r.incidencias ? `, con ${contar(r.incidencias, "incidencia", "incidencias")}` : ""}.` };
}

/** Comprueba los proveedores desde donde se ejecuta la web, que es donde pueden estar bloqueados. */
export async function probarProveedores(): Promise<Mensaje> {
  const c = await comoAdmin();
  if (!c) return SOLO_ADMIN;
  const { precios, fx, ahora } = await dependencias();
  const desde = sumarDias(ahora().toISOString().slice(0, 10), -15);
  const partes = await Promise.all([
    precios.historial(MODO_DEMO ? "FARO.MC" : "SAN.MC", desde).then(
      (h) => ({ ok: h.barras.length > 0, t: `Precios (${precios.nombre}): ${h.barras.length} cierres de ${h.ficha.ticker}, el último del ${h.barras.at(-1)?.fecha} a ${eur(h.barras.at(-1)?.cierre)}.` }),
      (e) => ({ ok: false, t: `Precios (${precios.nombre}): ${e.message}` })),
    fx.tipos(["USD"], desde).then(
      (t) => ({ ok: t.length > 0, t: `Divisas (${fx.nombre}): ${t.length} tipos, el último ${t.length ? tipoCambio(t.sort((a, b) => a.fecha.localeCompare(b.fecha)).at(-1)!.eurPorUnidad, "USD") : "ninguno"}.` }),
      (e) => ({ ok: false, t: `Divisas (${fx.nombre}): ${e.message}` })),
  ]);
  const t = partes.map((p) => p.t).join(" ");
  return partes.every((p) => p.ok) ? { aviso: t } : { error: t };
}

/** Enlace de un solo uso para quien ha olvidado la contraseña y no recibe el correo. */
export async function crearEnlaceRecuperacion(_: Mensaje, f: FormData): Promise<Mensaje> {
  const c = await comoAdmin();
  if (!c) return SOLO_ADMIN;
  const origen = `${(await headers()).get("x-forwarded-proto") ?? "http"}://${(await headers()).get("host")}`;
  let token = randomBytes(24).toString("hex");
  if (!MODO_DEMO) {
    const admin = clienteAdmin();
    const { data: u } = await admin.auth.admin.getUserById(texto(f, "id"));
    if (!u.user?.email) return { error: "No se encuentra esa cuenta." };
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: u.user.email });
    if (error) return { error: "Supabase no ha podido generar el enlace." };
    token = data.properties.hashed_token;
  }
  return { aviso: `${origen}/auth/confirmar?token_hash=${token}` };
}

export async function avanzarNoche(): Promise<Mensaje> {
  if (!MODO_DEMO) return { error: "Solo existe en la demo." };
  await (await obtenerDemo()).avanzar();
  revalidatePath("/", "layout");
  return { aviso: "Ha pasado una noche." };
}
