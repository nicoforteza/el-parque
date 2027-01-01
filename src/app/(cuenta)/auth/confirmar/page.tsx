import type { Metadata } from "next";
import Link from "next/link";
import { confirmarEnlace } from "@/app/acciones";
import { Formulario } from "@/vistas/formulario";

export const metadata: Metadata = { title: "Confirmar enlace", referrer: "no-referrer" };

export default async function PaginaConfirmar({ searchParams }: { searchParams: Promise<{ token_hash?: string }> }) {
  const { token_hash } = await searchParams;
  return (
    <div className="space-y-6">
      <h1 className="titular">{token_hash ? "Ya casi está" : "A este enlace le falta algo"}</h1>
      {token_hash ? (
        <Formulario accion={confirmarEnlace} boton="Elegir contraseña nueva" espera="Comprobando…">
          <input type="hidden" name="token" value={token_hash} />
        </Formulario>
      ) : <p>Copia el enlace completo o <Link href="/recuperar" className="underline">pide otro</Link>.</p>}
    </div>
  );
}
