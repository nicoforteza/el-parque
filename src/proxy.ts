import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLICAS = ["/entrar", "/registro", "/recuperar", "/auth/confirmar"];

/** Renueva la sesión y manda a /entrar a quien no la tenga. Cada página y cada acción lo vuelven a comprobar. */
export async function proxy(request: NextRequest) {
  const ruta = request.nextUrl.pathname;
  if (process.env.MODO_DEMO === "1" || process.env.VERCEL_ENV === "preview") return NextResponse.next();

  let respuesta = NextResponse.next({ request });
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (lista, cabeceras) => {
        for (const { name, value } of lista) request.cookies.set(name, value);
        respuesta = NextResponse.next({ request });
        for (const { name, value, options } of lista) respuesta.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(cabeceras ?? {})) respuesta.headers.set(k, v);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && !PUBLICAS.includes(ruta)) {
    const destino = request.nextUrl.clone();
    destino.pathname = "/entrar";
    destino.search = "";
    const redireccion = NextResponse.redirect(destino);
    for (const c of respuesta.cookies.getAll()) redireccion.cookies.set(c);
    return redireccion;
  }
  return respuesta;
}

export const config = {
  matcher: ["/((?!api/|_next/|manifest.webmanifest|.*\\.(?:png|ico|svg|woff2)$).*)"],
};
