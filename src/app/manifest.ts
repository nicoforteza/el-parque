import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "El Parqué", short_name: "El Parqué", description: "Liga de carteras de bolsa ficticias entre amigos.", lang: "es",
    start_url: "/", scope: "/", display: "standalone", background_color: "#fff1e5", theme_color: "#fff1e5",
    icons: [
      { src: "/icono-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icono-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icono-mascara-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
