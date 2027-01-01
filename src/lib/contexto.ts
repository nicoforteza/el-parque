import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import type { BaseDatos } from "./datos/base";
import { clienteAdmin, clienteUsuario, comoBaseDatos } from "./datos/supabase";
import type { Demo } from "./demo-datos";
import { BceDivisas, DivisasCombinadas } from "./mercado/bce";
import type { FxProvider, PriceProvider } from "./mercado/tipos";
import { clienteYahoo, YahooDivisas, YahooPrecios } from "./mercado/yahoo";
import type { Sesion } from "./tipos-vista";

/**
 * En las previews de Vercel se fuerza el modo demo: así una rama de otra persona nunca toca la base de producción,
 * aunque alguien configure mal las variables.
 */
export const MODO_DEMO = process.env.MODO_DEMO === "1" || process.env.VERCEL_ENV === "preview";

const memoria = globalThis as unknown as { __demo?: Promise<Demo> };
export function obtenerDemo(): Promise<Demo> {
  return (memoria.__demo ??= (async () => {
    const [{ crearBaseLocal }, { crearDemo }] = await Promise.all([import("./datos/pglite-node"), import("./demo-datos")]);
    return crearDemo(await crearBaseLocal(), new Date());
  })());
}

/** Lo que necesita el servidor para trabajar con datos de mercado. */
export async function dependencias(): Promise<{ db: BaseDatos; precios: PriceProvider; fx: FxProvider; ahora: () => Date }> {
  if (MODO_DEMO) {
    const d = await obtenerDemo();
    return { db: d.base.cliente("servidor"), precios: d.precios, fx: d.fx, ahora: d.ahora };
  }
  const chart = clienteYahoo();
  return {
    db: comoBaseDatos(clienteAdmin()),
    precios: new YahooPrecios(chart),
    fx: new DivisasCombinadas(new BceDivisas(), new YahooDivisas(chart)),
    ahora: () => new Date(),
  };
}

export interface Contexto { usuario: string; db: BaseDatos; sesion: Sesion; demo: boolean }

/** Identifica a quien pide la página. El ID sale siempre del token verificado, nunca del cliente. */
export const obtenerContexto = cache(async (): Promise<Contexto | null> => {
  await connection();
  let usuario: string, db: BaseDatos;
  if (MODO_DEMO) {
    const d = await obtenerDemo();
    usuario = d.usuario;
    db = d.base.cliente({ usuario });
  } else {
    const cliente = await clienteUsuario();
    const { data } = await cliente.auth.getClaims();
    if (!data?.claims?.sub) return null;
    usuario = data.claims.sub;
    db = comoBaseDatos(cliente);
  }
  const sesion = await db.rpc<Sesion | null>("leer_sesion");
  return sesion && { usuario, db, sesion, demo: MODO_DEMO };
});

export async function requerirContexto(): Promise<Contexto> {
  return (await obtenerContexto()) ?? redirect("/entrar");
}

export async function requerirAdmin(): Promise<Contexto> {
  const c = await requerirContexto();
  if (!c.sesion.es_admin) redirect("/");
  return c;
}
