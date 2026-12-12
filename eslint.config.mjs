import { library, patterns } from "@handijitcom/config/eslint";

// One layer per entry (section 21): where its code runs decides what it may import, and
// scripts/verify-build.mjs checks the same on the built files.
const ENTRIES = ["sqlite", "electron", "react", "testing"];

// One entry reaches another by its published name, never by a relative path.
const otherEntries = (own) => ({
  group: [
    ...[...ENTRIES, "shared", "types"]
      .filter((entry) => entry !== own)
      .flatMap((entry) => [`../${entry}`, `../${entry}/*`, `../../${entry}/*`]),
    "../index",
    "../../index",
    `@handijitcom/domain-reminder/${own}`,
  ],
  message:
    "Import another entry by its published name: @handijitcom/domain-reminder or @handijitcom/domain-reminder/<entry>.",
});

// No entry imports Electron: the program passes `Notification` in.
const NO_ELECTRON = {
  ...patterns.electron,
  message:
    "The package never imports Electron: the program passes Notification in.",
};

const NO_REACT = {
  regex: "^react(-dom)?(/.*)?$",
  message: "Only the react entry carries React.",
};

const NO_UI = {
  group: ["@handijitcom/ui", "@handijitcom/ui/*"],
  message: "Only the react entry carries components.",
};

export default [
  ...library({
    rootDir: import.meta.dirname,
    react: ["lib/react/**/*.{ts,tsx}"],
    layers: {
      // The pure entry loads in every process: main, the data process, a preload and a page.
      index: {
        environment: "shared",
        files: ["lib/index.ts", "lib/shared/**/*.ts", "lib/types/**/*.ts"],
        zod: "forbid",
        restrict: [
          {
            group: [
              "@handijitcom/domain-reminder",
              "@handijitcom/domain-reminder/*",
            ],
            message:
              "The pure entry stands alone; it depends on no other entry.",
          },
          NO_ELECTRON,
          NO_REACT,
          NO_UI,
        ],
      },
      // The data process (Electron's utility process, or Node in a test): node:sqlite.
      sqlite: {
        environment: "main",
        zod: "forbid",
        restrict: [otherEntries("sqlite"), NO_ELECTRON, NO_REACT, NO_UI],
      },
      // Main's Electron half, with Electron's Notification passed in.
      electron: {
        environment: "main",
        zod: "forbid",
        restrict: [otherEntries("electron"), NO_ELECTRON, NO_REACT, NO_UI],
      },
      react: {
        environment: "renderer",
        restrict: [otherEntries("react")],
      },
      // Stand-ins for tests: the SQLite store over an in-memory node:sqlite database.
      testing: {
        environment: "main",
        zod: "forbid",
        restrict: [otherEntries("testing"), NO_ELECTRON, NO_REACT, NO_UI],
      },
    },
  }),
  {
    files: ["scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
  {
    // Test harnesses capture what a hook returned from inside components; the React Compiler
    // rules guard library code, not that.
    files: ["__tests__/**"],
    rules: {
      "react-hooks/globals": "off",
      "react-hooks/immutability": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
    },
  },
];
