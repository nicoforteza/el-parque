"use client";

import { startTransition, useActionState, type FormEvent, type ReactNode } from "react";
import type { Mensaje } from "@/app/acciones-tipos";

export function Aviso({ m }: { m: Mensaje }) {
  if (!m.aviso && !m.error) return null;
  return <p role={m.error ? "alert" : "status"} className={`aviso break-words ${m.error ? "aviso-error" : ""}`}>{m.error ? <strong>Error. </strong> : null}{m.error ?? m.aviso}</p>;
}

/** Formulario que muestra el resultado de su acción. Funciona igual con acciones de servidor que con funciones locales. */
export function Formulario({ accion, boton, espera, clase, claseBoton, children }: {
  accion: (m: Mensaje, f: FormData) => Promise<Mensaje>; boton: ReactNode; espera: string; clase?: string; claseBoton?: string; children?: ReactNode;
}) {
  const [m, enviar, enviando] = useActionState(accion, {});
  // Con `action`, React vacía el formulario al terminar. Así, tras un error, no hay que volver a escribirlo todo.
  const alEnviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const datos = new FormData(e.currentTarget);
    startTransition(() => enviar(datos));
  };
  return (
    <form action={enviar} onSubmit={alEnviar} className={clase ?? "space-y-4"}>
      {children}
      <button type="submit" disabled={enviando} className={`boton ${claseBoton ?? ""}`}>{enviando ? <span className="espera">{espera}</span> : boton}</button>
      <Aviso m={m} />
    </form>
  );
}

export function Campo({ etiqueta, ayuda, ...p }: { etiqueta: string; ayuda?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = `c-${p.name}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{etiqueta}</label>
      <input id={id} className="campo" aria-describedby={ayuda ? `${id}-a` : undefined} {...p} />
      {ayuda && <p id={`${id}-a`} className="nota mt-1">{ayuda}</p>}
    </div>
  );
}
