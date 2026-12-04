import { dirname, relative, resolve, sep } from "node:path";

const MODULE_EXTENSION = /\.[cm]?[jt]sx?$/;

/** @typedef {{ part: string, folder: string, forbidden: string[], allowed?: string[] }} ImportBoundary */

const toPosix = (path) => path.split(sep).join("/");
const withoutExtension = (path) => path.replace(MODULE_EXTENSION, "");
const isInside = (path, folder) => path === folder || path.startsWith(`${folder}/`);

function stringLiteral(node) {
  return node?.type === "Literal" && typeof node.value === "string" ? node : undefined;
}

/**
 * @param {ImportBoundary[]} boundaries
 * @param {string} root
 * @param {string} reference
 */
export function importBoundaryRule(boundaries, root, reference) {
  return {
    meta: {
      type: "problem",
      docs: { description: `Refuse relative imports that resolve into a part another part must not import (${reference}).` },
      schema: [],
    },
    create(context) {
      const importer = toPosix(relative(root, context.filename));
      const applicable = boundaries.filter(({ folder }) => isInside(importer, folder));
      if (applicable.length === 0) return {};
      const importerFolder = dirname(context.filename);

      function check(source) {
        const literal = stringLiteral(source);
        if (literal === undefined || !literal.value.startsWith(".")) return;
        const target = withoutExtension(toPosix(relative(root, resolve(importerFolder, literal.value))));
        for (const { part, forbidden, allowed = [] } of applicable) {
          if (allowed.includes(target)) continue;
          const refused = forbidden.find((folder) => isInside(target, folder));
          if (refused !== undefined) context.report({ node: literal, message: `${part} must not import ${refused} (${reference}).` });
        }
      }

      return {
        ImportDeclaration: (node) => check(node.source),
        ExportNamedDeclaration: (node) => check(node.source),
        ExportAllDeclaration: (node) => check(node.source),
        ImportExpression: (node) => check(node.source),
        TSExternalModuleReference: (node) => check(node.expression),
        CallExpression(node) {
          if (node.callee.type === "Identifier" && node.callee.name === "require") check(node.arguments[0]);
        },
      };
    },
  };
}
