import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { Juego } from "./ayuda";

let j: Juego, ana: string, luis: string, carteraAna: string;
const TABLAS = ["configuracion", "perfiles", "invitaciones", "carteras", "activos", "cierres", "tipos_cambio", "eventos_corporativos",
  "ordenes", "operaciones", "movimientos_efectivo", "posiciones", "valoraciones", "ejecuciones", "incidencias", "limites_uso", "tramos_intradia"];

beforeAll(async () => {
  j = await Juego.crear([{ ticker: "FARO.MC", nombre: "Faro", codigoBolsa: "MCE", moneda: "EUR", precio: () => 10 }]);
  j.hora("2027-01-12T09:00:00Z");
  ana = await j.alta("Ana");
  luis = await j.alta("Luis");
  await j.orden(ana, "FARO.MC", "compra", "importe", "1000");
  await j.noche("2027-01-12");
  await j.orden(ana, "FARO.MC", "compra", "importe", "500"); // queda pendiente
  carteraAna = (await j.cartera(ana)).cartera_id;
});

const falla = (quien: string | "anonimo" | "servidor", q: string) =>
  expect(j.base.como(quien === "anonimo" || quien === "servidor" ? quien : { usuario: quien }, (tx) => tx.query(q))).rejects.toThrow(/permission denied/);

describe("RLS y permisos", () => {
  it("todas las tablas tienen RLS", async () => {
    const r = await j.sql<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1");
    expect(r.map((x) => x.relname)).toEqual([...TABLAS].sort());
    expect(r.every((x) => x.relrowsecurity)).toBe(true);
  });
  it("nadie escribe en ninguna tabla: ni participantes, ni anónimos, ni el servidor", async () => {
    for (const t of TABLAS) {
      for (const quien of [luis, "anonimo", "servidor"]) {
        await falla(quien, `delete from public.${t} where true`);
        await falla(quien, `insert into public.${t} default values`);
      }
    }
    await falla(luis, `update public.carteras set efectivo = 1e9 where usuario_id = '${luis}'`);
    await falla(luis, `update public.carteras set efectivo = 0 where id = '${carteraAna}'`);
    await falla(luis, `update public.perfiles set es_admin = true where id = '${luis}'`);
  });
  it("un participante no puede llamar a las funciones del servidor", async () => {
    const c = j.base.cliente({ usuario: luis });
    await expect(c.rpc("procesar_cierre", { p_momento: "2027-01-13T16:30:00Z", p_activos: "[]" })).rejects.toThrow(/permission denied/);
    await expect(c.rpc("alta_usuario", { p_usuario: luis, p_nombre: "X", p_codigo: "X" })).rejects.toThrow(/permission denied/);
    await expect(c.rpc("guardar_mercado", { p: "{}" })).rejects.toThrow(/permission denied/);
    await expect(c.rpc("crear_orden", { p_usuario: ana, p_activo: 1, p_lado: "compra", p_modo: "importe", p_importe: 1, p_cantidad: null,
      p_fecha_sesion: "2027-01-14", p_cierre: "2027-01-14T16:30:00Z", p_limite: "2027-01-14T16:30:00Z", p_clave: randomUUID() })).rejects.toThrow(/permission denied/);
    const expuestas = await j.sql<{ f: string }>(`select p.proname as f from pg_proc p where pronamespace = 'public'::regnamespace
      and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(expuestas.map((x) => x.f)).toEqual(
      ["cancelar_orden", "crear_invitacion", "leer_admin", "leer_cartera", "leer_grupo", "leer_sesion", "revocar_invitacion"]);
  });
  it("las órdenes pendientes solo las ve su dueño; lo ejecutado, todo el grupo", async () => {
    expect((await j.cartera(ana)).ordenes).toHaveLength(1);
    const vista = await j.cartera(luis, carteraAna);
    expect(vista.ordenes).toEqual([]);
    expect(vista.operaciones).toHaveLength(1);
    expect(await j.base.como({ usuario: luis }, async (tx) => (await tx.query("select * from ordenes")).rows)).toEqual([]);
    // Sin los UUID: son aleatorios y a veces contienen «500», el importe de la orden que se busca.
    expect(JSON.stringify(await j.grupo(luis)).replace(/[0-9a-f-]{36}/g, "")).not.toContain("500");
  });
  it("sin sesión, o con cuenta pero sin invitación, no se ve nada", async () => {
    await falla("anonimo", "select * from public.carteras");
    await expect(j.base.cliente("anonimo").rpc("leer_grupo")).rejects.toThrow(/permission denied/);
    const intruso = randomUUID(); // alguien que se registrara directamente en Supabase Auth
    expect((await j.grupo(intruso)).participantes).toEqual([]);
    expect(await j.base.como({ usuario: intruso }, async (tx) => (await tx.query("select * from perfiles")).rows)).toEqual([]);
  });
  it("el panel y los códigos, solo para administradores", async () => {
    const de = (u: string) => j.base.cliente({ usuario: u });
    expect(await de(luis).rpc("leer_admin")).toBeNull();
    await expect(de(luis).rpc("crear_invitacion", { p_usos: 1, p_dias: 7 })).rejects.toThrow(/no_autorizado/);
    expect((await j.base.como({ usuario: luis }, (tx) => tx.query("select * from invitaciones"))).rows).toEqual([]);
    await j.sql("select privado.nombrar_admin('ANA@example.test')");
    const codigo = await de(ana).rpc<string>("crear_invitacion", { p_usos: 2, p_dias: 7 });
    expect(codigo).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(await j.servidor.rpc("comprobar_codigo", { p_codigo: ` ${codigo.toLowerCase()} ` })).toBe(true);
    const inv = (await de(ana).rpc<{ invitaciones: { id: number; codigo: string }[] }>("leer_admin")).invitaciones.find((i) => i.codigo === codigo)!;
    await de(ana).rpc("revocar_invitacion", { p_id: inv.id });
    expect(await j.servidor.rpc("comprobar_codigo", { p_codigo: codigo })).toBe(false);
  });
});

describe("registro inmutable", () => {
  it("ni el dueño de la base de datos puede cambiar o borrar el pasado sin quitar el cerrojo", async () => {
    await expect(j.sql("update operaciones set cantidad = 1 where true")).rejects.toThrow(/inmutable/);
    await expect(j.sql("delete from movimientos_efectivo where true")).rejects.toThrow(/inmutable/);
    await expect(j.sql("truncate movimientos_efectivo")).rejects.toThrow(/inmutable/);
  });
  it("el efectivo no puede quedar en negativo", async () => {
    await expect(j.sql("update carteras set efectivo = -1 where true")).rejects.toThrow(/check/);
  });
});

describe("alta", () => {
  it("una cartera por usuario, código de un solo uso y caducidad", async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await j.sql("insert into auth.users values ($1, 'a@example.test'), ($2, 'b@example.test')", [a, b]);
    await j.sql("insert into invitaciones (codigo, caduca_en) values ('UNSOLOUSO', '2100-01-01'), ('CADUCADO', '2000-01-01')");
    const alta = (u: string, codigo: string, nombre: string) => j.servidor.rpc<string>("alta_usuario", { p_usuario: u, p_nombre: nombre, p_codigo: codigo });
    const primera = await alta(a, "unsolouso", "Marta");
    expect(await alta(a, "unsolouso", "Marta")).toBe(primera); // repetir no crea otra ni suma dinero
    expect(await j.sql("select importe_eur::text as i from movimientos_efectivo where cartera_id = $1", [primera])).toEqual([{ i: "100000" }]);
    await expect(alta(b, "UNSOLOUSO", "Blas")).rejects.toThrow(/codigo_invalido/);
    await expect(alta(b, "CADUCADO", "Blas")).rejects.toThrow(/codigo_invalido/);
  });
  it("limita las repeticiones por ventana", async () => {
    const r: boolean[] = [];
    for (let i = 0; i < 4; i++) r.push(await j.servidor.rpc<boolean>("consumir_limite", { p_clave: "x", p_max: 3, p_segundos: 3600 }));
    expect(r).toEqual([true, true, true, false]);
  });
});
