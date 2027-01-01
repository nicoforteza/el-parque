import type { Metadata } from "next";
import { cambiarContrasena } from "@/app/acciones";
import { Campo, Formulario } from "@/vistas/formulario";

export const metadata: Metadata = { title: "Contraseña nueva" };

export default function PaginaNuevaContrasena() {
  return (
    <div className="space-y-6">
      <h1 className="titular">Elige una contraseña nueva</h1>
      <Formulario accion={cambiarContrasena} boton="Guardar y entrar" espera="Guardando…">
        <Campo etiqueta="Contraseña nueva" name="clave" type="password" autoComplete="new-password" minLength={10} required ayuda="Al menos 10 caracteres." />
      </Formulario>
    </div>
  );
}
