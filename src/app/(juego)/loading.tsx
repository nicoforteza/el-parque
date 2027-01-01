export default function Cargando() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Cargando…</span>
      <div className="espera h-9 w-4/5 max-w-xl bg-papel-2" />
      <div className="espera h-5 w-3/5 max-w-md bg-papel-2" />
      <div className="espera h-72 bg-papel-2" />
    </div>
  );
}
