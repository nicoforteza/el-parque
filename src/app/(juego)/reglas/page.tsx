import type { Metadata } from "next";
import { requerirContexto } from "@/lib/contexto";
import { VistaReglas } from "@/vistas/reglas";

export const metadata: Metadata = { title: "Reglas" };

export default async function PaginaReglas() {
  return <VistaReglas s={(await requerirContexto()).sesion} />;
}
