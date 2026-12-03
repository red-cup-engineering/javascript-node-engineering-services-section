import { parseJavaScript, walkJavaScript } from "@red-cup-engineering/javascript-parser-service";

export function languageOf(fileName) {
  if (/\.json$/iu.test(fileName)) return "json";
  return "js";
}

export function requireFileName(fileName) {
  if (typeof fileName !== "string" || fileName === "") throw new TypeError("file name must be a non-empty string");
}

function withFileName(error, fileName) {
  if (!(error instanceof SyntaxError) || error.line === undefined) return error;
  const located = new SyntaxError(`${fileName}:${error.line}:${error.column}: ${error.message.replace(/ \(\d+:\d+\)$/u, "")}`);
  located.pos = error.pos;
  located.line = error.line;
  located.column = error.column;
  return located;
}

/** Parse JavaScript (or, for a `.json` name, one JSON value) into an ESTree tree. */
export function admittedProgram(text, fileName) {
  if (typeof text !== "string") throw new TypeError("source text must be a string");
  requireFileName(fileName);
  if (/\.(?:[cm]?tsx?|jsx)$/iu.test(fileName)) throw new SyntaxError(`${fileName}: TypeScript and JSX are not JavaScript; the house parses JavaScript only`);
  try {
    if (languageOf(fileName) === "json") {
      JSON.parse(text);
      const wrapped = parseJavaScript(`(${text})`, { sourceType: "script" });
      const shift = (node) => { node.start = Math.max(0, node.start - 1); node.end = Math.min(text.length, node.end - 1); };
      walkJavaScript(wrapped, (node) => { shift(node); });
      for (const token of wrapped.tokens) shift(token);
      wrapped.tokens = wrapped.tokens.slice(1, -1);
      wrapped.start = 0;
      wrapped.end = text.length;
      return wrapped;
    }
    return parseJavaScript(text);
  } catch (error) {
    if (error instanceof SyntaxError && error.line === undefined && languageOf(fileName) === "json") {
      const located = new SyntaxError(`${fileName}: ${error.message}`);
      throw located;
    }
    throw withFileName(error, fileName);
  }
}
