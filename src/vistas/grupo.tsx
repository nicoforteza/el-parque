import { BarrasEfectos } from "@/graficos/barras-efectos";
import { PanelRegiones } from "@/graficos/regiones";
import type { Grupo } from "@/lib/tipos-vista";
import { Clasificacion } from "./clasificacion";

export function VistaGrupo({ grupo, demo }: { grupo: Grupo; demo: boolean }) {
  return (
    <div className="space-y-10">
      <Clasificacion grupo={grupo} demo={demo} />
      {grupo.participantes.length > 0 && (
        <div className="grid gap-10 border-t border-tinta pt-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <BarrasEfectos grupo={grupo} demo={demo} />
          <div className="lg:border-l lg:border-filete lg:pl-8"><PanelRegiones grupo={grupo} demo={demo} /></div>
        </div>
      )}
    </div>
  );
}
