import assert from "node:assert/strict";
import test from "node:test";
import { parseJavaScript, parseJsx, parseTypeScript, walkJavaScript } from "../src/javascript-parser.mjs";

test("TypeScript module forms preserve the request kind and exact UTF-16 source spans", () => {
  const source = `// 🛰
    import type { Contract as Key } from "schema";
    import type Default from 'default';
    import { type Nested, type as value } from "mixed";
    import type * as Names from "names";
    import Legacy = require("legacy");
    export import Other = require('other');
    export { type Tool as API } from "api";
    export type * as all from "more";
    export type Holder<T = typeof import("types").Module> = import('holder').Export<T>;`;
  const program = parseTypeScript(source);
  const modules = [];
  walkJavaScript(program, node => {
    if (node.source) {
      const { start, end, value } = node.source;
      modules.push([node.type, value]);
      assert.equal(source.slice(start, end), node.source.raw);
      assert.equal(start, source.indexOf(node.source.raw));
    }
  });
  assert.deepEqual(modules, [
    ["ImportDeclaration", "schema"], ["ImportDeclaration", "default"],
    ["ImportDeclaration", "mixed"], ["ImportDeclaration", "names"],
    ["TSImportEqualsDeclaration", "legacy"], ["TSImportEqualsDeclaration", "other"],
    ["ExportNamedDeclaration", "api"], ["ExportAllDeclaration", "more"],
    ["TSImportType", "types"], ["TSImportType", "holder"],
  ]);
  assert.equal(program.body[0].importKind, "type");
  assert.equal(program.body[2].specifiers[0].importKind, "type");
  assert.equal(program.body[2].specifiers[1].importKind, undefined);
  assert.equal(program.body[6].specifiers[0].exportKind, "type");
  assert.equal(program.body[7].exportKind, "type");
});

test("types nest across scanner shift tokens without consuming expression operators", () => {
  const source = `interface Store<T = import("default").T> extends Base<T> {
    readonly values?: Map<string, Array<T>>;
    get<S>(name: S): import("result").Result<S>;
  }
  type Select<T> = T extends string ? keyof import("branch").A : [number, boolean?];
  type FunctionType = (key: import("args").K) => typeof import("return").Value;
  function work<T>(data: T, ...extras: T[]): T {
    const value: Wrapper<Wrapper<T>>=read<T>(data);
    const maybe = helpers.resolve?.<T>("request");
    const constructor = new Maker<Wrapper<T>>("value");
    const typed = read<import("access").Lookup> as T;
    if (1 < 2) return value! as T;
    return data satisfies T;
  }`;
  const program = parseTypeScript(source);
  const [, conditional, signature, declaration] = program.body;
  assert.equal(conditional.typeAnnotation.type, "TSConditionalType");
  assert.equal(signature.typeAnnotation.type, "TSFunctionType");
  assert.equal(declaration.returnType.type, "TSTypeAnnotation");
  const tokens = program.tokens.filter(token => token.value === ">" || token.value === ">>" || token.value === "=>");
  for (const token of tokens) assert.equal(source.slice(token.start, token.end), token.value);
  assert.equal(tokens.filter(token => token.value === ">>").length, 0);
  const [, maybe, constructor, typed, compare, assertion] = declaration.body.body;
  assert.equal(maybe.declarations[0].init.expression.typeArguments.length, 1);
  assert.equal(constructor.declarations[0].init.type, "NewExpression");
  assert.equal(typed.declarations[0].init.expression.type, "TSInstantiationExpression");
  assert.equal(compare.test.operator, "<");
  assert.equal(compare.consequent.argument.expression.type, "TSNonNullExpression");
  assert.equal(assertion.argument.type, "TSSatisfiesExpression");
  assert.equal(parseTypeScript("const v = a >> 1;").body[0].declarations[0].init.operator, ">>");
  assert.equal(parseTypeScript("const v = <A>B;").body[0].declarations[0].init.type, "TSTypeAssertion");
});

test("typed JSX arrows preserve JSX ambiguity and speculative lexical state", () => {
  const source = `const view = <T, /* hint */>(items: T[]): JSX.Element =>
    <T title="label">{items.map((item: T) => <p>{import("items")}</p>)}</T>;`;
  const program = parseTypeScript(source, { jsx: true });
  assert.deepEqual(program.comments.map(comment => comment.value), [" hint "]);
  const visited = [];
  walkJavaScript(program, node => visited.push(node.type));
  assert.equal(visited.filter(type => type === "ArrowFunctionExpression").length, 2);
  assert.equal(visited.filter(type => type === "JSXElement").length, 2);
  assert.equal(visited.filter(type => type === "ImportExpression").length, 1);
  assert.throws(() => parseTypeScript("const v = <T>(x: T) => x;", { jsx: true }), SyntaxError);
  assert.throws(() => parseJsx(source), SyntaxError);
  assert.throws(() => parseJavaScript("const value: string = 'types';"), SyntaxError);
});

test("typed JSX tags and import type attributes share the source scanner", () => {
  const text = `interface Names { readonly [name: string]: import("data", { with: { type: "json" } }).M }
    const View = <Data<import("carrier").Model<Row>>> {/* saved */}
      <Detail<Record<Row>> value={import("rows")}/>
    </Data>;`;
  const program = parseTypeScript(text, { jsx: true });
  assert.deepEqual(program.comments.map(comment => comment.value), [" saved "]);
  const entry = program.body[0].body.members[0];
  assert.equal(entry.type, "TSIndexSignature");
  assert.equal(entry.readonly, true);
  assert.deepEqual(entry.annotation.typeAnnotation.options.attributeClause.attributes.map(a => [a.key.name, a.value.value]), [["type", "json"]]);
  const tags = [], sites = [];
  walkJavaScript(program, node => {
    if (node.type === "JSXOpeningElement") tags.push([node.name.name, node.typeArguments.length]);
    if (node.source) sites.push(node.source.value);
  });
  assert.deepEqual(tags, [["Data", 1], ["Detail", 1]]);
  assert.deepEqual(sites, ["data", "carrier", "rows"]);
  assert(program.tokens.every((token, index) => index === 0 || token.start >= program.tokens[index - 1].end));
  assert.throws(() => parseJsx(text), SyntaxError);
});

test("utility type syntax retains dependencies in substitutions, keys and tuple members", () => {
  const text = [
    'type Members<in out Model extends object> = {',
    '  +readonly [Key in keyof import("keys").Table as `route-${Key}`]-?: Model[Key];',
    '};',
    'type Payload = [head: import("head").Type, tail?: typeof import("tail").Value, ...rest: number[]];',
    'type Value<T> = T extends infer V extends import("constraint").Value ? V : import(`fallback`).Value;',
    'type Label<T> = `label-${import("template").Name<T>}`;',
    'const read = <const T,>(value: T) => <p>{value}</p>;',
  ].join("\n");
  const program = parseTypeScript(text, { jsx: true });
  const [members, tuple, conditional, label, declaration] = program.body;
  assert.deepEqual(members.typeParameters[0].modifiers, ["in", "out"]);
  assert.equal(members.typeAnnotation.type, "TSMappedType");
  assert.equal(members.typeAnnotation.readonly, "+");
  assert.equal(members.typeAnnotation.optional, "-");
  assert.equal(members.typeAnnotation.nameType.type, "TSTemplateLiteralType");
  assert.deepEqual(tuple.typeAnnotation.elementTypes.map(({ name, optional, rest }) => [name.name, optional, rest]), [
    ["head", false, false], ["tail", true, false], ["rest", false, true],
  ]);
  assert.equal(conditional.typeAnnotation.extendsType.type, "TSInferType");
  assert.equal(label.typeAnnotation.types[0].type, "TSImportType");
  assert.deepEqual(declaration.declarations[0].init.typeParameters[0].modifiers, ["const"]);
  const requests = [];
  walkJavaScript(program, node => {
    if (node.type === "TSImportType") requests.push(text.slice(node.source.start, node.source.end));
  });
  assert.deepEqual(requests, ['"keys"', '"head"', '"tail"', '"constraint"', '`fallback`', '"template"']);
});

test("typed class members, heritage and ambient signatures retain source references", () => {
  const text = `export declare function read<T>(value: import("value").Input): typeof import("output").read;
    export declare const route: import("route").Value;
    export default abstract class Reader<T> extends Base<import("base").Type<T>> implements Mapper<import("mapper").Type<T>> {
      static { load("setup"); }
      private readonly data!: import("data").Type;
      constructor(public readonly options: import("options").Type) {}
      abstract render<Q>(view: Q): import("render").Type<Q>;
      retry?(args: import("retry").Args): T
      update<V>(value: V): T { return load<import("load").Type<V>>("runtime"); }
    }
    const holder = { handle<U>(input: import("handler").Type<U>): U { return input; } };`;
  const program = parseTypeScript(text);
  const [fn, variable, declaration] = program.body;
  assert.equal(fn.declaration.type, "TSFunctionSignatureDeclaration");
  assert.equal(fn.declaration.declare, true);
  assert.equal(variable.declaration.declare, true);
  const cls = declaration.declaration;
  assert.equal(cls.abstract, true);
  assert.equal(cls.superTypeArguments[0].source.value, "base");
  assert.equal(cls.implements[0].typeArguments[0].source.value, "mapper");
  const [staticBlock, field, constructor, render, retry, method] = cls.body.body;
  assert.equal(staticBlock.type, "StaticBlock");
  assert.equal(field.definite, true);
  assert.deepEqual(field.modifiers, ["private", "readonly"]);
  assert.equal(constructor.value.params[0].type, "TSParameterProperty");
  assert.deepEqual(constructor.value.params[0].modifiers, ["public", "readonly"]);
  assert.equal(render.value.type, "TSMethodSignatureFunction");
  assert.equal(retry.optional, true);
  assert.equal(method.value.body.type, "BlockStatement");
  const sources = [];
  walkJavaScript(program, node => {
    if (node.type === "TSImportType") sources.push(node.source.value);
  });
  assert.deepEqual(sources, ["value", "output", "route", "base", "mapper", "data", "options", "render", "retry", "load", "handler"]);
});

test("enums and return predicates preserve initializer and annotation evidence", () => {
  const source = `export const enum State { Open, Method = require("states"), }
    declare function assert(this: import("receiver").Cell, value: unknown): asserts value is import("shape").Value;
    declare function expect(value: unknown): asserts value;
    type Guard = (value: unknown) => value is import("guard").Input;
    interface StateGuard { check(this: Guard): this is import("self").State; }
    const validate = (value: unknown): value is import("validation").State => Boolean(value);`;
  const program = parseTypeScript(source);
  const [enumeration, assertion, guard, alias, iface, arrow] = program.body;
  assert.equal(enumeration.declaration.type, "TSEnumDeclaration");
  assert.equal(enumeration.declaration.const, true);
  assert.equal(enumeration.declaration.members[1].initializer.callee.name, "require");
  assert.equal(assertion.params[0].name, "this");
  assert.equal(assertion.returnType.typeAnnotation.asserts, true);
  assert.equal(assertion.returnType.typeAnnotation.typeAnnotation.source.value, "shape");
  assert.equal(guard.returnType.typeAnnotation.typeAnnotation, null);
  assert.equal(alias.typeAnnotation.returnType.parameterName.name, "value");
  assert.equal(iface.body.members[0].annotation.typeAnnotation.parameterName.name, "this");
  assert.equal(arrow.declarations[0].init.returnType.typeAnnotation.typeAnnotation.source.value, "validation");
});

test("module declarations separate package requests from names and internal aliases", () => {
  const source = `declare module "ambient" {
      import type { Shape } from "types";
      export function build(): import("output").Shape;
    }
    namespace Samples.Nested {
      export import Factory = require("factory");
      export import Alias = Factory.Named;
    }
    declare global { interface Root { value: import("root").Value; } }
    export as namespace API;
    export = require("implementation");`;
  const program = parseTypeScript(source);
  const [ambient, namespace, global, exportName, assignment] = program.body;
  assert.equal(ambient.declare, true);
  assert.equal(ambient.id.value, "ambient");
  assert.equal(ambient.body.type, "TSModuleBlock");
  assert.equal(namespace.id.right.name, "Nested");
  assert.equal(namespace.body.body[0].declaration.source.value, "factory");
  assert.equal(namespace.body.body[1].declaration.source, null);
  assert.equal(namespace.body.body[1].declaration.moduleReference.right.name, "Named");
  assert.equal(global.id, null);
  assert.equal(global.kind, "global");
  assert.equal(exportName.type, "TSNamespaceExportDeclaration");
  assert.equal(exportName.name.name, "API");
  assert.equal(assignment.type, "TSExportAssignment");
  assert.equal(assignment.expression.arguments[0].value, "implementation");
  const evidence = [];
  walkJavaScript(program, node => {
    if (node.source) evidence.push(source.slice(node.source.start, node.source.end));
  });
  assert.deepEqual(evidence, ['"types"', '"output"', '"factory"', '"root"']);
});

test("computed object type members and construct signatures retain their nested requests", () => {
  const text = `declare type Compare = -1 | 0 | 1;
    interface Sender {
      [Symbol.iterator](): import("iterator").State;
      get [Symbol.toStringTag](): import("tag").Value;
      set message(data: import("setter").Message);
      (args: import("caller").Input): import("caller").Output;
      new<T extends import("constraints").Args>(args: T): import("constructor").Value;
    }
    type Factory = abstract new ({ command }: import("command").Input) => import("factory").Output;`;
  const program = parseTypeScript(text);
  const [numeric, iface, factory] = program.body;
  assert.equal(numeric.declare, true);
  assert.equal(numeric.typeAnnotation.types[0].literal.operator, "-");
  const [iterator, getter, setter, callable, constructor] = iface.body.members;
  assert.equal(iterator.computed, true);
  assert.equal(iterator.key.type, "MemberExpression");
  assert.equal(getter.kind, "get");
  assert.equal(setter.kind, "set");
  assert.equal(callable.type, "TSCallSignature");
  assert.equal(constructor.type, "TSConstructSignature");
  assert.equal(factory.typeAnnotation.type, "TSConstructorType");
  assert.equal(factory.typeAnnotation.abstract, true);
  assert.equal(factory.typeAnnotation.params[0].name.type, "ObjectPattern");
  const evidence = [];
  walkJavaScript(program, node => {
    if (node.type === "TSImportType") evidence.push(node.source.value);
  });
  assert.deepEqual(evidence, ["iterator", "tag", "setter", "caller", "caller", "constraints", "constructor", "command", "factory"]);
});

test("decorators, class index signatures and assigned assertions retain evidence", () => {
  const source = `
    @require("class")
    export default @require("export") abstract class Service {
      readonly [key: string]: import("index").Entry;
      @require("method")
      [require("key")](@require("parameter") ...data: import("arguments").Input[]) {}
    }
    (registry.item as import("entry").Entry) = require("value");
    registry.item! = require("updated");
  `;
  const program = parseTypeScript(source);
  const [exported, assignment, update] = program.body;
  assert.equal(exported.declaration.decorators.length, 2);
  assert.equal(exported.declaration.body.body[0].type, "TSIndexSignature");
  assert.equal(exported.declaration.body.body[1].value.params[0].decorators.length, 1);
  assert.equal(assignment.expression.left.type, "TSAsExpression");
  assert.equal(update.expression.left.type, "TSNonNullExpression");
  const evidence = [];
  walkJavaScript(program, node => {
    if (node.type === "TSImportType") evidence.push(node.source.value);
    if (node.type === "CallExpression") evidence.push(node.arguments[0].value);
  });
  assert.deepEqual(evidence.sort(), ["arguments", "class", "entry", "export", "index", "key", "method", "parameter", "updated", "value"]);
});

test("typed variable, resource, declaration and import forms preserve their reference nodes", () => {
  const source = `
    using resource = require("resource");
    await using connection = require("connection");
    for await (await using resource of import("collection")) {}
    for (using of resources) {}
    let pending!: import("pending").Entry;
    try {} catch (failure: import("failure").Error) {}
    export default interface Service { property; missing?; method(); new(); }
    type Mapped = { [Key in Keys]: Value; field: import("field").T };
    import Bridge = require(\`bridge\`);
    type Indirect = import(Left | import("inner").Right, { with: { type: require("attribute") } }).Entry;
    const loaded = import<import("parameter").T>("dynamic", options, require("extra"));
    const empty = import();
  `;
  const program = parseTypeScript(source);
  const [resource, connection, loop, usingOf, pending, guarded, exported, mapped] = program.body;
  assert.equal(resource.kind, "using");
  assert.equal(connection.kind, "await using");
  assert.equal(loop.left.kind, "await using");
  assert.equal(usingOf.left.name, "using");
  assert.equal(pending.declarations[0].definite, true);
  assert.equal(guarded.handler.param.typeAnnotation.type, "TSTypeAnnotation");
  assert.equal(exported.declaration.type, "TSInterfaceDeclaration");
  assert.equal(mapped.typeAnnotation.members[0].key.name, "field");
  const references = [];
  walkJavaScript(program, node => {
    if (node.source?.type === "Literal") references.push(node.source.value);
    if (node.source?.type === "TemplateLiteral") references.push(node.source.quasis[0].value.cooked);
    if (node.type === "CallExpression") references.push(node.arguments[0].value);
  });
  assert.deepEqual(references.sort(), [
    "attribute", "bridge", "collection", "connection", "dynamic", "extra", "failure",
    "field", "inner", "parameter", "pending", "resource",
  ]);
});

test("deferred imports and legacy type syntax preserve literal dependency evidence", () => {
  const source = `
    import defer * as lazy from "lazy";
    import defer from "ordinary";
    import type from = require("alias");
    type Callback<> = function(!import("input").T, ?): import("output").T?;
    interface Shape { build(option = require("default")): Container<>; }
    let left = require("left"),
      right = require("right");
  `;
  const program = parseTypeScript(source);
  assert.equal(program.body[0].phase, "defer");
  assert.equal(program.body[1].phase, undefined);
  assert.equal(program.body[2].id.name, "from");
  assert.equal(program.body[3].typeAnnotation.params[1].typeAnnotation.type, "TSUnknownType");
  assert.equal(program.body[3].typeAnnotation.returnType.typeAnnotation.type, "TSNullableType");
  assert.equal(program.body[5].declarations.length, 2);
  const references = [];
  walkJavaScript(program, node => {
    if (node.source) references.push(node.source.value);
    if (node.type === "CallExpression") references.push(node.arguments[0].value);
  });
  assert.deepEqual(references, ["lazy", "ordinary", "alias", "input", "output", "default", "left", "right"]);
});

test("typed source reports legacy numeric and string escapes at the original token position", () => {
  for (const [source, column, detail] of [
    ["const value = 012;", 15, "Octal literals are not allowed. Use the syntax '0o12'."],
    ["const value = 08;", 15, "Decimals with leading zeros are not allowed."],
    ["const value = 0_0;", 16, "Numeric separators are not allowed here."],
    [String.raw`const value = "\141";`, 16, String.raw`Octal escape sequences are not allowed. Use the syntax '\x61'.`],
    [String.raw`const value = "\8";`, 16, String.raw`Escape sequence '\8' is not allowed.`],
  ]) {
    assert.throws(() => parseTypeScript(source), { name: "SyntaxError", detail, line: 1, column });
  }
});

test("heritage expressions preserve type arguments, reference calls and source spans", () => {
  const source = `interface Item extends Base.Model<T>,
    mixin<import("argument").T>(require("factory")).View<import("view").T>, {}
    interface Value extends { field: require("object") } {}
    class Model implements Registry[require("entry")], {}`;
  const [item, value, model] = parseTypeScript(source).body;
  assert.equal(item.heritage[0].expression.type, "TSQualifiedName");
  assert.equal(item.heritage[1].expression.object.type, "CallExpression");
  assert.equal(item.heritage[1].typeArguments[0].source.value, "view");
  assert.equal(value.heritage[0].expression.type, "ObjectExpression");
  assert.equal(model.implements[0].expression.type, "MemberExpression");
  assert.deepEqual(model.body.body, []);
  const references = [];
  walkJavaScript(item, node => {
    if (node.type === "Literal") references.push(source.slice(node.start, node.end));
  });
  assert.deepEqual(references, ['"factory"', '"argument"', '"view"']);
});

test("unterminated TypeScript literals retain precise diagnostic positions", () => {
  for (const [source, pos, detail] of [
    ['const text = "🛰', 16, "Unterminated string literal."],
    ['const text = "🛰\r\n', 16, "Unterminated string literal."],
    ['const text = "🛰\\', 17, "Unexpected end of text."],
    ['const text = `a ${1}🛰', 22, "Unterminated template literal."],
    ['const pattern = /🛰', 16, "Unterminated regular expression literal."],
  ]) {
    assert.throws(() => parseTypeScript(source), { code: "ERR_TYPED_LITERAL", pos, detail });
  }
});

test("TypeScript number diagnostics distinguish malformed digits, separators and bigints", () => {
  const prefix = "const number = ";
  for (const [literal, offset, detail] of [
    ["0b2", 2, "Binary digit expected."],
    ["0o8", 2, "Octal digit expected."],
    ["0xg", 2, "Hexadecimal digit expected."],
    ["1e+", 3, "Digit expected."],
    ["0x_1", 2, "Numeric separators are not allowed here."],
    ["1_;", 1, "Numeric separators are not allowed here."],
    ["1__2", 2, "Multiple consecutive numeric separators are not permitted."],
    ["1.0n", 0, "A bigint literal must be an integer."],
    ["1e3n", 0, "A bigint literal cannot use exponential notation."],
    ["1.2name", 3, "An identifier or keyword cannot immediately follow a numeric literal."],
    ["123name", 4, "An identifier or keyword cannot immediately follow a numeric literal."],
    ["-012", 0, "Octal literals are not allowed. Use the syntax '-0o12'."],
  ]) {
    assert.throws(() => parseTypeScript(prefix + literal), { code: "ERR_TYPED_LITERAL", pos: prefix.length + offset, detail });
  }
  const valid = parseTypeScript("const numbers = [0b1_0, 0xAA_BB, 1_000.1_0, 1e1_0, 1_000n];");
  assert.deepEqual(valid.body[0].declarations[0].init.elements.map(node => node.value), [2, 43707, 1000.1, 1e10, 1000n]);
});

test("typed strings diagnose malformed escapes and retain exact valid values", () => {
  const prefix = 'const text = "';
  for (const [escape, offset, detail] of [
    [String.raw`\x0"`, 3, "Hexadecimal digit expected."],
    [String.raw`\u12"`, 4, "Hexadecimal digit expected."],
    [String.raw`\u{}"`, 3, "Hexadecimal digit expected."],
    [String.raw`\u{3G}"`, 4, "Unterminated Unicode escape sequence."],
    [String.raw`\u{10`, 5, "Unexpected end of text."],
    [String.raw`\u{110000}"`, 3, "An extended Unicode escape value must be between 0x0 and 0x10FFFF inclusive."],
  ]) {
    assert.throws(() => parseTypeScript(prefix + escape), { code: "ERR_TYPED_LITERAL", pos: prefix.length + offset, detail });
  }
  const source = String.raw`const text = "\x41\u0042\u{1F6F0}";`;
  assert.equal(parseTypeScript(source).body[0].declarations[0].init.value, "AB🛰");
  const comment = "const text = /* 🛰\r\n";
  assert.throws(() => parseTypeScript(comment), { code: "ERR_TYPED_COMMENT", pos: comment.length, line: 2, column: 1, detail: "'*/' expected." });
});

test("class expressions and ambient resources expose their decorators, initializers and types", () => {
  const source = `const Service = @register(require("decorator")) abstract class {
    declare name: import("field").T;
  };
  declare using resource: import("type").Resource;
  declare await using other = require("initializer");`;
  const [service, resource, other] = parseTypeScript(source).body;
  const cls = service.declarations[0].init;
  assert.equal(cls.type, "ClassExpression");
  assert.equal(cls.abstract, true);
  assert.match(source.slice(cls.start, cls.end), /^@register/u);
  assert.equal(cls.decorators[0].expression.arguments[0].arguments[0].value, "decorator");
  assert.equal(resource.declare, true);
  assert.equal(resource.kind, "using");
  assert.equal(other.declare, true);
  assert.equal(other.kind, "await using");
});

test("TypeScript refuses incomplete declarations and unsupported grammar for compatibility", () => {
  for (const source of [
    "type Broken = Box<;",
    "const name: = 'text';",
    "interface Broken { field: }",
    "import Broken = require();",
    "type Missing = import().Member;",
    "@decorator interface Broken {}",
    'namespace Broken { export import Alias = Old.default; }',
    'declare global interface Bad {}',
    'export as namespace;',
    'function bad(this: Type = current): Type;',

    "enum Broken { One =, Two }",
    "const invalid = enum();",
    "class Broken { constructor(private this: string) {} }",
    "function broken(x: unknown): asserts x is ;",
    "type Broken = this<string>;",
    "type Broken = +1;",
    "class Broken { get payload!: unknown; }",
    "interface Broken { get field?(): unknown; }",
    'const x = new import("example");',
    'type Broken = abstract new ({ new }: Props) => Props;',
    "type Mapped = { [K keyof Keys]: Keys[K] };",
    "type Mapped = { [K in Keys]+: Keys[K] };",
    "interface Modifier<in\nT> {}",
    "interface Modifier<const const T> {}",
    "interface Modifier<in out extends Constraint> {}",
    "interface Modifier<private extends Constraint> {}",
    "declare function default(value: string): void;",
    "class Broken { constructor?(value: string) {} }",
    "class Broken extends Base implements default {}",
    "const ambiguous = value < <Generic<Foo>> (input);",
    "const ambiguous = value < Generic < Foo > as > input;",
    'interface\nThing { field: import("schema").Value; }',
    'type Imported = import("schema").Value\n<T>;',
    'import type { default } from "schema";',
    'type Imported = import("schema", { with: { type: "json" } },).Value;',
  ]) {
    assert.throws(() => parseTypeScript(source), (error) => error instanceof SyntaxError && Number.isInteger(error.pos), source);
  }
});
