import type { ReactNode } from "react";
import { requerirContexto } from "@/lib/contexto";
import { fechaLarga, mayuscula } from "@/lib/formato";
import type { Grupo } from "@/lib/tipos-vista";
import { Cabecera } from "@/vistas/cabecera";

export default async function MarcoJuego({ children }: { children: ReactNode }) {
  const { sesion, db, demo } = await requerirContexto();
  const { fecha_datos } = await db.rpc<Grupo>("leer_grupo");
  return (
    <>
      <Cabecera admin={sesion.es_admin} demo={demo}
        fecha={fecha_datos ? `${mayuscula(fechaLarga(fecha_datos))}, último día valorado` : "A la espera de la primera valoración"} />
      <main className="mx-auto max-w-6xl px-4 pt-7 pb-14">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-10">
        <p className="nota doble pt-3">
          Juego entre amigos con dinero ficticio. {demo ? "Todo lo que ves en esta demo es inventado." : "Cierres diarios de Yahoo Finance y tipos de referencia del BCE; no son precios en vivo ni recomendaciones de inversión."}
        </p>
      </footer>
    </>
  );
}
