# javascript-parser-service

<!-- 561-group-standards:badges:start -->
[![Red Cup Engineering](https://img.shields.io/badge/561%20Group-Red%20Cup%20Engineering-c0392b)](https://github.com/red-cup-engineering)
[![License: MIT](https://img.shields.io/badge/license-MIT-c0392b)](LICENSE)
[![Indigenous data: CARE](https://img.shields.io/badge/Indigenous%20data-CARE-4b6f44)](https://github.com/red-cup-engineering/.github/blob/main/GOVERNANCE.md)
[![Tips welcome](https://img.shields.io/badge/tips-welcome-d4a017)](https://github.com/561-group/.github/blob/main/TIPS.md)
<!-- 561-group-standards:badges:end -->

Parse JavaScript modules into a syntax tree and walk it, with no dependencies.

## Quickstart

Read JavaScript source as a module syntax tree with exact spans without executing the program. See the [runnable example](examples/quickstart.test.mjs).

Run `npm ci`, then `npm test` and `npm run test:consumer`.

## JSX

`parseJsx(text, options)` accepts JSX elements and fragments together with
JavaScript and returns a syntax tree with exact source offsets. JavaScript
expressions inside JSX participate in `walkJavaScript`. JSX text and quoted
attributes preserve their source spelling.

## TypeScript and TSX

`parseTypeScript(text, { jsx: true })` admits TSX. Omit `jsx` to read
TypeScript with angle-bracket assertions enabled. Both modes return a Program
with the original source offsets. The AST preserves type-only module
specifiers, external import assignments and `TSImportType` nodes separately
from runtime imports. `walkJavaScript` traverses both type and runtime nodes.

The supported grammar includes type aliases, interfaces, ordinary type
annotations, typed functions and arrows, common generic and compound types,
generic calls, index signatures, assertions, import type attributes, and JSX
tag type arguments. Class and interface heritage retain expression operands and
type arguments. Typed fields and methods, constructor parameter properties, and
common ambient declarations retain their type nodes.
Object types support computed members, accessor signatures, and call and
construct signatures with declarations of destructured parameters.
Mapped types, named tuple members, inferred type parameters, template literal
types, and return predicates preserve dependency-bearing type nodes. Enum
initializers participate in the same tree walk as other value expressions.
Namespace bodies, ambient module augmentations, and import and export assignments
remain traversable. The tree includes decorators on class declarations and
expressions, class index signatures, resource declarations including ambient
forms, deferred imports, and reference-bearing import attributes.
Syntax errors include a UTF-16 offset, one-based line and column, and diagnostic
detail. Malformed numeric literals and string escapes, and unterminated strings,
templates, regular expressions and block comments retain their TypeScript
diagnostic text and position. `javascriptParserFeatures.typedReferenceReading` identifies this
capability to package-reference consumers. The JavaScript lexical binding and
module evidence APIs keep their original JavaScript contracts.

## Module-reference sites

`./module-reference-sites` exports `readJavaScriptModuleRequestSites(program)`
for an already admitted Program. Frozen records carry the owning AST node,
request kind, literal specifier and UTF-16 literal start/end (null for computed
requests). Nodes are borrowed. Named `createRequire` factory aliases with const
same-source loaders use existing lexical binding identities. Other origins,
mutable methods, loader-provider properties and arbitrary alias propagation are
not inferred. This API performs no resolution, guarding policy or source edits.
Publication retains its own deferred/try-boundary policy; package fabrication
retains mapping validation and atomic relocation. Original parser entry points
are unchanged. The development version is a source prerequisite, not registry
issuance or activation evidence.

`./module-export-names` exports `readJavaScriptModuleExportNames(program)`: an immutable locally enumerable export-name set in source order and an explicit `hasStarExport` flag. Destructured declarations and exact ECMAScript exported names are retained. It does not resolve or execute star-export suppliers. Publisher and package module projection consume this common parser evidence rather than maintain duplicate syntax readers.
