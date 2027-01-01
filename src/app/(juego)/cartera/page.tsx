import type { Metadata } from "next";
import { requerirContexto } from "@/lib/contexto";
import type { CarteraVista } from "@/lib/tipos-vista";
import { VistaCartera } from "@/vistas/cartera";

export const metadata: Metadata = { title: "Mi cartera" };

export default async function PaginaMiCartera() {
  const { db, demo } = await requerirContexto();
  return <VistaCartera cartera={await db.rpc<CarteraVista>("leer_cartera")} demo={demo} />;
}
