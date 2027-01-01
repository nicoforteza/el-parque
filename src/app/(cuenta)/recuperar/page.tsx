import type { Metadata } from "next";
import Link from "next/link";
import { pedirRecuperacion } from "@/app/acciones";
import { Campo, Formulario } from "@/vistas/formulario";

export const metadata: Metadata = { title: "Recuperar contraseña" };

export default function PaginaRecuperar() {
  return (
    <div className="space-y-6">
      <h1 className="titular">Recupera tu contraseña</h1>
      <Formulario accion={pedirRecuperacion} boton="Enviarme un enlace" espera="Enviando…">
        <Campo etiqueta="Email" name="email" type="email" autoComplete="email" required />
      </Formulario>
      <p className="border-t border-filete pt-4"><Link href="/entrar" className="underline">Volver a entrar</Link></p>
    </div>
  );
}
