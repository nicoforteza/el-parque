import { timingSafeEqual } from "node:crypto";
import { dependencias, MODO_DEMO } from "@/lib/contexto";
import { procesoNocturno } from "@/lib/proceso/nocturno";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Lo llama Vercel Cron cada madrugada con la cabecera Authorization: Bearer CRON_SECRET. */
export async function GET(request: Request) {
  const secreto = process.env.CRON_SECRET;
  const recibido = Buffer.from(request.headers.get("authorization") ?? "");
  const esperado = Buffer.from(`Bearer ${secreto}`);
  if (!secreto || secreto.length < 16 || recibido.length !== esperado.length || !timingSafeEqual(recibido, esperado)) {
    return new Response("No autorizado", { status: 401 });
  }
  if (MODO_DEMO) return Response.json({ estado: "demo" });
  const r = await procesoNocturno({ ...(await dependencias()), origen: "programada" });
  // 500 para que Vercel lo marque en rojo; el detalle está en el panel de administración.
  return Response.json(r, { status: r.estado === "fallida" ? 500 : 200 });
}
