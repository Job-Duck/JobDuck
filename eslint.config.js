import { readdirSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import reactHooks from "eslint-plugin-react-hooks";
import { importBoundaryRule } from "./scripts/lib/import-boundary-rule.js";

const SRC = "src";
const ADAPTERS = `${SRC}/adapters`;
const MCP = `${SRC}/mcp`;
const CLI = `${SRC}/cli`;
const DASHBOARD = `${SRC}/dashboard`;
const WEB = "web";
const SHARED_ADAPTER_FOLDERS = new Set(["common"]);
const REGISTRY = `${ADAPTERS}/registry`;
const STRUCTURE_RULE = "docs/architecture/STRUCTURE.md section 3";
const SOURCE_EXTENSIONS = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const ROOT = fileURLToPath(new URL(".", import.meta.url));

export const VENDOR_FOLDERS = readdirSync(new URL(`./${ADAPTERS}`, import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !SHARED_ADAPTER_FOLDERS.has(entry.name))
  .map((entry) => `${ADAPTERS}/${entry.name}`);

export const WEB_SCHEMA_IMPORTS = ["src/engine/profile/profile-fields", "src/engine/posting/fields", "src/engine/permissions/modes", "src/engine/cv/resume", "src/engine/profile/profile-skill-schema", "src/engine/applications/pending-reasons"];

/** @type {{ part: string, folder: string, forbidden: string[], allowed?: string[] }[]} */
export const IMPORT_BOUNDARIES = [
  { part: "engine/", folder: `${SRC}/engine`, forbidden: [ADAPTERS, MCP, CLI, DASHBOARD, WEB] },
  { part: "mcp/", folder: MCP, forbidden: [ADAPTERS, CLI, DASHBOARD, WEB] },
  { part: "dashboard/", folder: DASHBOARD, forbidden: [ADAPTERS, CLI, MCP, WEB] },
  { part: "adapters/", folder: ADAPTERS, forbidden: [CLI, MCP, DASHBOARD, WEB] },
  ...VENDOR_FOLDERS.map((vendor) => ({
    part: `${vendor}/`,
    folder: vendor,
    forbidden: [...VENDOR_FOLDERS.filter((other) => other !== vendor), REGISTRY],
  })),
  { part: "cli/", folder: CLI, forbidden: VENDOR_FOLDERS },
  { part: "web/", folder: WEB, forbidden: [SRC], allowed: WEB_SCHEMA_IMPORTS },
];

const importBoundaries = {
  files: IMPORT_BOUNDARIES.map(({ folder }) => `${folder}/**/*.${SOURCE_EXTENSIONS}`),
  plugins: { jobduck: { rules: { "import-boundaries": importBoundaryRule(IMPORT_BOUNDARIES, ROOT, STRUCTURE_RULE) } } },
  rules: { "jobduck/import-boundaries": "error" },
};

export default tseslint.config(
  {
    ignores: ["node_modules", "dist", "src/dashboard/public", "web/dist", "web/node_modules", "test-sites/public", ".claude"],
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
  importBoundaries,
);
