import { entero, fechaCorta, fuente, porcentaje } from "@/lib/formato";
import { titularRegiones } from "@/lib/titulares";
import type { Grupo } from "@/lib/tipos-vista";
import { Marco } from "./marco";

/** Orden y color fijos. El efectivo lleva además un rayado, para no depender del color. */
export const COLOR_REGION: { nombre: string; color: string; claro: boolean; rayado?: boolean }[] = [
  { nombre: "Europa", color: "var(--color-r-europa)", claro: true },
  { nombre: "Norteamérica", color: "var(--color-r-norteamerica)", claro: true },
  { nombre: "Asia-Pacífico", color: "var(--color-r-asia)", claro: false },
  { nombre: "Latinoamérica", color: "var(--color-r-latam)", claro: true },
  { nombre: "Oriente Medio y África", color: "var(--color-r-oriente)", claro: true },
  { nombre: "Efectivo", color: "var(--color-r-efectivo)", claro: false, rayado: true },
];

export function PanelRegiones({ grupo, demo }: { grupo: Grupo; demo: boolean }) {
  const filas = grupo.participantes.map((p) => {
    const total = Number(p.total) || 1;
    return { p, pesos: COLOR_REGION.map((r) => (r.nombre === "Efectivo" ? Number(p.efectivo) : Number(p.regiones[r.nombre] ?? 0)) / total) };
  });
  const usadas = COLOR_REGION.filter((_, i) => filas.some((f) => f.pesos[i] > 0));
  return (
    <Marco
      titular={titularRegiones(grupo.participantes)}
      subtitulo="Reparto de cada cartera por región de la bolsa donde cotiza cada valor, en % del total, efectivo incluido."
      leyenda={usadas}
      fuente={`${fuente("El Parqué", demo)}${grupo.fecha_datos ? ` Datos del ${fechaCorta(grupo.fecha_datos)}.` : ""}`}
      datos={
        <table className="tabla text-tinta">
          <thead><tr><th>Participante</th>{usadas.map((r) => <th key={r.nombre}>{r.nombre}</th>)}</tr></thead>
          <tbody>{filas.map(({ p, pesos }) => (
            <tr key={p.cartera_id}><td>{p.nombre}</td>{COLOR_REGION.map((r, i) => usadas.includes(r) && <td key={r.nombre}>{porcentaje(pesos[i], 1)}</td>)}</tr>
          ))}</tbody>
        </table>
      }
    >
      <ul className="space-y-2.5">
        {filas.map(({ p, pesos }) => (
          <li key={p.cartera_id}>
            <span className={`text-sm ${p.soy_yo ? "font-bold" : ""}`}>{p.nombre}</span>
            <div className="flex h-6 gap-0.5" role="img"
              aria-label={`${p.nombre}: ${COLOR_REGION.flatMap((r, i) => (pesos[i] > 0 ? [`${r.nombre} ${porcentaje(pesos[i], 1)}`] : [])).join(", ")}`}>
              {COLOR_REGION.map((r, i) => pesos[i] > 0 && (
                <div key={r.nombre} title={`${r.nombre}: ${porcentaje(pesos[i], 1)}`}
                  className={`flex min-w-px items-center justify-center text-xs font-semibold ${r.rayado ? "rayado" : ""} ${r.claro ? "text-blanco" : "text-tinta"}`}
                  style={{ flexGrow: pesos[i], flexBasis: 0, backgroundColor: r.color }}>
                  {pesos[i] >= 0.11 && <span className={r.rayado ? "bg-r-efectivo px-1 leading-4" : ""}>{entero(pesos[i] * 100)}{"\u00a0"}%</span>}
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Marco>
  );
}
