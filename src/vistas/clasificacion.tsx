"use client";

import Link from "next/link";
import { useState } from "react";
import { Lineas } from "@/graficos/lineas";
import { conSigno, decimal1, eur, fechaCorta, fechaLarga, fuente, numero2, porcentaje, porcentajeConSigno } from "@/lib/formato";
import { calcular, inicioPeriodo, MINIMO_SHARPE, PERIODOS, type Periodo } from "@/lib/rendimiento";
import { titularGrupo } from "@/lib/titulares";
import type { Grupo } from "@/lib/tipos-vista";

/** Titular, gráfico y tabla comparten periodo: al cambiarlo, cambian los tres. */
export function Clasificacion({ grupo, demo }: { grupo: Grupo; demo: boolean }) {
  const [periodo, setPeriodo] = useState<Periodo>("MAX");
  const [elegido, setElegido] = useState<string | null>(null);
  const fin = grupo.fecha_datos;

  if (!fin) {
    return (
      <header className="max-w-3xl">
        <h1 className="titular">{titularGrupo(grupo.participantes.map((p) => ({ nombre: p.nombre, rentabilidad: 0 })), false)}</h1>
        <p className="mt-3 text-gris">Cada cartera empieza con {eur(grupo.capital_inicial)}. Los datos se actualizan una vez al día, de madrugada.</p>
        <ul className="mt-6">{grupo.participantes.map((p) => (
          <li key={p.cartera_id} className="border-t border-filete py-3"><Link href={`/cartera/${p.cartera_id}`} className="font-semibold">{p.nombre}{p.soy_yo ? " (tú)" : ""}</Link></li>
        ))}</ul>
      </header>
    );
  }

  const tasa = Number(grupo.tasa_sin_riesgo);
  const filas = grupo.participantes
    .map((p) => ({ p, r: calcular(p.serie.map(([f, v]) => [f, Number(v)]), periodo, fin, tasa) }))
    .sort((a, b) => b.r.rentabilidad - a.r.rentabilidad || a.p.nombre.localeCompare(b.p.nombre, "es"));
  // Tu línea siempre en verde azulado; en burdeos, la que elijas o, si no, la primera que no seas tú.
  const otro = filas.find((f) => f.p.cartera_id === elegido && !f.p.soy_yo) ?? filas.find((f) => !f.p.soy_yo);
  const color = (id: string, yo: boolean) => (yo ? "var(--color-verde)" : id === otro?.p.cartera_id ? "var(--color-burdeos)" : undefined);
  const inicio = inicioPeriodo(periodo, fin);
  const provisional = filas.some((f) => f.p.provisional);
  const hayParciales = filas.some((f) => f.r.parcial);
  const dibujables = filas.filter((f) => f.r.puntos.length > 1);
  const pct = (v: number) => `${conSigno(Number.isInteger(v) ? String(v).replace("-", "−") : decimal1(v))}\u00a0%`;

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="titular">{titularGrupo(filas.map((f) => ({ nombre: f.p.nombre, rentabilidad: f.r.rentabilidad })), true, periodo)}</h1>
        <p className="mt-3 text-gris">
          Rentabilidad acumulada en euros, en %, {inicio ? `desde el ${fechaCorta(inicio)}` : "desde el alta de cada participante"}. Datos al cierre del {fechaLarga(fin)}{provisional ? ", provisionales" : ""}.
        </p>
      </header>

      <fieldset className="max-w-md">
        <legend className="sr-only">Periodo</legend>
        <div className="flex">
          {PERIODOS.map(({ clave, rotulo, frase }) => (
            <label key={clave} className="opcion">
              <input type="radio" name="periodo" value={clave} aria-label={frase} checked={periodo === clave} onChange={() => setPeriodo(clave)} />
              <span aria-hidden>{rotulo}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <figure className="min-w-0">
        {filas.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-x-1 gap-y-1" role="group" aria-label="Destacar a un participante en el gráfico">
            {filas.map(({ p }) => {
              const c = color(p.cartera_id, p.soy_yo);
              return (
                <button key={p.cartera_id} type="button" disabled={p.soy_yo} aria-pressed={!!c} onClick={() => setElegido(p.cartera_id)}
                  className={`flex min-h-9 items-center gap-1.5 px-1.5 text-sm ${p.soy_yo ? "" : "cursor-pointer hover:bg-papel-2"} ${c ? "font-bold" : "text-gris"}`}>
                  <span aria-hidden className="h-[3px] w-3.5" style={{ backgroundColor: c ?? "var(--color-linea-fondo)" }} />{p.nombre}{p.soy_yo ? " (tú)" : ""}
                </button>
              );
            })}
          </div>
        )}
        {dibujables.length === 0 ? <p className="py-10 text-center text-gris">Hace falta al menos otra valoración para dibujar este periodo.</p> : (
          <Lineas alto={300} marca={pct} etiquetarTodas={filas.length <= 14}
            descripcion={`Rentabilidad por participante: ${filas.map((f) => `${f.p.nombre} ${porcentajeConSigno(f.r.rentabilidad, 1)}`).join(", ")}.`}
            series={dibujables.map(({ p, r }) => ({
              id: p.cartera_id, nombre: p.nombre, color: color(p.cartera_id, p.soy_yo), etiqueta: porcentajeConSigno(r.rentabilidad, 1),
              puntos: r.puntos.map(([f, v]) => [f, (v / r.puntos[0][1] - 1) * 100]),
            }))}
            lectura={(valor) => filas.filter((f) => color(f.p.cartera_id, f.p.soy_yo)).map(({ p }) => {
              const v = valor(p.cartera_id);
              return v == null ? null : <span key={p.cartera_id}> · {p.nombre} {porcentajeConSigno(v / 100)}</span>;
            })} />
        )}
        <figcaption className="nota mt-3 border-t border-filete pt-2">{fuente("valoraciones diarias de El Parqué", demo)} Cierres diarios, no precios en vivo.</figcaption>
      </figure>

      <section aria-label="Clasificación">
        <table className="tabla">
          <thead>
            <tr>
              <th>Participante</th><th className="hidden sm:table-cell">Valor</th><th>Rentab.</th><th>Máx.<br className="sm:hidden" /> drawdown</th><th className="max-sm:pr-0">Sharpe</th>
              <th className="hidden sm:table-cell">Último día</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ p, r }, i) => (
              <tr key={p.cartera_id}>
                <td className="w-full max-w-0">
                  <div className="flex gap-2">
                    <span className="w-4 shrink-0 font-titular">{i + 1}</span>
                    <span className="min-w-0">
                      <Link href={`/cartera/${p.cartera_id}`} className={`block truncate ${p.soy_yo ? "font-bold" : "font-semibold"}`}>{p.nombre}{p.soy_yo ? " (tú)" : ""}</Link>
                      <span className="nota block truncate sm:hidden">{eur(p.total)}</span>
                      {p.rent_dia != null && <span className="nota block truncate sm:hidden">día {porcentajeConSigno(p.rent_dia)}</span>}
                      {p.provisional && <span className="nota">provisional</span>}
                    </span>
                  </div>
                </td>
                <td className="hidden sm:table-cell">{eur(p.total)}</td>
                <td className="font-bold">{porcentajeConSigno(r.rentabilidad)}{r.parcial && <sup>*</sup>}</td>
                <td>{porcentaje(r.drawdown)}</td>
                <td className="max-sm:pr-0">{r.sharpe == null ? "—" : numero2(r.sharpe)}</td>
                <td className="hidden sm:table-cell">{p.rent_dia == null ? "—" : porcentajeConSigno(p.rent_dia)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="nota mt-2 space-y-1 border-t border-filete pt-2 [&>p]:max-w-3xl">
          {hayParciales && <p>* Se dio de alta después de empezar el periodo: se cuenta desde su alta.</p>}
          <p>Máximo drawdown: la mayor caída desde un máximo anterior. Sharpe: rentabilidad media diaria entre su volatilidad, anualizado{tasa ? ` y descontada una tasa sin riesgo del ${porcentaje(tasa)}` : ""}; necesita {MINIMO_SHARPE} días laborables de datos.</p>
          {grupo.fecha_mercado && <p>Último día con mercado: {fechaCorta(grupo.fecha_mercado)}.</p>}
        </div>
      </section>
    </div>
  );
}
