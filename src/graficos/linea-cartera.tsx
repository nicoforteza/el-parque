"use client";

import { entero, eur, porcentajeConSigno } from "@/lib/formato";
import { Lineas } from "./lineas";

export function LineaCartera({ nombre, capital, puntos }: { nombre: string; capital: number; puntos: [string, number][] }) {
  const r = puntos.at(-1)![1] / capital - 1;
  return (
    <Lineas alto={240} marca={entero} descripcion={`${nombre}: ${eur(puntos.at(-1)![1])} el último día.`}
      series={[{ id: "c", nombre, puntos, color: "var(--color-verde)", etiqueta: porcentajeConSigno(r, 1) }]}
      lectura={(valor) => { const v = valor("c"); return v == null ? null : <> · {eur(v)} · {porcentajeConSigno(v / capital - 1)} desde el alta</>; }} />
  );
}
