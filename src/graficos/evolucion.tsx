import { entero, eur, fechaCorta, fuente, porcentajeConSigno } from "@/lib/formato";
import { titularEvolucion } from "@/lib/titulares";
import type { CarteraVista } from "@/lib/tipos-vista";
import { LineaCartera } from "./linea-cartera";
import { Marco } from "./marco";

/** Valor de una cartera en euros, día a día, desde su alta. */
export function Evolucion({ cartera, demo }: { cartera: CarteraVista; demo: boolean }) {
  const s = cartera.serie;
  const ultimo = s.at(-1);
  return (
    <Marco
      titular={titularEvolucion(cartera)}
      subtitulo={`Valor diario en euros desde el ${fechaCorta(cartera.fecha_base)}. Empezó con ${entero(cartera.capital_inicial)}\u00a0€.`}
      fuente={`${fuente("valoraciones diarias de El Parqué", demo)}${ultimo ? ` Datos del ${fechaCorta(ultimo.fecha)}${ultimo.provisional ? ", provisionales" : ""}.` : ""}`}
      datos={s.length < 2 ? undefined : (
        <table className="tabla text-tinta">
          <thead><tr><th>Fecha</th><th>Valor</th><th>Desde el alta</th></tr></thead>
          <tbody>{[...s].reverse().slice(0, 60).map((p) => (
            <tr key={p.fecha}><td>{fechaCorta(p.fecha)}{p.provisional ? " (prov.)" : ""}</td><td>{eur(p.total)}</td>
              <td>{porcentajeConSigno(Number(p.total) / Number(cartera.capital_inicial) - 1)}</td></tr>
          ))}</tbody>
        </table>
      )}
    >
      {s.length < 2 ? <p className="py-10 text-center text-gris">La línea empieza a dibujarse con la primera valoración nocturna.</p>
        : <LineaCartera nombre={cartera.soy_yo ? "Tú" : cartera.nombre} capital={Number(cartera.capital_inicial)} puntos={s.map((p) => [p.fecha, Number(p.total)])} />}
    </Marco>
  );
}
