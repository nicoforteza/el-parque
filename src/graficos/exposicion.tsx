import { fechaCorta, fuente, porcentaje } from "@/lib/formato";
import { titularExposicion } from "@/lib/titulares";
import type { CarteraVista } from "@/lib/tipos-vista";
import { COLOR_REGION } from "./regiones";
import { Marco } from "./marco";

const NOMBRE_DIVISA = new Intl.DisplayNames("es", { type: "currency" });

/** Barras horizontales simples: una sola medida, un solo color por barra y la cifra al final. */
export function Exposicion({ cartera, por, demo }: { cartera: CarteraVista; por: "divisa" | "region"; demo: boolean }) {
  const total = Number(cartera.total) || 1;
  const suma = new Map<string, number>([[por === "divisa" ? "EUR" : "Efectivo", Number(cartera.efectivo)]]);
  for (const p of cartera.posiciones) suma.set(p[por], (suma.get(p[por]) ?? 0) + Number(p.valor_eur));
  const filas = [...suma].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const nombre = (k: string) => (por === "divisa" ? NOMBRE_DIVISA.of(k) ?? k : k);
  const color = (k: string) => (por === "divisa" ? (k === "EUR" ? "var(--color-verde)" : "var(--color-burdeos)") : COLOR_REGION.find((r) => r.nombre === k)?.color);
  const mayor = Math.max(...filas.map(([, v]) => v));
  return (
    <Marco
      titular={filas.length ? titularExposicion(filas[0][1] / total, filas[0][0], por) : "Sin datos"}
      subtitulo={por === "divisa" ? "Exposición por divisa, en % del total. El efectivo está siempre en euros." : "Exposición por región de la bolsa, en % del total, con el efectivo aparte."}
      fuente={`${fuente("El Parqué", demo)}${cartera.valoracion ? ` Datos del ${fechaCorta(cartera.valoracion.fecha)}.` : ""}`}
    >
      <ul className="space-y-2">
        {filas.map(([k, v]) => (
          <li key={k} className="text-sm">
            <div className="flex justify-between gap-3"><span className="first-letter:uppercase">{nombre(k)}{por === "divisa" ? ` (${k})` : ""}</span><strong>{porcentaje(v / total, 1)}</strong></div>
            <div className={`h-3 ${k === "Efectivo" ? "rayado" : ""}`} style={{ width: `${Math.max(0.5, (v / mayor) * 100)}%`, backgroundColor: color(k) }} />
          </li>
        ))}
      </ul>
    </Marco>
  );
}
