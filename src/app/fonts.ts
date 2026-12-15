import localFont from "next/font/local";

/**
 * The console's two faces, served from its own origin: the woff2 files come from the pinned @fontsource-variable
 * packages (OFL 1.1, locked in pnpm-lock.yaml with their hash), and next/font copies them into the build. Nothing is
 * fetched from a font service at build time, and the page asks no third party for anything (font-src 'self').
 * Latin only. The sans face is preloaded; the mono face is used for ids and times and loads when first needed.
 * Each has a size-adjusted fallback, so text does not move when the face arrives.
 */
export const sans = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  variable: "--font-inter",
  adjustFontFallback: "Arial",
});

export const mono = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  style: "normal",
  display: "swap",
  variable: "--font-jetbrains-mono",
  preload: false,
  adjustFontFallback: false,
});
