import Link from "next/link";
import { BarrasEfectos } from "@/graficos/barras-efectos";
import { PanelRegiones } from "@/graficos/regiones";
import { eur, fechaDia, fechaLarga, porcentajeConSigno } from "@/lib/formato";
import { titularGrupo } from "@/lib/titulares";
import type { Grupo } from "@/lib/tipos-vista";

export function VistaGrupo({ grupo, demo }: { grupo: Grupo; demo: boolean }) {
  const ps = grupo.participantes;
  const nuevos = ps.filter((p) => p.mes_desde === p.fecha_base && p.fecha_base !== p.fecha);
  const provisional = ps.some((p) => p.provisional);
  return (
    <div className="space-y-10">
      <header className="max-w-3xl">
        <h1 className="titular">{titularGrupo(ps, !!grupo.fecha_datos)}</h1>
        <p className="mt-3 text-gris">
          {grupo.fecha_datos
            ? `Rentabilidad total en euros desde el alta de cada participante. Datos al cierre del ${fechaLarga(grupo.fecha_datos)}${provisional ? ", provisionales" : ""}.`
            : `Cada cartera empieza con ${eur(grupo.capital_inicial)}. Los datos se actualizan una vez al día, de madrugada.`}
        </p>
      </header>

      {ps.length > 0 && (
        <section aria-label="Clasificación">
          <table className="tabla">
            <thead>
              <tr>
                <th>Participante</th><th className="hidden sm:table-cell">Valor</th><th>Total</th><th className="hidden sm:table-cell">Índice</th>
                <th>{grupo.fecha_mercado ? fechaDia(grupo.fecha_mercado) : "Último día"}</th><th>Un mes</th>
              </tr>
            </thead>
            <tbody>
              {ps.map((p, i) => (
                <tr key={p.cartera_id}>
                  <td className="w-full max-w-0">
                    <div className="flex gap-2">
                      <span className="w-5 shrink-0 font-titular">{i + 1}</span>
                      <span className="min-w-0">
                        <Link href={`/cartera/${p.cartera_id}`} className={`block truncate ${p.soy_yo ? "font-bold" : "font-semibold"}`}>{p.nombre}{p.soy_yo ? " (tú)" : ""}</Link>
                        <span className="nota block truncate sm:hidden">{eur(p.total)}</span>
                        {p.provisional && <span className="nota">provisional</span>}
                      </span>
                    </div>
                  </td>
                  <td className="hidden sm:table-cell">{eur(p.total)}</td>
                  <td className="font-bold">{porcentajeConSigno(p.rentabilidad)}</td>
                  <td className="hidden text-gris sm:table-cell">{p.indice_rentabilidad == null ? "—" : porcentajeConSigno(p.indice_rentabilidad)}</td>
                  <td>{p.rent_dia == null ? "—" : porcentajeConSigno(p.rent_dia)}</td>
                  <td>{p.fecha_base === p.fecha ? "—" : porcentajeConSigno(p.rent_mes)}{nuevos.includes(p) && <sup>*</sup>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="nota mt-2 border-t border-filete pt-2">
            Cierres diarios, no precios en vivo.
            {grupo.indice && ` El índice es ${grupo.indice.nombre} (${grupo.indice.ticker}) desde el alta de cada uno.`}
            {nuevos.length > 0 && " * Lleva menos de un mes: se cuenta desde su alta."}
          </p>
        </section>
      )}

      {ps.length > 0 && (
        <div className="grid gap-10 border-t border-tinta pt-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <BarrasEfectos grupo={grupo} demo={demo} />
          <div className="lg:border-l lg:border-filete lg:pl-8"><PanelRegiones grupo={grupo} demo={demo} /></div>
        </div>
      )}
    </div>
  );
}
