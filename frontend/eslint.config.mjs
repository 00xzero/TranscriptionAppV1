import nextConfig from "eslint-config-next";

const config = [
  ...nextConfig,
  // Types only, which the config above parses as plain JavaScript.
  { ignores: ["**/*.d.mts"] },
  {
    // Downgrade new React 19 rules to warnings — pre-existing patterns,
    // not regressions from the Next.js 16 upgrade. Address in a follow-up.
    rules: {
      "react-hooks/refs": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/globals": "warn",
      "react-hooks/purity": "warn",
    },
  },
  {
    // core/ is pure domain logic: what needs a network, a framework or React
    // belongs in lib/ or infra/, and passes core/ plain values.
    files: ["core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          {
            group: [
              "@/infra/*", "@/lib/*", "@/app/*", "@/components/*",
              "next", "next/*", "react", "react/*", "react-dom", "react-dom/*",
              "inngest", "inngest/*", "@supabase/*",
            ],
            message: "core/ is pure: move this to lib/, or pass in what it needs.",
          },
          {
            regex: "^(\\.\\./)+(infra|lib|app|components)(/|$)",
            message: "core/ is pure: move this to lib/, or pass in what it needs.",
          },
        ],
      }],
    },
  },
  {
    // lib/hairline/kernel.js is vendored from @lucasmarkes/hairline, unchanged.
    ignores: ["node_modules/", ".next/", "lib/hairline/kernel.js"],
  },
];

export default config;
