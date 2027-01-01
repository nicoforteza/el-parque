import Link from "next/link";
import { cancelarOrden } from "@/app/acciones";
import { Evolucion } from "@/graficos/evolucion";
import { Exposicion } from "@/graficos/exposicion";
import {
  acciones, diaMadrid, eur, eurConSigno, fechaCorta, fechaDia, fechaLarga, horaMadrid, local, localDos, momentoMadrid, numero2, porcentaje,
  porcentajeConSigno, tipoCambio,
} from "@/lib/formato";
import { calcular, MINIMO_SHARPE } from "@/lib/rendimiento";
import { titularCartera } from "@/lib/titulares";
import type { CarteraVista, Operacion, Orden, Posicion } from "@/lib/tipos-vista";
import { Formulario } from "./formulario";
import { Cifra, Seccion, Ticker } from "./piezas";

const sumar = (...n: (string | number)[]) => n.reduce<number>((s, x) => s + Number(x), 0);

function FilaPosicion({ p, demo, propia }: { p: Posicion; demo: boolean; propia: boolean }) {
  return (
    <li className="flex gap-4 border-t border-filete py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p><Ticker ticker={p.ticker} demo={demo} /> <span className="text-gris">{p.nombre}</span></p>
        <p className="nota">
          {acciones(p.cantidad)} acc. a {local(p.precio, p.divisa)} ({fechaDia(p.precio_fecha)}) · medio {local(p.coste_medio_local, p.divisa)}
          {p.divisa !== "EUR" && <> = {eur(p.coste_medio_eur)} · {localDos(p.valor_local, p.divisa)} en total · {tipoCambio(p.eur_per_unit, p.divisa)}</>}
          {" · "}{porcentaje(p.peso, 1)} de la cartera
        </p>
        {propia && (
          <p className="flex gap-5 text-sm">
            <Link className="inline-flex min-h-8 items-center underline" href={`/operar?ticker=${encodeURIComponent(p.ticker)}`}>Comprar más</Link>
            <Link className="inline-flex min-h-8 items-center underline" href={`/operar?ticker=${encodeURIComponent(p.ticker)}&lado=venta`}>Vender</Link>
          </p>
        )}
      </div>
      <div className="text-right whitespace-nowrap">
        <p className="font-bold">{eur(p.valor_eur)}</p>
        <p className="font-semibold">{eurConSigno(sumar(p.efecto_precio, p.efecto_divisa))}</p>
        <p className="nota">precio {eurConSigno(p.efecto_precio)}</p>
        {p.divisa !== "EUR" && <p className="nota">divisa {eurConSigno(p.efecto_divisa)}</p>}
      </div>
    </li>
  );
}

const descripcionOrden = (o: Orden) =>
  `${o.lado === "compra" ? "Comprar" : "Vender"} ${o.modo === "importe" ? eur(o.importe_eur) : o.modo === "todo" ? "toda la posición" : `${acciones(o.cantidad)} acciones`} de ${o.ticker}${o.precio_limite ? ` a ${local(o.precio_limite, o.divisa)} o ${o.lado === "compra" ? "menos" : "más"}` : ""}`;
const SE_RESUELVE = "se resuelve con la próxima actualización.";
function plazoOrden(o: Orden) {
  if (o.precio_limite) {
    return o.cancelar_en
      ? `Cancelación pedida el ${momentoMadrid(o.cancelar_en)}. Si el precio se alcanzó antes, se ejecutará igualmente: ${SE_RESUELVE}`
      : `Enviada el ${momentoMadrid(o.enviada_en)}. Sigue activa hasta que se alcance ese precio o la canceles.`;
  }
  return `Se ejecuta al cierre del ${diaMadrid(o.cierre_previsto)}, ${horaMadrid(o.cierre_previsto)} en Madrid. ${o.cancelable ? `Se puede cancelar hasta el ${momentoMadrid(o.limite_en)}.` : `El límite ya ha pasado: ${SE_RESUELVE}`}`;
}
const ESTADO: Record<Orden["estado"], string> = { pendiente: "Pendiente", rechazada: "Rechazada", cancelada: "Cancelada", caducada: "Caducada" };

function FilaOrden({ o }: { o: Orden }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-t border-filete py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold">{descripcionOrden(o)}</p>
        <p className="nota">
          {o.estado === "pendiente"
            ? plazoOrden(o)
            : `${ESTADO[o.estado]} · enviada el ${momentoMadrid(o.enviada_en)}.`}
          {o.motivo && ` ${o.motivo}`}
        </p>
      </div>
      {o.estado === "pendiente" && o.cancelable && (
        <Formulario accion={cancelarOrden} boton="Cancelar" espera="Cancelando…" clase="space-y-2" claseBoton="boton-peligro boton-corto">
          <input type="hidden" name="orden" value={o.id} />
        </Formulario>
      )}
    </li>
  );
}

const VERBO: Record<Operacion["tipo"], string> = { compra: "Compra", venta: "Venta", split: "Split", dividendo: "Dividendo" };

function FilaOperacion({ o, demo }: { o: Operacion; demo: boolean }) {
  const neto = o.tipo === "compra" ? -sumar(o.importe_eur ?? 0, o.comision_eur, o.coste_cambio_eur) : sumar(o.importe_eur ?? 0, -Number(o.comision_eur), -Number(o.coste_cambio_eur));
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-t border-filete py-3">
      <div>{VERBO[o.tipo]} · <Ticker ticker={o.ticker} demo={demo} /></div>
      <div className="text-right font-semibold whitespace-nowrap">{o.tipo === "split" ? `${acciones(o.cantidad)} acc.` : eurConSigno(neto)}</div>
      <p className="nota col-span-2">
        {fechaCorta(o.fecha_sesion)}
        {o.tipo === "split" ? ` · pasa a tener ${acciones(o.cantidad)} acciones; el valor no cambia`
          : <> · {acciones(o.cantidad)} acc. {o.tipo === "dividendo" ? "con" : "a"} {local(o.precio_local, o.divisa)} = {localDos(o.importe_local, o.divisa)}
            {o.divisa !== "EUR" && <> = {eur(o.importe_eur)} · {tipoCambio(o.eur_per_unit, o.divisa)} ({o.tipo_cambio_fuente}, {fechaDia(o.tipo_cambio_fecha!)})</>}
            {Number(o.comision_eur) > 0 && <> · comisión {eur(o.comision_eur)}</>}
            {Number(o.coste_cambio_eur) > 0 && <> · cambio {eur(o.coste_cambio_eur)}</>}</>}
        {o.tipo === "venta" && <> · resultado: precio {eurConSigno(o.efecto_precio_eur)}, divisa {eurConSigno(o.efecto_divisa_eur)}</>}
      </p>
    </li>
  );
}

export function VistaCartera({ cartera: c, demo }: { cartera: CarteraVista; demo: boolean }) {
  const rentabilidad = Number(c.total) / Number(c.capital_inicial) - 1;
  const r = calcular(c.serie.map((p) => [p.fecha, Number(p.total)]), "MAX", c.serie.at(-1)?.fecha ?? c.fecha_base, Number(c.tasa_sin_riesgo));
  const costes = sumar(c.realizado.comisiones, c.realizado.costes_cambio);
  const latente = (k: "efecto_precio" | "efecto_divisa") => sumar(...c.posiciones.map((p) => p[k]));
  const pendientes = c.ordenes.filter((o) => o.estado === "pendiente"), resueltas = c.ordenes.filter((o) => o.estado !== "pendiente");
  return (
    <div className="space-y-10">
      <header>
        <h1 className="titular max-w-3xl">{titularCartera(c)}</h1>
        <p className="mt-3 text-gris">
          {c.valoracion ? `Datos al cierre del ${fechaLarga(c.valoracion.fecha)}.` : ""} No son precios en vivo.
          {c.valoracion?.provisional && <strong> Valoración provisional: falta algún cierre y se corregirá sola.</strong>}
        </p>
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-5">
          <Cifra amplia etiqueta="Valor total" nota={`Empezó con ${eur(c.capital_inicial)}`}>{eur(c.total)}</Cifra>
          <Cifra etiqueta="Efectivo" nota={`${porcentaje(Number(c.efectivo) / Number(c.total), 1)} de la cartera`}>{eur(c.efectivo)}</Cifra>
          <Cifra etiqueta="Rentabilidad" nota={eurConSigno(Number(c.total) - Number(c.capital_inicial))}>{porcentajeConSigno(rentabilidad)}</Cifra>
          <Cifra etiqueta="Máximo drawdown" nota="Mayor caída desde un máximo">{porcentaje(r.drawdown)}</Cifra>
          <Cifra etiqueta="Ratio de Sharpe" nota={r.sharpe == null ? `Necesita ${MINIMO_SHARPE} días laborables` : "Anualizado, desde el alta"}>{r.sharpe == null ? "—" : numero2(r.sharpe)}</Cifra>
        </dl>
      </header>

      {c.soy_yo && (
        <p className="flex flex-wrap gap-3"><Link href="/operar" className="boton">Comprar o vender</Link></p>
      )}

      <div className="border-t border-tinta pt-6"><Evolucion cartera={c} demo={demo} /></div>

      <Seccion titulo={c.posiciones.length === 1 ? "Una posición abierta" : c.posiciones.length ? `${c.posiciones.length} posiciones abiertas` : "Sin posiciones abiertas"}>
        {c.posiciones.length === 0
          ? <p className="text-gris">{c.soy_yo ? "Cuando se ejecute tu primera compra, aparecerá aquí." : "De momento no tiene acciones ni ETF."}</p>
          : <ul>{c.posiciones.map((p) => <FilaPosicion key={p.activo_id} p={p} demo={demo} propia={c.soy_yo} />)}</ul>}
      </Seccion>

      {c.soy_yo && (
        <Seccion titulo={pendientes.length ? (pendientes.length === 1 ? "Una orden pendiente" : `${pendientes.length} órdenes pendientes`) : "Sin órdenes pendientes"} id="ordenes">
          {pendientes.length === 0 && <p className="text-gris">Las órdenes que envíes esperan aquí hasta que se ejecuten. Solo las ves tú.</p>}
          <ul>{pendientes.map((o) => <FilaOrden key={o.id} o={o} />)}</ul>
          {resueltas.length > 0 && (
            <details className="mt-2">
              <summary className="inline-flex min-h-11 items-center text-verde underline">Rechazadas, canceladas y caducadas ({resueltas.length})</summary>
              <ul>{resueltas.map((o) => <FilaOrden key={o.id} o={o} />)}</ul>
            </details>
          )}
        </Seccion>
      )}

      <Seccion titulo="De dónde sale el resultado">
        <table className="tabla max-w-xl">
          <thead><tr><th>En euros</th><th>En cartera</th><th>Realizado</th></tr></thead>
          <tbody>
            <tr><td>Efecto precio</td><td>{eurConSigno(latente("efecto_precio"))}</td><td>{eurConSigno(c.realizado.efecto_precio)}</td></tr>
            <tr><td>Efecto divisa</td><td>{eurConSigno(latente("efecto_divisa"))}</td><td>{eurConSigno(c.realizado.efecto_divisa)}</td></tr>
            <tr><td>Dividendos</td><td /><td>{eurConSigno(c.realizado.dividendos)}</td></tr>
            <tr><td>Comisiones{Number(c.realizado.costes_cambio) > 0 ? " y cambio" : ""}</td><td /><td>{eurConSigno(-costes)}</td></tr>
          </tbody>
        </table>
        <p className="nota mt-2 max-w-xl">El efecto precio es lo que se movió la acción en su divisa; el efecto divisa, lo que se movió esa divisa frente al euro. La suma puede diferir unos céntimos del total por el redondeo de cada movimiento.</p>
      </Seccion>

      <div className="grid gap-10 border-t border-tinta pt-6 md:grid-cols-2">
        <Exposicion cartera={c} por="divisa" demo={demo} />
        <Exposicion cartera={c} por="region" demo={demo} />
      </div>

      <Seccion titulo="Historial">
        {c.operaciones.length === 0 ? <p className="text-gris">Todavía no hay operaciones ejecutadas.</p>
          : <ul>{c.operaciones.map((o) => <FilaOperacion key={o.id} o={o} demo={demo} />)}</ul>}
      </Seccion>
    </div>
  );
}
