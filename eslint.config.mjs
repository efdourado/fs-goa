import { defineConfig, globalIgnores } from "eslint/config";
import eslint from "@eslint/js";
import next from "@next/eslint-plugin-next";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat["jsx-runtime"],
  reactHooks.configs.flat["recommended-latest"],
  jsxA11y.flatConfigs.recommended,
  next.configs["core-web-vitals"],
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
  },
  {
    // A failing assert prints its values with every getter followed, and a jsdom node leads to the whole window:
    // one such failure grew a test process past 9 GB and froze the machine. Compare yes/no instead:
    // `assert.equal(x.querySelector("dialog") === null, true)`.
    files: ["tests/**"],
    rules: {
      "no-restricted-syntax": ["error",
        { selector: "CallExpression[callee.object.name='assert'][callee.property.name=/[Ee]qual$/] > CallExpression[callee.property.name=/^(querySelector|closest|getElementById)$/]", message: "Don't hand a DOM node to assert: if it fails it prints the whole jsdom window (gigabytes). Compare a boolean, e.g. `node === null, true`." },
        { selector: "CallExpression[callee.object.name='assert'][callee.property.name=/[Ee]qual$/] > MemberExpression[property.name=/^(activeElement|parentElement|nextElementSibling|previousElementSibling|firstElementChild|lastElementChild)$/]", message: "Don't hand a DOM node to assert: if it fails it prints the whole jsdom window (gigabytes). Compare a boolean, e.g. `node === null, true`." },
        { selector: "CallExpression[callee.object.name='assert'][callee.property.name=/[Ee]qual$/] > ChainExpression > CallExpression[callee.property.name=/^(querySelector|closest|getElementById)$/]", message: "Don't hand a DOM node to assert: if it fails it prints the whole jsdom window (gigabytes). Compare a boolean, e.g. `node === null, true`." },
        { selector: "CallExpression[callee.object.name='assert'][callee.property.name=/[Ee]qual$/] > ChainExpression > MemberExpression[property.name=/^(activeElement|parentElement|nextElementSibling|previousElementSibling|firstElementChild|lastElementChild)$/]", message: "Don't hand a DOM node to assert: if it fails it prints the whole jsdom window (gigabytes). Compare a boolean, e.g. `node === null, true`." },
      ],
    },
  },
]);

export default eslintConfig;
