import { requerirContexto } from "@/lib/contexto";
import type { Grupo } from "@/lib/tipos-vista";
import { VistaGrupo } from "@/vistas/grupo";

export default async function PaginaGrupo() {
  const { db, demo } = await requerirContexto();
  return <VistaGrupo grupo={await db.rpc<Grupo>("leer_grupo")} demo={demo} />;
}
