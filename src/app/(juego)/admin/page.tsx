import type { Metadata } from "next";
import { requerirAdmin } from "@/lib/contexto";
import type { AdminVista } from "@/lib/tipos-vista";
import { VistaAdmin } from "@/vistas/admin";

export const metadata: Metadata = { title: "Panel" };
/** El botón de relanzar ejecuta el proceso completo desde esta página. */
export const maxDuration = 300;

export default async function PaginaAdmin() {
  const { db, demo } = await requerirAdmin();
  return <VistaAdmin datos={await db.rpc<AdminVista>("leer_admin")} demo={demo} />;
}
