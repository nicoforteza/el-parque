"use client";

import { useState, type PointerEvent, type ReactNode } from "react";
import { fechaCorta, fechaDia } from "@/lib/formato";
import { marcas } from "./escala";

export interface Serie {
  id: string;
  nombre: string;
  puntos: [fecha: string, valor: number][];
  /** Las destacadas llevan color; las demás quedan en gris, de contexto. */
  color?: string;
  etiqueta: string;
}

const dia = (f: string) => Date.parse(f) / 864e5;

/** Líneas con etiqueta al final. El SVG solo dibuja los trazos; los textos son HTML y no se deforman. */
export function Lineas({ series, alto, marca, lectura, descripcion, etiquetarTodas = true }: {
  series: Serie[]; alto: number; marca: (v: number) => string;
  /** Texto de la fecha señalada: recibe el valor de cada serie ese día. */
  lectura: (valor: (id: string) => number | undefined) => ReactNode;
  descripcion: string; etiquetarTodas?: boolean;
}) {
  const [activo, setActivo] = useState<string | null>(null);
  const todos = series.flatMap((s) => s.puntos);
  const fechas = [...new Set(todos.map(([f]) => f))].sort();
  const [primera, ultima] = [fechas[0], fechas.at(-1)!];
  const m = marcas(Math.min(...todos.map(([, v]) => v)), Math.max(...todos.map(([, v]) => v)), 4);
  const [min, max] = [m[0], m.at(-1)!];
  const x = (f: string) => ((dia(f) - dia(primera)) / (dia(ultima) - dia(primera))) * 100;
  const y = (v: number) => 100 - ((v - min) / (max - min)) * 100;
  const fecha = activo && fechas.includes(activo) ? activo : ultima;
  const valores = new Map(series.map((s) => [s.id, new Map(s.puntos)]));
  const orden = [...series].sort((a, b) => Number(!!a.color) - Number(!!b.color)); // las destacadas, encima

  // Etiquetas finales sin pisarse: se ordenan por altura y se separan lo justo.
  const HUECO = 15;
  const etiquetas = series.filter((s) => s.puntos.length && (etiquetarTodas || s.color))
    .map((s) => ({ s, top: (y(s.puntos.at(-1)![1]) / 100) * alto })).sort((a, b) => a.top - b.top);
  etiquetas.forEach((e, i) => { if (i) e.top = Math.max(e.top, etiquetas[i - 1].top + HUECO); });
  for (let i = etiquetas.length - 1, tope = alto + 4; i >= 0; i--) { etiquetas[i].top = Math.min(etiquetas[i].top, tope); tope = etiquetas[i].top - HUECO; }

  const mover = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const objetivo = dia(primera) + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (dia(ultima) - dia(primera));
    setActivo(fechas.reduce((a, b) => (Math.abs(dia(b) - objetivo) < Math.abs(dia(a) - objetivo) ? b : a)));
  };
  const pie = [primera, fechas[Math.floor((fechas.length - 1) / 2)], ultima].filter((f, i, a) => a.indexOf(f) === i);

  return (
    <div>
      <p className="mb-3 min-h-6 text-sm"><strong>{fechaCorta(fecha)}</strong>{lectura((id) => valores.get(id)?.get(fecha))}</p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
        <div className="relative min-w-10 text-right text-xs text-gris" style={{ height: alto }} aria-hidden>
          <span className="invisible pr-2">{m.map(marca).reduce((a, b) => (b.length > a.length ? b : a))}</span>
          {m.map((v) => <span key={v} className="absolute right-2 -translate-y-1/2 whitespace-nowrap" style={{ top: `${y(v)}%` }}>{marca(v)}</span>)}
        </div>
        <div className="relative touch-pan-y" style={{ height: alto }} role="img" aria-label={descripcion}
          onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setActivo(null)}>
          {m.map((v) => <div key={v} className={`absolute inset-x-0 h-px ${v === 0 ? "bg-tinta" : "bg-filete"}`} style={{ top: `${y(v)}%` }} />)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            {orden.map((s) => (
              <polyline key={s.id} points={s.puntos.map(([f, v]) => `${x(f).toFixed(3)},${y(v).toFixed(3)}`).join(" ")} fill="none"
                stroke={s.color ?? "var(--color-linea-fondo)"} strokeWidth={s.color ? 2.5 : 1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            ))}
          </svg>
          {activo && <div className="absolute inset-y-0 w-px bg-tinta" style={{ left: `${x(fecha)}%` }} />}
          {orden.map((s) => {
            const v = valores.get(s.id)?.get(fecha);
            return s.color && v != null && (
              <span key={s.id} className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-papel"
                style={{ left: `${x(fecha)}%`, top: `${y(v)}%`, backgroundColor: s.color }} />
            );
          })}
        </div>
        <ul className="relative w-[6.4rem] text-xs leading-tight" style={{ height: alto }} aria-hidden>
          {etiquetas.map(({ s, top }) => (
            <li key={s.id} className={`absolute left-2 flex max-w-full -translate-y-1/2 items-center gap-1 whitespace-nowrap ${s.color ? "font-bold" : "text-gris"}`} style={{ top }}>
              <span className="h-[3px] w-1.5 shrink-0" style={{ backgroundColor: s.color ?? "var(--color-linea-fondo)" }} />
              <span className="truncate">{s.nombre}</span> {s.etiqueta}
            </li>
          ))}
        </ul>
        <span />
        <div className="mt-2 flex justify-between text-xs text-gris" aria-hidden>{pie.map((f) => <span key={f}>{fechaDia(f)}</span>)}</div>
        <span />
      </div>
    </div>
  );
}
