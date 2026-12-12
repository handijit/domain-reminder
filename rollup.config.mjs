import { copyFileSync, mkdirSync } from "node:fs";

import typescript from "@rollup/plugin-typescript";
import { dts } from "rollup-plugin-dts";

// One build per entry and no chunk shared between them (section 21). An entry that needs another
// reaches it by the published name, so a program that loads several entries has one
// `ReminderError` class and one `REMINDER_TEXTS`.
const ENTRIES = [
  { name: "index", isClient: false },
  { name: "sqlite", isClient: false },
  { name: "electron", isClient: false },
  // Components and hooks: client modules for React Server Components bundlers.
  { name: "react", isClient: true },
  { name: "testing", isClient: false },
];

// The stylesheet ships as written; the consumer imports it after ui's.
const STYLESHEETS = [["./lib/react/styles.css", "./build/styles.css"]];

// The peers, Node's own modules and this package's entries are never bundled.
const external = [
  /^node:/,
  /^react($|\/)/,
  /^react-dom($|\/)/,
  /^@handijitcom\//,
];

// TypeScript alone downlevels to the tsconfig target; no Babel anywhere.
const ts = () =>
  typescript({ tsconfig: "./tsconfig.json", noEmitOnError: true });

const copyStylesheets = () => ({
  name: "copy-stylesheets",
  writeBundle() {
    mkdirSync("./build", { recursive: true });
    for (const [from, to] of STYLESHEETS) copyFileSync(from, to);
  },
});

export default ENTRIES.flatMap(({ name, isClient }, index) => {
  const input = `./lib/${name}.ts`;
  // Rollup drops module-level directives, so the boundary is written on the output files.
  const banner = isClient ? '"use client";' : undefined;
  return [
    {
      input,
      external,
      output: [
        { file: `./build/${name}.mjs`, format: "es", sourcemap: true, banner },
        {
          file: `./build/${name}.cjs`,
          format: "cjs",
          exports: "named",
          sourcemap: true,
          banner,
        },
      ],
      plugins: index === 0 ? [ts(), copyStylesheets()] : [ts()],
    },
    {
      // One bundled declaration per entry, written twice: TypeScript reads the format of a
      // declaration file from its extension, so the ESM entry needs a .d.mts next to the .d.ts.
      input,
      external,
      output: [
        { file: `./build/${name}.d.ts`, format: "es" },
        { file: `./build/${name}.d.mts`, format: "es" },
      ],
      plugins: [dts({ tsconfig: "./tsconfig.json" })],
    },
  ];
});
