"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { salir } from "@/app/acciones";

export function Cabecera({ fecha, admin, demo }: { fecha: string; admin: boolean; demo: boolean }) {
  const ruta = usePathname();
  const secciones = [["/", "Grupo"], ["/cartera", "Mi cartera"], ["/operar", "Operar"], ["/reglas", "Reglas"], ...(admin ? [["/admin", "Panel"]] : [])];
  return (
    <header>
      {demo && (
        <p className="bg-burdeos px-4 py-1.5 text-center text-sm font-semibold text-papel">
          Demo: participantes, empresas y precios inventados.
        </p>
      )}
      <div className="mx-auto max-w-6xl px-4 pt-4">
        <div className="flex items-baseline justify-between gap-4">
          <Link href="/" className="font-titular text-[1.7rem] leading-none font-bold tracking-tight text-tinta hover:no-underline sm:text-4xl">El Parqué</Link>
          {!demo && <form action={salir}><button className="min-h-8 cursor-pointer text-sm text-verde underline">Salir</button></form>}
        </div>
        <p className="nota mt-1.5">{fecha}</p>
      </div>
      <nav aria-label="Secciones" className="sticky top-0 mx-auto mt-3 max-w-6xl px-4">
        <ul className="doble flex justify-between gap-1 border-b border-tinta sm:justify-start sm:gap-8">
          {secciones.map(([href, t]) => {
            const aqui = ruta === href;
            return (
              <li key={href}>
                <Link href={href} aria-current={aqui ? "page" : undefined}
                  className={`flex min-h-11 items-center text-[0.95rem] text-tinta ${aqui ? "font-bold underline decoration-burdeos decoration-3 underline-offset-8" : ""}`}>{t}</Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </header>
  );
}
