import { readdirSync } from "node:fs";
import { URL } from "node:url";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import reactHooks from "eslint-plugin-react-hooks";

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
const MODULE_EXTENSION = "\\.[cm]?[jt]sx?";
const MAX_FOLDER_DEPTH = 8;

export const VENDOR_FOLDERS = readdirSync(new URL(`./${ADAPTERS}`, import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !SHARED_ADAPTER_FOLDERS.has(entry.name))
  .map((entry) => `${ADAPTERS}/${entry.name}`);

export const WEB_SCHEMA_IMPORTS = ["src/engine/profile/profile-fields", "src/engine/posting/fields"];

/** @type {{ part: string, folder: string, forbidden: string[], allowed?: string[] }[]} */
export const IMPORT_BOUNDARIES = [
  { part: "engine/", folder: `${SRC}/engine`, forbidden: [ADAPTERS, MCP, CLI, DASHBOARD, WEB] },
  { part: "mcp/", folder: MCP, forbidden: [ADAPTERS, CLI, DASHBOARD, WEB] },
  { part: "dashboard/", folder: DASHBOARD, forbidden: [ADAPTERS, CLI, MCP, WEB] },
  ...VENDOR_FOLDERS.map((vendor) => ({
    part: `${vendor}/`,
    folder: vendor,
    forbidden: [...VENDOR_FOLDERS.filter((other) => other !== vendor), REGISTRY],
  })),
  { part: "cli/", folder: CLI, forbidden: VENDOR_FOLDERS },
  { part: "web/", folder: WEB, forbidden: [SRC], allowed: WEB_SCHEMA_IMPORTS },
];

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function relativeTarget(folder, depth, target) {
  const from = folder.split("/");
  const to = target.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length && from[shared] === to[shared]) shared += 1;
  return `${"../".repeat(from.length - shared + depth)}${to.slice(shared).join("/")}`;
}

function targetRegex(specifier, target, allowed) {
  const exceptions = allowed
    .filter((path) => path.startsWith(`${target}/`))
    .map((path) => escapeRegex(path.slice(target.length + 1)));
  const inside = exceptions.length === 0 ? "/" : `/(?!(?:${exceptions.join("|")})(?:${MODULE_EXTENSION})?$)`;
  return `^${escapeRegex(specifier)}(?:$|${inside}|${MODULE_EXTENSION}$)`;
}

function boundaryBlocks({ part, folder, forbidden, allowed = [] }) {
  return Array.from({ length: MAX_FOLDER_DEPTH + 1 }, (_, depth) => ({
    files: [`${folder}/${"*/".repeat(depth)}*.${SOURCE_EXTENSIONS}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: forbidden.map((target) => ({
            regex: targetRegex(relativeTarget(folder, depth, target), target, allowed),
            caseSensitive: true,
            message: `${part} must not import ${target} (${STRUCTURE_RULE}).`,
          })),
        },
      ],
    },
  }));
}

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
  ...IMPORT_BOUNDARIES.flatMap(boundaryBlocks),
);
