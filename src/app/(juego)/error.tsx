"use client";

export default function Fallo({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="titular">No hemos podido cargar esta página</h1>
      <p>Tus datos están a salvo: las operaciones solo se guardan enteras. Vuelve a intentarlo; si sigue igual, avisa al administrador.</p>
      <button className="boton" onClick={reset}>Reintentar</button>
    </div>
  );
}
