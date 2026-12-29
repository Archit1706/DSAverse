import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  // `next lint` applied these implicitly. The script now calls eslint
  // directly (next lint is deprecated in Next 15 and gone in 16), so the
  // build output and dependencies have to be ignored here instead —
  // otherwise eslint walks .next and reports on bundled vendor chunks.
  {
    ignores: [
      ".next/**",
      ".next-*/**",
      "out/**",
      "build/**",
      "node_modules/**",
      "next-env.d.ts",
    ],
  },
  // ESLint only picks up .js, .mjs and .cjs by itself. Without this entry
  // nothing under components/ is linted.
  { files: ["**/*.jsx"] },
  ...compat.extends("next/core-web-vitals"),
];

export default eslintConfig;
