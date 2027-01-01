import Link from "next/link";
import { conSigno, decimal1, entero, eurConSigno, fechaCorta, fuente } from "@/lib/formato";
import { titularEfectos } from "@/lib/titulares";
import type { Grupo } from "@/lib/tipos-vista";
import { Marco } from "./marco";
import { marcas } from "./escala";

const SERIES = [
  { clave: "efecto_precio", nombre: "Efecto precio", color: "var(--color-verde)" },
  { clave: "efecto_divisa", nombre: "Efecto divisa", color: "var(--color-burdeos)" },
] as const;

/** Barras agrupadas por participante. Son HTML con alturas en %, así que se adaptan al ancho sin JavaScript. */
export function BarrasEfectos({ grupo, demo }: { grupo: Grupo; demo: boolean }) {
  const ps = grupo.participantes;
  const valores = ps.flatMap((p) => SERIES.map((s) => Number(p[s.clave])));
  const tope = Math.max(...valores.map(Math.abs), 0);
  const enMiles = tope >= 1000;
  const unidad = enMiles ? 1000 : 1;
  const m = marcas(Math.min(0, ...valores) / unidad, Math.max(0, ...valores) / unidad, 5);
  const [abajo, arriba] = [m[0], m.at(-1)!];
  const y = (v: number) => ((v - abajo) / (arriba - abajo)) * 100;
  const etiqueta = (v: number) => conSigno(enMiles ? decimal1(v) : entero(v));
  const marca = (v: number) => (Number.isInteger(v) ? entero(v) : decimal1(v));
  const sinDatos = ps.every((p) => p.operaciones === 0);

  return (
    <Marco
      titular={titularEfectos(ps)}
      subtitulo={`Ganancia o pérdida de cada participante, en ${enMiles ? "miles de euros" : "euros"}, desde su alta. Suma lo realizado y lo que sigue en cartera; no incluye dividendos ni comisiones.`}
      leyenda={sinDatos ? undefined : SERIES.map(({ nombre, color }) => ({ nombre, color }))}
      fuente={`${fuente("registro de operaciones de El Parqué, precios de Yahoo Finance y tipos del BCE", demo)}${grupo.fecha_datos ? ` Datos del ${fechaCorta(grupo.fecha_datos)}.` : ""}`}
      datos={sinDatos ? undefined : (
        <table className="tabla text-tinta">
          <thead><tr><th>Participante</th><th>Efecto precio</th><th>Efecto divisa</th><th>Dividendos</th><th>Comisiones</th></tr></thead>
          <tbody>{ps.map((p) => (
            <tr key={p.cartera_id}><td>{p.nombre}</td><td>{eurConSigno(p.efecto_precio)}</td><td>{eurConSigno(p.efecto_divisa)}</td>
              <td>{eurConSigno(p.dividendos)}</td><td>{eurConSigno(-Number(p.costes))}</td></tr>
          ))}</tbody>
        </table>
      )}
    >
      {sinDatos ? <p className="py-10 text-center text-gris">El gráfico aparecerá con las primeras compras.</p> : (
        <div className="overflow-x-auto">
          <div className="grid grid-cols-[auto_minmax(0,1fr)]" style={{ minWidth: 30 + ps.length * 50 }}>
            <div className="relative my-4 h-64 w-7 text-right text-xs text-gris" aria-hidden>
              {m.map((v) => <span key={v} className="absolute right-1.5 translate-y-1/2" style={{ bottom: `${y(v)}%` }}>{marca(v)}</span>)}
            </div>
            <div className="relative my-4 h-64">
              {m.map((v) => (
                <div key={v} aria-hidden className={`absolute inset-x-0 h-px ${v === 0 ? "z-10 bg-tinta" : "bg-filete"}`} style={{ bottom: `${y(v)}%` }} />
              ))}
              <div className="absolute inset-0 flex">
                {ps.map((p) => (
                  <div key={p.cartera_id} className="flex min-w-0 flex-1 justify-center gap-0.5">
                    {SERIES.map((s) => {
                      const v = Number(p[s.clave]) / unidad, positivo = v >= 0;
                      return (
                        <div key={s.clave} className="relative w-[21px] sm:w-[26px]" title={`${p.nombre}, ${s.nombre.toLowerCase()}: ${eurConSigno(p[s.clave])}`}>
                          <div className="absolute inset-x-0" style={{
                            backgroundColor: s.color, bottom: `${Math.min(y(0), y(v))}%`, height: `${Math.abs(y(v) - y(0))}%`,
                          }} />
                          <span className="absolute left-1/2 -translate-x-1/2 px-px text-[0.69rem] leading-none font-semibold whitespace-nowrap sm:text-xs"
                            style={positivo ? { bottom: `calc(${y(v)}% + 4px)` } : { top: `calc(${100 - y(v)}% + 4px)` }}>
                            {etiqueta(v)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
            <span />
            <div className="flex text-sm">
              {ps.map((p) => (
                <Link key={p.cartera_id} href={`/cartera/${p.cartera_id}`} className={`min-w-0 flex-1 truncate px-0.5 py-1 text-center ${p.soy_yo ? "font-bold" : ""}`}>
                  {p.nombre}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </Marco>
  );
}
