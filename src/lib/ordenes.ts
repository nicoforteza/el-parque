import { ErrorDatos, type BaseDatos } from "./datos/base";
import { CalendarioAgotado, sesionParaOrden, type Sesion } from "./mercado/calendario";

export interface PeticionOrden {
  usuario: string;
  activoId: number;
  lado: "compra" | "venta";
  modo: "importe" | "cantidad" | "todo";
  /** Lo que escribió el usuario: euros o acciones, según el modo. */
  valor?: string;
  /** Solo en las órdenes limitadas: precio en la divisa principal del activo, como lo escribió el usuario. */
  precioLimite?: string;
  /** Generada por el formulario: reenviar la misma petición no crea otra orden. */
  clave: string;
}

export type ResultadoOrden = { ok: true; id: number; sesion: Sesion } | { ok: false; error: string };

/**
 * Lee un número escrito a la española: «1.234,56», «1234,56» o «1234.56».
 * «1.000» son mil, no uno. Devuelve el número en formato canónico o null.
 */
export function leerNumero(texto: string, decimales: number): string | null {
  let t = texto.replace(/[\s€]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(t)) t = t.replaceAll(".", "");
  t = t.replace(",", ".").replace(/\.$/, "");
  if (!/^\d{1,12}(\.\d+)?$/.test(t)) return null;
  const [entero, decimal = ""] = t.split(".");
  const recorte = decimal.replace(/0+$/, "");
  if (recorte.length > decimales) return null;
  const limpio = `${entero.replace(/^0+(?=\d)/, "")}${recorte ? `.${recorte}` : ""}`;
  return limpio === "0" ? null : limpio;
}

const MENSAJES: Record<string, string> = {
  limite_pasado: "El límite de esa sesión acaba de pasar. Vuelve a enviarla y entrará en la siguiente.",
  demasiadas_ordenes: "Tienes 50 órdenes pendientes, el máximo. Cancela alguna antes de enviar otra.",
  activo_desconocido: "Comprueba otra vez el ticker antes de enviar la orden.",
  sin_cartera: "Tu cuenta no tiene cartera. Avisa al administrador.",
};

export async function enviarOrden(db: BaseDatos, p: PeticionOrden, ahora: Date): Promise<ResultadoOrden> {
  if (!["compra", "venta"].includes(p.lado) || !["importe", "cantidad", "todo"].includes(p.modo)
    || (p.modo === "importe" && p.lado !== "compra") || (p.modo === "todo" && p.lado !== "venta")
    || !Number.isSafeInteger(p.activoId) || !/^[0-9a-f-]{36}$/i.test(p.clave)) {
    return { ok: false, error: "La orden no es válida." };
  }
  let importe: string | null = null;
  let cantidad: string | null = null;
  if (p.modo === "importe") {
    importe = leerNumero(p.valor ?? "", 2);
    if (!importe || Number(importe) < 1) return { ok: false, error: "Escribe un importe en euros de al menos 1 €, con dos decimales como mucho." };
  } else if (p.modo === "cantidad") {
    cantidad = leerNumero(p.valor ?? "", 6);
    if (!cantidad) return { ok: false, error: "Escribe un número de acciones mayor que cero, con seis decimales como mucho." };
  }
  let precioLimite: string | null = null;
  if (p.precioLimite !== undefined) {
    precioLimite = leerNumero(String(p.precioLimite), 6);
    if (!precioLimite) return { ok: false, error: "Escribe un precio límite mayor que cero, con seis decimales como mucho." };
  }
  const activo = await db.rpc<{ bolsa: string } | null>("activo_para_orden", { p_activo: p.activoId });
  if (!activo) return { ok: false, error: MENSAJES.activo_desconocido };
  try {
    const sesion = sesionParaOrden(activo.bolsa, ahora, precioLimite !== null);
    const id = await db.rpc<number>("crear_orden", {
      p_usuario: p.usuario, p_activo: p.activoId, p_lado: p.lado, p_modo: p.modo, p_importe: importe, p_cantidad: cantidad,
      p_fecha_sesion: sesion.fecha, p_cierre: sesion.cierre.toISOString(), p_limite: sesion.limite.toISOString(), p_clave: p.clave,
      p_precio_limite: precioLimite, p_apertura: precioLimite === null ? null : sesion.apertura.toISOString(),
    });
    return { ok: true, id, sesion };
  } catch (e) {
    if (e instanceof CalendarioAgotado) return { ok: false, error: "El calendario de esta bolsa ha caducado. Avisa al administrador." };
    if (e instanceof ErrorDatos && MENSAJES[e.message]) return { ok: false, error: MENSAJES[e.message] };
    throw e;
  }
}
