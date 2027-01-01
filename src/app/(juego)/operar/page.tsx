import type { Metadata } from "next";
import { requerirContexto } from "@/lib/contexto";
import { VistaOperar } from "@/vistas/operar";

export const metadata: Metadata = { title: "Operar" };
/** Validar un ticker puede incluir reintentos a Yahoo. */
export const maxDuration = 60;

export default async function PaginaOperar({ searchParams }: { searchParams: Promise<{ ticker?: string; lado?: string }> }) {
  const { ticker, lado } = await searchParams;
  const { sesion, demo } = await requerirContexto();
  return (
    <VistaOperar tickerInicial={typeof ticker === "string" ? ticker.slice(0, 20) : undefined} ladoInicial={lado === "venta" ? "venta" : "compra"}
      caducidad={sesion.sesiones_caducidad} demo={demo}
      ejemplos={demo ? ["FARO.MC", "NUBE", "NIEBLA.L", "SAKURA.T", "JADE.TW", "MUNDO.DE"] : undefined} />
  );
}
