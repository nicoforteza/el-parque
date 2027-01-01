import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requerirContexto } from "@/lib/contexto";
import type { CarteraVista } from "@/lib/tipos-vista";
import { VistaCartera } from "@/vistas/cartera";

export const metadata: Metadata = { title: "Cartera" };

export default async function PaginaCartera({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const { db, demo } = await requerirContexto();
  const cartera = await db.rpc<CarteraVista | null>("leer_cartera", { p_cartera: id });
  if (!cartera) notFound();
  return <VistaCartera cartera={cartera} demo={demo} />;
}
