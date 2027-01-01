"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { comprobarTicker, enviarOrdenAccion } from "@/app/acciones";
import type { ActivoComprobado } from "@/app/acciones-tipos";
import { acciones, diaMadrid, eur, fechaLarga, horaMadrid, local, porcentaje, tipoCambio } from "@/lib/formato";
import { SUFIJOS_FRECUENTES } from "@/lib/mercado/bolsas";
import { leerNumero } from "@/lib/ordenes";
import { randomUUID } from "@/lib/uuid";
import { Aviso } from "./formulario";
import { Lupa, Ticker } from "./piezas";

type Lado = "compra" | "venta";
type Modo = "importe" | "cantidad" | "todo";
type Precio = "cierre" | "limite";
const MODOS: Record<Lado, [Modo, string][]> = {
  compra: [["importe", "Por importe"], ["cantidad", "Por acciones"]],
  venta: [["cantidad", "Por acciones"], ["todo", "Toda la posición"]],
};

function Opciones<T extends string>({ nombre, valor, opciones, alCambiar, etiqueta }: {
  nombre: string; valor: T; opciones: [T, string][]; alCambiar: (v: T) => void; etiqueta: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1 font-semibold">{etiqueta}</legend>
      <div className="flex">
        {opciones.map(([v, t]) => (
          <label key={v} className="opcion"><input type="radio" name={nombre} value={v} checked={valor === v} onChange={() => alCambiar(v)} /><span>{t}</span></label>
        ))}
      </div>
    </fieldset>
  );
}

function CampoPrecio({ a, lado, texto, limite, alCambiar }: {
  a: ActivoComprobado; lado: Lado; texto: string; limite: string | null; alCambiar: (v: string) => void;
}) {
  const yaCumple = limite !== null && (lado === "compra" ? Number(limite) >= Number(a.cierre) : Number(limite) <= Number(a.cierre));
  return (
    <div>
      <label htmlFor="limite" className="mb-1 block font-semibold">
        {lado === "compra" ? "Precio máximo por acción" : "Precio mínimo por acción"}, en {a.divisa === "EUR" ? "euros" : a.divisa}
      </label>
      <input id="limite" className="campo text-lg" inputMode="decimal" autoComplete="off" required value={texto} onChange={(e) => alCambiar(e.target.value)}
        aria-describedby="limite-a" />
      <p id="limite-a" className="nota mt-1">
        {texto && !limite ? "No entiendo esa cifra. Usa la coma para los decimales."
          : limite ? `Son ${local(limite, a.divisa)} por acción.` : `El último cierre fue ${local(a.cierre, a.divisa)}.`}
        {yaCumple && ` El último cierre ya ${lado === "compra" ? "no lo supera" : "lo alcanza"}: lo normal es que se ejecute enseguida, al precio que haya.`}
      </p>
    </div>
  );
}

function Plazo({ a, limitada, caducidad }: { a: ActivoComprobado; limitada: boolean; caducidad: number }) {
  if (limitada) {
    return (
      <>
        <p><strong>Seguirá activa hasta que se alcance tu precio o la canceles.</strong></p>
        <p className="nota">
          {a.limitada.abierta ? "La bolsa está abierta: cuentan los precios desde que la envíes."
            : `Cuenta desde la apertura de ${a.bolsa} del ${diaMadrid(a.limitada.apertura)}, a las ${horaMadrid(a.limitada.apertura)} de Madrid.`}
          {" "}Si se cumple, lo verás a la mañana siguiente. Cancelarla no deshace un precio que ya se haya alcanzado.
        </p>
      </>
    );
  }
  return (
    <>
      <p><strong>Se ejecutará al cierre de {a.bolsa} del {diaMadrid(a.cierreSesion)}, a las {horaMadrid(a.cierreSesion)} de Madrid.</strong></p>
      <p className="nota">
        El precio será el de ese cierre, que todavía nadie conoce. Puedes cancelarla hasta {a.limiteEs === "cierre" ? "ese momento" : `la apertura de esa sesión, el ${diaMadrid(a.limite)} a las ${horaMadrid(a.limite)}`}.
        Si ese día no hay negociación, espera a la sesión siguiente; tras {caducidad} sesiones así, caduca.
      </p>
    </>
  );
}

function FormularioOrden({ a, ladoInicial, caducidad, demo, alTerminar }: {
  a: ActivoComprobado; ladoInicial: Lado; caducidad: number; demo: boolean; alTerminar: (texto: string) => void;
}) {
  const [lado, setLado] = useState<Lado>(ladoInicial);
  const [modo, setModo] = useState<Modo>(MODOS[ladoInicial][0][0]);
  const [valor, setValor] = useState("");
  const [precio, setPrecio] = useState<Precio>("cierre");
  const [textoLimite, setTextoLimite] = useState("");
  const [error, setError] = useState<string>();
  const [enviando, empezar] = useTransition();
  // Una clave por formulario: pulsar dos veces no crea dos órdenes.
  const [clave] = useState(randomUUID);
  const tengo = Number(a.tengo);
  const limitada = precio === "limite";
  const limite = limitada ? leerNumero(textoLimite, 6) : null;
  const cierre = Number(a.cierre);
  // Nunca se ejecuta peor que el límite; si el mercado ya está mejor, al precio que haya.
  const precioLocal = limite === null ? cierre : lado === "compra" ? Math.min(Number(limite), cierre) : Math.max(Number(limite), cierre);
  const precioEur = precioLocal * Number(a.eurPorUnidad);
  const costes = Number(a.comision) + Number(a.costeCambio);
  const numero = modo === "todo" ? a.tengo : leerNumero(valor, modo === "importe" ? 2 : 6);
  const n = Number(numero ?? 0);
  const titulos = modo === "importe" ? n / (1 + costes) / precioEur : n;
  const bruto = titulos * precioEur;
  const totalEstimado = lado === "compra" ? (modo === "importe" ? n : bruto * (1 + costes)) : bruto * (1 - costes);
  const cuando = limitada ? "cuando se alcance tu precio" : "al cierre";
  const aviso = lado === "compra"
    ? totalEstimado > Number(a.efectivo) ? `Ahora tienes ${eur(a.efectivo)}. Si ${cuando} sigue sin llegar, la orden se rechazará entera.` : null
    : n > tengo ? `Ahora tienes ${acciones(a.tengo)} acciones. Si ${cuando} no hay suficientes, la orden se rechazará entera.` : null;

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    empezar(async () => {
      const r = await enviarOrdenAccion({ activoId: a.activoId, lado, modo, valor: modo === "todo" ? undefined : valor,
        precioLimite: limitada ? textoLimite : undefined, clave });
      if (!r.ok) return setError(r.error);
      if (limitada) return alTerminar("Orden enviada: seguirá activa hasta que se alcance tu precio o la canceles.");
      alTerminar(`Orden enviada: se ejecutará al cierre del ${diaMadrid(r.cierre)}, a las ${horaMadrid(r.cierre)} de Madrid.`);
    });
  };

  return (
    <form onSubmit={enviar} className="space-y-5">
      <div className="border-y border-tinta py-3">
        <h2 className="ladillo">{a.nombre}</h2>
        <p><Ticker ticker={a.ticker} demo={demo} /> · {a.tipo === "etf" ? "ETF" : "Acción"} · {a.bolsa}, {a.pais}</p>
        <p className="mt-2 text-xl font-semibold">{local(a.cierre, a.divisa)}</p>
        <p className="nota">
          Último cierre completo: {fechaLarga(a.cierreFecha)}.
          {a.divisa !== "EUR" && <> Son {eur(cierre * Number(a.eurPorUnidad))} con {tipoCambio(a.eurPorUnidad, a.divisa)} ({a.tipoFuente}).</>}
          {a.cotizaEn !== a.divisa && <> En su bolsa cotiza en centésimas ({a.cotizaEn}); aquí se muestra en {a.divisa}.</>}
          {tengo > 0 && <> Tienes {acciones(a.tengo)} acciones.</>}
        </p>
      </div>

      <Opciones nombre="lado" etiqueta="Qué quieres hacer" valor={lado} opciones={[["compra", "Comprar"], ["venta", "Vender"]]}
        alCambiar={(l) => { setLado(l); setModo(MODOS[l][0][0]); setValor(""); }} />
      <Opciones nombre="modo" etiqueta="Cuánto" valor={modo} opciones={MODOS[lado]} alCambiar={(m) => { setModo(m); setValor(""); }} />

      <Opciones nombre="precio" etiqueta="A qué precio" valor={precio} opciones={[["cierre", "Al cierre"], ["limite", "A mi precio"]]} alCambiar={setPrecio} />
      {limitada && <CampoPrecio a={a} lado={lado} texto={textoLimite} limite={limite} alCambiar={setTextoLimite} />}

      {modo !== "todo" && (
        <div>
          <label htmlFor="valor" className="mb-1 block font-semibold">{modo === "importe" ? "Importe en euros, comisión incluida" : "Número de acciones"}</label>
          <input id="valor" className="campo text-lg" inputMode="decimal" autoComplete="off" required value={valor} onChange={(e) => setValor(e.target.value)}
            placeholder={modo === "importe" ? "1.500,00" : "12,5"} aria-describedby="valor-a" />
          <p id="valor-a" className="nota mt-1">
            {valor && !numero ? "No entiendo esa cifra. Usa la coma para los decimales."
              : numero ? (modo === "importe" ? `Son ${eur(numero)}.` : `Son ${acciones(numero)} acciones.`)
                : modo === "importe" ? "Mínimo 1 €." : "Hasta seis decimales."}
          </p>
        </div>
      )}

      <div className="aviso space-y-1">
        <Plazo a={a} limitada={limitada} caducidad={caducidad} />
        {n > 0 && (
          <p className="border-t border-filete pt-2">
            <strong>Estimación orientativa:</strong>{" "}
            {lado === "compra" ? `unas ${acciones(titulos.toFixed(titulos < 1 ? 4 : 2))} acciones por ${eur(totalEstimado)}` : `unos ${eur(totalEstimado)} por ${acciones(numero)} acciones`}
            , con una comisión del {porcentaje(a.comision, 1)}{Number(a.costeCambio) > 0 ? ` y un coste de cambio del ${porcentaje(a.costeCambio, 2)}` : ""}.
          </p>
        )}
      </div>
      {n > 0 && aviso && <p className="aviso aviso-error">{aviso}</p>}
      {error && <Aviso m={{ error }} />}
      <button className="boton w-full sm:w-auto" disabled={enviando || (modo === "todo" && tengo <= 0)}>
        {enviando ? "Enviando…" : lado === "compra" ? "Enviar orden de compra" : "Enviar orden de venta"}
      </button>
      {modo === "todo" && tengo <= 0 && <p className="nota">No tienes acciones de este valor.</p>}
    </form>
  );
}

export function VistaOperar({ tickerInicial, ladoInicial, caducidad, demo, ejemplos }: {
  tickerInicial?: string; ladoInicial: Lado; caducidad: number; demo: boolean; ejemplos?: string[];
}) {
  const [ticker, setTicker] = useState(tickerInicial ?? "");
  const [activo, setActivo] = useState<ActivoComprobado>();
  const [error, setError] = useState<string>();
  const [hecho, setHecho] = useState<string>();
  const [comprobando, empezar] = useTransition();
  const comprobar = (t: string) => empezar(async () => {
    setError(undefined); setActivo(undefined); setHecho(undefined);
    const r = await comprobarTicker(t);
    if (r.ok) setActivo(r.activo);
    else setError(r.error);
  });
  const arrancado = useRef(false);
  useEffect(() => {
    if (!tickerInicial || arrancado.current) return;
    arrancado.current = true;
    comprobar(tickerInicial);
  });

  return (
    <div className="max-w-xl space-y-8">
      <header>
        <h1 className="titular">Compra o vende, al cierre o a tu precio</h1>
        <p className="mt-3 text-gris">Escribe el ticker exacto de Yahoo Finance. Comprobaremos qué es antes de que envíes nada.</p>
      </header>
      {hecho && (
        <div className="aviso space-y-2" role="status">
          <p><strong>{hecho}</strong></p>
          <p className="flex flex-wrap gap-5"><Link href="/cartera#ordenes" className="underline">Ver mis órdenes</Link></p>
        </div>
      )}
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); comprobar(ticker); }}>
        <div>
          <label htmlFor="ticker" className="mb-1 block font-semibold">Ticker</label>
          <div className="flex gap-2">
            <input id="ticker" className="campo min-w-0 flex-1 text-lg uppercase" required autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off"
              maxLength={20} placeholder="SAN.MC" value={ticker} onChange={(e) => { setTicker(e.target.value); setActivo(undefined); }} />
            <button className="boton" disabled={comprobando}>{comprobando ? <span className="espera">Mirando…</span> : "Comprobar"}</button>
          </div>
        </div>
        <Lupa texto="Buscar el ticker en Yahoo Finance" />
        {ejemplos && <p className="nota">En esta demo solo existen valores inventados: {ejemplos.join(", ")}.</p>}
        <details>
          <summary className="inline-flex min-h-11 items-center text-verde underline">Cómo termina el ticker según la bolsa</summary>
          <ul className="grid grid-cols-2 gap-x-6 text-sm sm:grid-cols-3">
            {SUFIJOS_FRECUENTES.map(([s, b]) => <li key={s} className="flex justify-between gap-2 border-t border-filete py-1"><strong>{s}</strong><span className="text-right">{b}</span></li>)}
          </ul>
          <p className="nota mt-2">Solo acciones y ETF. No valen criptomonedas, fondos, índices, divisas, futuros ni opciones.</p>
        </details>
      </form>
      {error && <Aviso m={{ error }} />}
      {activo && (
        <FormularioOrden key={`${activo.activoId}-${activo.cierreSesion}`} a={activo} ladoInicial={ladoInicial} caducidad={caducidad} demo={demo}
          alTerminar={(t) => { setHecho(t); setActivo(undefined); setTicker(""); window.scrollTo({ top: 0 }); }} />
      )}
    </div>
  );
}
