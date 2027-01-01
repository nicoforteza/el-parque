import type { ReactNode } from "react";
import { BUSCADOR_YAHOO, enlaceYahoo } from "@/lib/formato";

const Fuera = () => <span className="sr-only"> (se abre en otra pestaña)</span>;

/** En la demo los valores son inventados y no tienen página en Yahoo: se muestran sin enlace. */
export function Ticker({ ticker, demo }: { ticker: string; demo: boolean }) {
  if (demo) return <span className="font-semibold">{ticker}</span>;
  return <a href={enlaceYahoo(ticker)} target="_blank" rel="noreferrer" className="font-semibold underline">{ticker}<Fuera /></a>;
}

export function Lupa({ texto }: { texto: string }) {
  return (
    <a href={BUSCADOR_YAHOO} target="_blank" rel="noreferrer" className="boton boton-2">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="7.5" cy="7.5" r="5.5" /><path d="m11.8 11.8 4.7 4.7" /></svg>
      {texto}<Fuera />
    </a>
  );
}

export function Cifra({ etiqueta, children, nota, amplia }: { etiqueta: string; children: ReactNode; nota?: ReactNode; amplia?: boolean }) {
  return (
    <div className={`border-t border-tinta pt-2 ${amplia ? "col-span-2 lg:col-span-1" : ""}`}>
      <dt className="text-sm text-gris">{etiqueta}</dt>
      <dd className="text-xl leading-tight font-semibold sm:text-2xl">{children}</dd>
      {nota && <dd className="nota">{nota}</dd>}
    </div>
  );
}

export function Seccion({ titulo, children, id }: { titulo: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="border-t border-tinta pt-4">
      <h2 className="ladillo mb-3">{titulo}</h2>
      {children}
    </section>
  );
}
