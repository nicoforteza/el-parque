"use client";

import { useState, type PointerEvent } from "react";
import { eur, entero, fechaCorta, fechaDia, fuente, porcentajeConSigno } from "@/lib/formato";
import { titularEvolucion } from "@/lib/titulares";
import type { CarteraVista } from "@/lib/tipos-vista";
import { marcas } from "./escala";
import { Marco } from "./marco";

const ALTO = 240;

/** Cartera frente al índice. El SVG solo dibuja las líneas; los textos son HTML y no se deforman al cambiar el ancho. */
export function Evolucion({ cartera, demo }: { cartera: CarteraVista; demo: boolean }) {
  const [activo, setActivo] = useState<number | null>(null);
  const s = cartera.serie;
  const capital = Number(cartera.capital_inicial);
  const propio = s.map((p) => Number(p.total));
  const indice = s.map((p) => (p.indice == null ? null : Number(p.indice)));
  const hayIndice = indice.some((v) => v != null);
  const nombre = cartera.soy_yo ? "Tu cartera" : cartera.nombre;
  const ticker = cartera.indice?.ticker ?? "Índice";
  const provisional = s.at(-1)?.provisional;

  const marco = {
    titular: titularEvolucion(cartera),
    subtitulo: `Valor en euros desde el ${fechaCorta(cartera.fecha_base)}. El índice es lo que valdrían hoy los mismos ${entero(capital)}\u00a0€ invertidos en ${cartera.indice?.nombre ?? "un ETF mundial"}, sin comisiones.`,
    fuente: `${fuente(`valoraciones diarias de El Parqué y ${ticker} en Yahoo Finance`, demo)}${s.length ? ` Datos del ${fechaCorta(s.at(-1)!.fecha)}${provisional ? ", provisionales" : ""}.` : ""}`,
  };
  if (s.length < 2) {
    return <Marco {...marco}><p className="py-10 text-center text-gris">La línea empieza a dibujarse con la primera valoración nocturna.</p></Marco>;
  }

  const todos = [...propio, ...indice.filter((v): v is number => v != null)];
  const m = marcas(Math.min(...todos), Math.max(...todos), 4);
  const [min, max] = [m[0], m.at(-1)!];
  const x = (i: number) => (i / (s.length - 1)) * 100;
  const y = (v: number) => 100 - ((v - min) / (max - min)) * 100;
  const trazo = (vs: (number | null)[]) => vs.flatMap((v, i) => (v == null ? [] : [`${x(i).toFixed(3)},${y(v).toFixed(3)}`])).join(" ");
  const i = activo ?? s.length - 1;
  const yPropio = (y(propio.at(-1)!) / 100) * ALTO;
  const ultimoIndice = indice.at(-1);
  let yIndice = ultimoIndice == null ? null : (y(ultimoIndice) / 100) * ALTO;
  // Las etiquetas finales no se pisan: si coinciden, se separan lo justo.
  let yEtiqueta = yPropio;
  if (yIndice != null && Math.abs(yIndice - yPropio) < 34) {
    const centro = (yIndice + yPropio) / 2, signo = yPropio <= yIndice ? -1 : 1;
    yEtiqueta = centro + signo * 17;
    yIndice = centro - signo * 17;
  }
  const mover = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setActivo(Math.min(s.length - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (s.length - 1)))));
  };
  const fechas = [0, Math.round((s.length - 1) / 2), s.length - 1].filter((v, k, a) => a.indexOf(v) === k);

  return (
    <Marco {...marco}
      leyenda={[{ nombre: nombre, color: "var(--color-verde)", linea: true }, ...(hayIndice ? [{ nombre: `Índice (${ticker})`, color: "var(--color-burdeos)", linea: true }] : [])]}
      datos={
        <table className="tabla text-tinta">
          <thead><tr><th>Fecha</th><th>{nombre}</th><th>Índice</th></tr></thead>
          <tbody>{[...s].reverse().slice(0, 60).map((p) => (
            <tr key={p.fecha}><td>{fechaCorta(p.fecha)}{p.provisional ? " (prov.)" : ""}</td><td>{eur(p.total)}</td><td>{p.indice == null ? "—" : eur(p.indice)}</td></tr>
          ))}</tbody>
        </table>
      }
    >
      <p className="mb-3 text-sm" aria-live="off">
        <strong>{fechaCorta(s[i].fecha)}</strong>{s[i].provisional ? " (provisional)" : ""} · {nombre} {eur(s[i].total)}
        {s[i].indice != null && <> · Índice {eur(s[i].indice)}</>}
      </p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
        <div className="relative w-16 text-right text-xs text-gris" style={{ height: ALTO }} aria-hidden>
          {m.map((v) => <span key={v} className="absolute right-2 -translate-y-1/2" style={{ top: `${y(v)}%` }}>{entero(v)}</span>)}
        </div>
        <div className="relative touch-pan-y" style={{ height: ALTO }} onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setActivo(null)}
          role="img" aria-label={`${nombre} termina en ${eur(s.at(-1)!.total)}${ultimoIndice == null ? "" : ` y el índice en ${eur(ultimoIndice)}`}.`}>
          {m.map((v) => <div key={v} className="absolute inset-x-0 h-px bg-filete" style={{ top: `${y(v)}%` }} />)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            {hayIndice && <polyline points={trazo(indice)} fill="none" stroke="var(--color-burdeos)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
            <polyline points={trazo(propio)} fill="none" stroke="var(--color-verde)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          {activo != null && <div className="absolute inset-y-0 w-px bg-tinta" style={{ left: `${x(activo)}%` }} />}
          {[[indice[i], "var(--color-burdeos)"], [propio[i], "var(--color-verde)"]].map(([v, color]) => v != null && (
            <span key={color} className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-papel"
              style={{ left: `${x(i)}%`, top: `${y(v as number)}%`, backgroundColor: color as string }} />
          ))}
        </div>
        <div className="relative w-[4.6rem] text-xs leading-tight" style={{ height: ALTO }} aria-hidden>
          <span className="absolute left-2.5 -translate-y-1/2 border-l-2 border-verde pl-1" style={{ top: yEtiqueta }}>
            {cartera.soy_yo ? "Tú" : cartera.nombre.slice(0, 9)}<br /><strong>{porcentajeConSigno(propio.at(-1)! / capital - 1, 1)}</strong>
          </span>
          {yIndice != null && (
            <span className="absolute left-2.5 -translate-y-1/2 border-l-2 border-burdeos pl-1" style={{ top: yIndice }}>
              Índice<br /><strong>{porcentajeConSigno(ultimoIndice! / capital - 1, 1)}</strong>
            </span>
          )}
        </div>
        <span />
        <div className="mt-2 flex justify-between text-xs text-gris" aria-hidden>{fechas.map((k) => <span key={k}>{fechaDia(s[k].fecha)}</span>)}</div>
        <span />
      </div>
    </Marco>
  );
}
