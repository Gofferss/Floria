import localFont from "next/font/local";

// Рукописный Caveat для открытки. Отдельно от index.ts, чтобы его файлы
// загружались только там, где открытку пишут, а не на каждой странице.
// Почему файлы свои и почему их три — в index.ts.

const caveatCyrillic = localFont({
  src: "./files/caveat-cyrillic.woff2",
  weight: "400 500",
  variable: "--font-caveat-cyrillic",
  display: "swap",
  declarations: [{ prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" }],
  adjustFontFallback: false,
});

const caveatLatinExt = localFont({
  src: "./files/caveat-latin-ext.woff2",
  weight: "400 500",
  variable: "--font-caveat-latin-ext",
  display: "swap",
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
  adjustFontFallback: false,
  preload: false,
});

const caveatLatin = localFont({
  src: "./files/caveat-latin.woff2",
  weight: "400 500",
  variable: "--font-caveat-latin",
  display: "swap",
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});

/** Сам шрифт вместе с его переменными: работает на любом элементе. */
export const handFont = `${caveatCyrillic.variable} ${caveatLatinExt.variable} ${caveatLatin.variable} font-hand`;
