import type { ReactNode } from "react";

export interface ClaveLeyenda { nombre: string; color: string; rayado?: boolean; linea?: boolean }

/** Estructura común: titular con el hallazgo, subtítulo con métrica, unidad y periodo, leyenda arriba, fuente abajo. */
export function Marco({ titular, subtitulo, leyenda, fuente, datos, children }: {
  titular: string; subtitulo: string; leyenda?: ClaveLeyenda[]; fuente: string; datos?: ReactNode; children: ReactNode;
}) {
  return (
    <figure className="min-w-0">
      <div className="mb-2 h-1 w-12 bg-tinta" aria-hidden />
      <figcaption>
        <h2 className="ladillo">{titular}</h2>
        <p className="nota mt-1">{subtitulo}</p>
      </figcaption>
      {leyenda && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {leyenda.map((l) => (
            <li key={l.nombre} className="flex items-center gap-1.5">
              <span aria-hidden className={`inline-block w-3.5 ${l.linea ? "h-[3px]" : "h-3.5"} ${l.rayado ? "rayado" : ""}`} style={{ backgroundColor: l.color }} />
              {l.nombre}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">{children}</div>
      <p className="nota mt-3 border-t border-filete pt-2">{fuente}</p>
      {datos && (
        <details className="nota mt-1">
          <summary className="inline-flex min-h-8 items-center underline underline-offset-3">Ver los datos en una tabla</summary>
          <div className="overflow-x-auto pb-1">{datos}</div>
        </details>
      )}
    </figure>
  );
}
