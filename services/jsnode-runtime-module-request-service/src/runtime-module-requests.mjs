import { walkJavaScript } from "@red-cup-engineering/javascript-parser-service";
import { admittedProgram } from "./source-program.mjs";

function literalSpecifier(node) {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

function isRequireCall(node) {
  return node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments.length > 0;
}

const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** Read runtime-module edges with the same lexical try/catch qualification
 * used by release materialization. Function bodies intentionally leave an
 * enclosing try boundary because they execute later. */
export function readJsnodeRuntimeModuleRequests(text, fileName) {
  const program = admittedProgram(text, fileName);
  const requests = [];
  const visit = (node, guarded) => {
    if ((node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && node.source) {
      requests.push(Object.freeze({ kind: "import", specifier: node.source.value }));
    } else if (node.type === "ImportExpression") {
      requests.push(Object.freeze({ kind: "dynamic-import", specifier: literalSpecifier(node.source) }));
    } else if (isRequireCall(node)) {
      requests.push(Object.freeze({ kind: "require", specifier: literalSpecifier(node.arguments[0]), guarded }));
    }
    const crossesFunction = FUNCTION_TYPES.has(node.type);
    walkJavaScript(node, (child) => {
      if (child === node) return true;
      const insideTry = node.type === "TryStatement" && child === node.block && node.handler !== null;
      visit(child, !crossesFunction && (guarded || insideTry));
      return false;
    });
  };
  for (const statement of program.body) visit(statement, false);
  return Object.freeze(requests);
}
