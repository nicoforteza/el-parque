import type { ReactNode } from "react";

export default function MarcoCuenta({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <p className="font-titular text-4xl font-bold tracking-tight">El Parqué</p>
      <p className="nota mt-2 mb-8 doble pt-2">Liga de carteras ficticias entre amigos</p>
      {children}
    </main>
  );
}
