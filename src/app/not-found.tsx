import Link from "next/link";

export default function NoEncontrada() {
  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-16">
      <h1 className="titular">Esta página no está en la edición de hoy</h1>
      <p>La dirección no existe o la cartera ya no está.</p>
      <Link href="/" className="boton">Volver a la portada</Link>
    </main>
  );
}
