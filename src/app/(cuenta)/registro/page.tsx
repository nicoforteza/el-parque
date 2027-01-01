import type { Metadata } from "next";
import Link from "next/link";
import { registrarse } from "@/app/acciones";
import { Campo, Formulario } from "@/vistas/formulario";

export const metadata: Metadata = { title: "Crear cuenta" };

export default function PaginaRegistro() {
  return (
    <div className="space-y-6">
      <h1 className="titular">Crea tu cartera de mentira</h1>
      <Formulario accion={registrarse} boton="Crear mi cartera" espera="Creando…">
        <Campo etiqueta="Código de invitación" name="codigo" autoComplete="off" autoCapitalize="characters" spellCheck={false} required ayuda="Te lo da quien organiza la liga." />
        <Campo etiqueta="Nombre visible" name="nombre" autoComplete="nickname" minLength={2} maxLength={24} required ayuda="Es lo que verá el resto del grupo." />
        <Campo etiqueta="Email" name="email" type="email" autoComplete="email" required ayuda="Solo para entrar y recuperar la contraseña. Nadie más lo ve en la web." />
        <Campo etiqueta="Contraseña" name="clave" type="password" autoComplete="new-password" minLength={10} required ayuda="Al menos 10 caracteres." />
      </Formulario>
      <p className="border-t border-filete pt-4"><Link href="/entrar" className="underline">Ya tengo cuenta</Link></p>
    </div>
  );
}
