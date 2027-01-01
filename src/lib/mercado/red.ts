export const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reintenta con espera creciente (1 s, 2 s, 4 s…) y algo de azar para no coincidir con otros. */
export async function conReintentos<T>(
  f: () => Promise<T>,
  o: { intentos?: number; esperaBase?: number; reintentable?: (e: unknown) => boolean } = {},
): Promise<T> {
  const { intentos = 4, esperaBase = 1000, reintentable = () => true } = o;
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= intentos || !reintentable(e)) throw e;
      await esperar(esperaBase * 2 ** (i - 1) * (1 + Math.random() * 0.3));
    }
  }
}

/** Aplica `f` a cada elemento con pocas peticiones a la vez. */
export async function enParalelo<T, R>(items: T[], maximo: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const salida = new Array<R>(items.length);
  let siguiente = 0;
  await Promise.all(Array.from({ length: Math.min(maximo, items.length) }, async () => {
    while (siguiente < items.length) {
      const i = siguiente++;
      salida[i] = await f(items[i]);
    }
  }));
  return salida;
}
