import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { ErrorDatos, type BaseDatos } from "./base";

function requerida(nombre: string): string {
  const v = process.env[nombre];
  if (!v) throw new Error(`Falta la variable de entorno ${nombre}. Mira .env.example o arranca con «npm run demo».`);
  return v;
}

/** Cliente con la sesión del participante: RLS decide qué ve. */
export async function clienteUsuario() {
  const almacen = await cookies();
  return createServerClient(requerida("SUPABASE_URL"), requerida("SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => almacen.getAll(),
      setAll: (lista) => {
        try {
          for (const { name, value, options } of lista) almacen.set(name, value, options);
        } catch {
          // Los Server Components no pueden escribir cookies; la sesión la renueva proxy.ts.
        }
      },
    },
  });
}

/** Cliente con la clave secreta. Solo en el servidor; en la base de datos solo puede llamar a funciones. */
export function clienteAdmin() {
  return createClient(requerida("SUPABASE_URL"), requerida("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function comoBaseDatos(cliente: Pick<SupabaseClient, "rpc">): BaseDatos {
  return {
    rpc: async <T>(funcion: string, args: Record<string, unknown> = {}) => {
      const { data, error } = await cliente.rpc(funcion, args);
      if (error) throw new ErrorDatos(funcion, error.message, error.code);
      return data as T;
    },
  };
}
