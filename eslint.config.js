import js from "@eslint/js";
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: ["node_modules", "dist", "src/dashboard/public", "web/dist", "web/node_modules", "test-sites/public", "integrations", ".claude"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { sonarjs },
    rules: {
      "sonarjs/no-duplicate-string": "error",
      "no-magic-numbers": [
        "error",
        { ignore: [-1, 0, 1, 2], ignoreArrayIndexes: true, ignoreDefaultValues: true },
      ],
    },
  },
  {
    files: ["web/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ["tests/**", "**/*.test.*"],
    rules: {
      "no-magic-numbers": "off",
      "sonarjs/no-duplicate-string": "off",
    },
  },
);
