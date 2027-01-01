/** Marcas redondas (1, 2, 2,5 o 5 × 10ⁿ) que cubren un intervalo. */
export function marcas(min: number, max: number, cuantas = 4): number[] {
  if (min === max) { min -= 1; max += 1; }
  const bruto = (max - min) / cuantas, base = 10 ** Math.floor(Math.log10(bruto));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * base).find((p) => p >= bruto - 1e-12)!;
  const salida: number[] = [];
  for (let i = Math.floor(min / paso + 1e-9); i * paso <= max + paso * 0.999; i++) salida.push(Number((i * paso).toPrecision(12)));
  return salida;
}
