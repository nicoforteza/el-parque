import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { entrar } from "@/app/acciones";
import { obtenerContexto } from "@/lib/contexto";
import { Campo, Formulario } from "@/vistas/formulario";

export const metadata: Metadata = { title: "Entrar" };

export default async function PaginaEntrar() {
  if (await obtenerContexto()) redirect("/");
  return (
    <div className="space-y-6">
      <h1 className="titular">Entra a ver cómo va la liga</h1>
      <Formulario accion={entrar} boton="Entrar" espera="Entrando…">
        <Campo etiqueta="Email" name="email" type="email" autoComplete="email" required />
        <Campo etiqueta="Contraseña" name="clave" type="password" autoComplete="current-password" required />
      </Formulario>
      <p className="flex flex-wrap gap-x-6 gap-y-2 border-t border-filete pt-4">
        <Link href="/registro" className="underline">Tengo un código de invitación</Link>
        <Link href="/recuperar" className="underline">He olvidado la contraseña</Link>
      </p>
    </div>
  );
}
