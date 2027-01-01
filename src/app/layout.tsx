import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

const titular = localFont({
  variable: "--fuente-titular", display: "swap",
  src: [
    { path: "../fuentes/libre-baskerville-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fuentes/libre-baskerville-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
});
const texto = localFont({ variable: "--fuente-texto", display: "swap", src: "../fuentes/source-sans-3-latin-wght-normal.woff2", weight: "200 900" });

export const metadata: Metadata = {
  title: { default: "El Parqué", template: "%s · El Parqué" },
  description: "Liga de carteras de bolsa ficticias entre amigos.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "El Parqué", statusBarStyle: "default" },
  icons: { icon: [{ url: "/icono.svg", type: "image/svg+xml" }, { url: "/icono-192.png", sizes: "192x192" }], apple: "/icono-apple.png" },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { themeColor: "#fff1e5", colorScheme: "only light" };

export default function Raiz({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className={`${titular.variable} ${texto.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
