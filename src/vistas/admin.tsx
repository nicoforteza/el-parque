import {
  avanzarNoche, crearCodigo, crearEnlaceRecuperacion, probarProveedores, relanzarProceso, revocarCodigo,
} from "@/app/acciones";
import { contar, fechaCorta, momentoMadrid } from "@/lib/formato";
import type { AdminVista, Ejecucion } from "@/lib/tipos-vista";
import { Campo, Formulario } from "./formulario";
import { Seccion } from "./piezas";

const ESTADO: Record<Ejecucion["estado"], string> = {
  en_curso: "En marcha", correcta: "Correcta", con_avisos: "Con incidencias", fallida: "Fallida",
};

function FilaEjecucion({ e }: { e: Ejecucion }) {
  const r = e.resumen;
  return (
    <li className="border-t border-filete py-3">
      <p className="flex flex-wrap justify-between gap-x-4">
        <span><strong>{ESTADO[e.estado]}</strong> · {momentoMadrid(e.iniciada_en)} · {e.origen === "manual" ? "lanzada a mano" : "programada"}</span>
        {r.segundos != null && <span className="text-gris">{r.segundos} s</span>}
      </p>
      <p className="nota">
        {r.dia ? `Hasta el ${fechaCorta(r.dia)}: ${contar(r.activos ?? 0, "activo", "activos")}, ${contar(r.cierres ?? 0, "cierre", "cierres")}, ${contar(r.ejecutadas ?? 0, "orden ejecutada", "órdenes ejecutadas")} y ${contar(r.dias_valorados ?? 0, "día valorado", "días valorados")}.` : "Sin resumen todavía."}
        {r.error && <strong> {r.error}</strong>}
      </p>
      {e.incidencias.length > 0 && (
        <details open={e.estado === "fallida"}>
          <summary className="nota inline-flex min-h-8 items-center underline">{e.incidencias.length === 1 ? "Una incidencia" : `${e.incidencias.length} incidencias`}</summary>
          <ul className="nota list-disc space-y-1 pl-5">
            {e.incidencias.map((i, k) => <li key={k}><strong>{i.gravedad === "error" ? "Error" : "Aviso"}{i.ticker ? ` en ${i.ticker}` : ""}:</strong> {i.mensaje}</li>)}
          </ul>
        </details>
      )}
    </li>
  );
}

export function VistaAdmin({ datos, demo }: { datos: AdminVista; demo: boolean }) {
  const ultima = datos.ejecuciones[0];
  const titular = !ultima ? "El proceso nocturno aún no se ha ejecutado"
    : ultima.estado === "correcta" ? "La última actualización terminó sin incidencias"
      : ultima.estado === "en_curso" ? "Hay una actualización en marcha"
        : ultima.estado === "fallida" ? "La última actualización falló" : "La última actualización dejó incidencias";
  return (
    <div className="space-y-10">
      <h1 className="titular">{titular}</h1>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-10">
          <Seccion titulo="Proceso nocturno">
            <p className="nota mb-4">Se lanza solo cada madrugada. Relanzarlo es seguro: no repite nada y recupera lo que falte hasta ayer.</p>
            <div className="mb-5 space-y-3">
              {demo && <Formulario accion={avanzarNoche} boton="Dejar pasar una noche (demo)" espera="Cerrando bolsas…" clase="space-y-2" />}
              <Formulario accion={relanzarProceso} boton="Relanzar ahora" espera="Ejecutando, puede tardar unos minutos…" clase="space-y-2" claseBoton={demo ? "boton-2" : ""} />
              <Formulario accion={probarProveedores} boton="Probar Yahoo Finance y BCE" espera="Consultando…" clase="space-y-2" claseBoton="boton-2" />
            </div>
            {datos.ejecuciones.length === 0 ? <p className="text-gris">Todavía no hay ejecuciones.</p>
              : <ul>{datos.ejecuciones.map((e) => <FilaEjecucion key={e.id} e={e} />)}</ul>}
          </Seccion>
        </div>
        <div className="space-y-10">
          <Seccion titulo="Códigos de invitación">
            <Formulario accion={crearCodigo} boton="Crear código" espera="Creando…">
              <div className="grid grid-cols-2 gap-4">
                <Campo etiqueta="Usos" name="usos" type="number" min={1} max={50} defaultValue={1} required />
                <Campo etiqueta="Días de validez" name="dias" type="number" min={1} max={365} defaultValue={14} required />
              </div>
            </Formulario>
            <ul className="mt-5">
              {datos.invitaciones.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-filete py-2.5">
                  <div>
                    <code className={`text-lg font-semibold tracking-wide ${i.activa ? "" : "text-gris line-through"}`}>{i.codigo}</code>
                    <p className="nota">{i.usos} de {i.usos_max} usos · {i.revocada_en ? "revocado" : i.activa ? `caduca el ${momentoMadrid(i.caduca_en)}` : i.usos >= i.usos_max ? "agotado" : "caducado"}</p>
                  </div>
                  {i.activa && (
                    <Formulario accion={revocarCodigo} boton="Revocar" espera="Revocando…" clase="space-y-2" claseBoton="boton-peligro boton-corto">
                      <input type="hidden" name="id" value={i.id} />
                    </Formulario>
                  )}
                </li>
              ))}
            </ul>
          </Seccion>
          <Seccion titulo="Participantes">
            <p className="nota mb-2">Si alguien olvida la contraseña y no le llega el correo, crea un enlace y pásaselo. Sirve una vez y caduca en una hora.</p>
            <ul>
              {datos.participantes.map((p) => (
                <li key={p.id} className="border-t border-filete py-2.5">
                  <Formulario accion={crearEnlaceRecuperacion} boton="Crear enlace" espera="Creando…" clase="flex flex-wrap items-center justify-between gap-2" claseBoton="boton-2 boton-corto order-2">
                    <span className="order-1">{p.nombre}{p.es_admin && <span className="text-gris"> · administrador</span>}</span>
                    <input type="hidden" name="id" value={p.id} />
                  </Formulario>
                </li>
              ))}
            </ul>
          </Seccion>
        </div>
      </div>
    </div>
  );
}
