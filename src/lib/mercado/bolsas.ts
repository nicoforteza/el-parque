/**
 * Bolsas admitidas. `codigos` son los que devuelve Yahoo (`exchangeName`); `sufijos`, los de sus tickers,
 * que sirven de respaldo si Yahoo cambia un código. `calendario` apunta a calendarios.json.
 * Una bolsa sin calendario fiable no se admite: no sabríamos a qué cierre ejecutar.
 */
export type Region = "Europa" | "Norteamérica" | "Asia-Pacífico" | "Latinoamérica" | "Oriente Medio y África";

export interface Bolsa {
  calendario: string;
  nombre: string;
  pais: string;
  region: Region;
  codigos: string[];
  sufijos: string[];
}

const b = (
  calendario: string, nombre: string, pais: string, region: Region, codigos: string, sufijos = "",
): Bolsa => ({
  calendario, nombre, pais, region,
  codigos: codigos.split(" ").filter(Boolean),
  sufijos: sufijos.split(" ").filter(Boolean),
});

export const BOLSAS: Bolsa[] = [
  b("XNYS", "Nueva York (NYSE)", "Estados Unidos", "Norteamérica", "NYQ ASE PCX"),
  b("XNYS", "Nasdaq", "Estados Unidos", "Norteamérica", "NMS NGM NCM"),
  b("XNYS", "Cboe BZX", "Estados Unidos", "Norteamérica", "BTS"),
  b("XNYS", "EE. UU. (OTC)", "Estados Unidos", "Norteamérica", "PNK OQB OQX OID OEM OGM"),
  b("XTSE", "Toronto", "Canadá", "Norteamérica", "TOR VAN CNQ NEO", ".TO .V .CN .NE"),
  b("XMAD", "Madrid", "España", "Europa", "MCE", ".MC"),
  b("XETR", "Xetra", "Alemania", "Europa", "GER", ".DE"),
  b("XFRA", "Fráncfort y regionales", "Alemania", "Europa", "FRA STU HAM DUS MUN BER HAN", ".F .SG .HM .DU .MU .BE .HA"),
  b("XPAR", "París", "Francia", "Europa", "PAR", ".PA"),
  b("XAMS", "Ámsterdam", "Países Bajos", "Europa", "AMS", ".AS"),
  b("XBRU", "Bruselas", "Bélgica", "Europa", "BRU", ".BR"),
  b("XLIS", "Lisboa", "Portugal", "Europa", "LIS", ".LS"),
  b("XMIL", "Milán", "Italia", "Europa", "MIL", ".MI"),
  b("XLON", "Londres", "Reino Unido", "Europa", "LSE IOB", ".L .IL"),
  b("XDUB", "Dublín", "Irlanda", "Europa", "ISE", ".IR"),
  b("XSWX", "Zúrich", "Suiza", "Europa", "EBS", ".SW"),
  b("XWBO", "Viena", "Austria", "Europa", "VIE", ".VI"),
  b("XSTO", "Estocolmo", "Suecia", "Europa", "STO", ".ST"),
  b("XCSE", "Copenhague", "Dinamarca", "Europa", "CPH", ".CO"),
  b("XHEL", "Helsinki", "Finlandia", "Europa", "HEL", ".HE"),
  b("XOSL", "Oslo", "Noruega", "Europa", "OSL", ".OL"),
  b("XICE", "Islandia", "Islandia", "Europa", "ICE", ".IC"),
  b("ASEX", "Atenas", "Grecia", "Europa", "ATH", ".AT"),
  b("XWAR", "Varsovia", "Polonia", "Europa", "WSE", ".WA"),
  b("XPRA", "Praga", "Chequia", "Europa", "PRA", ".PR"),
  b("XBUD", "Budapest", "Hungría", "Europa", "BUD", ".BD"),
  b("XBSE", "Bucarest", "Rumanía", "Europa", "BVB", ".RO"),
  b("XTAL", "Tallin", "Estonia", "Europa", "TAL", ".TL"),
  b("XRIS", "Riga", "Letonia", "Europa", "RIS", ".RG"),
  b("XLIT", "Vilna", "Lituania", "Europa", "LIT", ".VS"),
  b("XIST", "Estambul", "Turquía", "Europa", "IST", ".IS"),
  b("XTKS", "Tokio", "Japón", "Asia-Pacífico", "JPX OSA", ".T"),
  b("XHKG", "Hong Kong", "Hong Kong", "Asia-Pacífico", "HKG", ".HK"),
  b("XSHG", "Shanghái", "China", "Asia-Pacífico", "SHH", ".SS"),
  b("XSHG", "Shenzhen", "China", "Asia-Pacífico", "SHZ", ".SZ"),
  b("XTAI", "Taiwán", "Taiwán", "Asia-Pacífico", "TAI TWO", ".TW .TWO"),
  b("XKRX", "Corea", "Corea del Sur", "Asia-Pacífico", "KSC KOE", ".KS .KQ"),
  b("XBOM", "India (NSE y BSE)", "India", "Asia-Pacífico", "NSI BSE", ".NS .BO"),
  b("XSES", "Singapur", "Singapur", "Asia-Pacífico", "SES", ".SI"),
  b("XKLS", "Kuala Lumpur", "Malasia", "Asia-Pacífico", "KLS", ".KL"),
  b("XIDX", "Yakarta", "Indonesia", "Asia-Pacífico", "JKT", ".JK"),
  b("XBKK", "Bangkok", "Tailandia", "Asia-Pacífico", "SET", ".BK"),
  b("XPHS", "Manila", "Filipinas", "Asia-Pacífico", "PHS PHP", ".PS"),
  b("XASX", "Sídney", "Australia", "Asia-Pacífico", "ASX", ".AX"),
  b("XNZE", "Nueva Zelanda", "Nueva Zelanda", "Asia-Pacífico", "NZE", ".NZ"),
  b("BVMF", "São Paulo", "Brasil", "Latinoamérica", "SAO", ".SA"),
  b("XMEX", "México", "México", "Latinoamérica", "MEX", ".MX"),
  b("XBUE", "Buenos Aires", "Argentina", "Latinoamérica", "BUE", ".BA"),
  b("XSGO", "Santiago", "Chile", "Latinoamérica", "SGO", ".SN"),
  b("XTAE", "Tel Aviv", "Israel", "Oriente Medio y África", "TLV", ".TA"),
  b("XSAU", "Riad", "Arabia Saudí", "Oriente Medio y África", "SAU", ".SR"),
  b("XJSE", "Johannesburgo", "Sudáfrica", "Oriente Medio y África", "JNB", ".JO"),
];

export const REGIONES: Region[] = [
  "Europa", "Norteamérica", "Asia-Pacífico", "Latinoamérica", "Oriente Medio y África",
];

/** Sufijos más habituales, para la ayuda de la pantalla de operar. */
export const SUFIJOS_FRECUENTES: [string, string][] = [
  ["(ninguno)", "Nueva York y Nasdaq"], [".MC", "Madrid"], [".DE", "Xetra"], [".PA", "París"],
  [".AS", "Ámsterdam"], [".MI", "Milán"], [".L", "Londres"], [".SW", "Zúrich"], [".ST", "Estocolmo"],
  [".T", "Tokio"], [".HK", "Hong Kong"], [".AX", "Sídney"], [".TO", "Toronto"], [".SA", "São Paulo"],
];

export function buscarBolsa(codigoYahoo: string, ticker: string): Bolsa | null {
  const porCodigo = BOLSAS.find((x) => x.codigos.includes(codigoYahoo.toUpperCase()));
  if (porCodigo) return porCodigo;
  const punto = ticker.lastIndexOf(".");
  if (punto < 0) return null;
  return BOLSAS.find((x) => x.sufijos.includes(ticker.slice(punto))) ?? null;
}
