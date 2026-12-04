import assert from "node:assert/strict";
import test from "node:test";
import { parseJavaScript, parseJsx, walkJavaScript } from "../src/javascript-parser.mjs";

test("JSX retains markup and traverses embedded JavaScript with exact offsets", () => {
  const source = `const view = <>
  <UI . Card path="literal&quote;" content={<p:item {...options}>{import("nested")}</p:item>} />
  raw // text
  <div>{/* real comment */}{...parts}</div>
</>;`;
  const program = parseJsx(source);
  const found = [];
  walkJavaScript(program, node => {
    if (node.type === "ImportExpression") found.push(node.source.value);
    if (node.type === "JSXAttribute") {
      const spelling = source.slice(node.start, node.end);
      assert.equal(spelling.trimEnd(), spelling);
    }
  });
  assert.deepEqual(found, ["nested"]);
  assert.deepEqual(program.comments.map(comment => comment.value), [" real comment "]);
  assert.equal(program.body[0].declarations[0].init.type, "JSXFragment");
  for (const part of program.tokens) {
    if (part.type === "template") continue;
    assert.equal(part.raw ?? String(part.value), source.slice(part.start, part.end));
  }
  for (let index = 1; index < program.tokens.length; index++) {
    assert.ok(program.tokens[index - 1].end <= program.tokens[index].start);
  }
});

test("JSX integrates with arrow lookahead, templates, regular expressions and grouping", () => {
  const source = `const pick = (n = i++ < 2 ? <i>unbalanced )</i> : <b/>) => n;
  const message = \`text \${<p>{/x/.test("y") ? <b /> : null}</p>}\`;
  const child = (<p/>).props;`;
  const result = parseJsx(source);
  const declarations = result.body.map(statement => statement.declarations[0]);
  assert.equal(declarations[0].init.type, "ArrowFunctionExpression");
  assert.equal(declarations[1].init.expressions[0].type, "JSXElement");
  assert.equal(declarations[2].init.object.parenthesized, true);
  assert.throws(() => parseJavaScript(source), SyntaxError);
});

test("JSX reports malformed tags, text and expression containers at source offsets", () => {
  for (const [source, pattern] of [
    ["<p></div>", /Mismatched JSX closing tag/u],
    ["<p>}", /Unexpected JSX text/u],
    ["<p>{...}</p>", /Expected a JSX expression/u],
    ["<p attr='missing>", /Unterminated JSX attribute/u],
    ["<p/>.props", /Expected/u],
  ]) {
    assert.throws(() => parseJsx(source), error =>
      error instanceof SyntaxError && pattern.test(error.message) && error.pos >= 0 && error.line === 1);
  }
});

test("ordinary JavaScript can distinguish grouping; its default tree remains unchanged", () => {
  const source = 'import "@red-cup-engineering/static"; require(("@red-cup-engineering/grouped"));';
  const read = options => parseJavaScript(source, options).body[1].expression.arguments[0];
  assert.equal(read().parenthesized, undefined);
  assert.equal(read({ markParenthesized: true }).parenthesized, true);
});

test("JavaScript lexical adornments retain validity and compatibility evidence", () => {
  for (const source of ["const n = 1__0;", "const n = 0b_1;", "const n = 1e_2;", 'const t = "\\u{0Q}";']) {
    assert.throws(() => parseJavaScript(source), SyntaxError);
  }
  assert.equal(parseJavaScript("const n = 0x1_f;").body[0].declarations[0].init.value, 31);
  assert.equal(parseJavaScript('const n = 0123; const s = "\\000";').tokens.filter(token => token.legacy).length, 2);
});
