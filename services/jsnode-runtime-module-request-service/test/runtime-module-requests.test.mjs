import assert from "node:assert/strict";
import test from "node:test";
import { readJsnodeRuntimeModuleRequests } from "@red-cup-engineering/jsnode-runtime-module-request-service";

test("retains import and require evidence and leaves computed specifiers unresolved", () => {
  const source = `
    import "one";
    export * from "two";
    import("three");
    import(runtime);
    try {
      require("optional");
      const deferred = () => require("later");
    } catch (error) {
      require("required-after-failure");
    }
    try { require("still-required"); } finally { }
    require(somewhere);
  `;
  assert.deepEqual(readJsnodeRuntimeModuleRequests(source, "source.mjs"), [
    { kind: "import", specifier: "one" },
    { kind: "import", specifier: "two" },
    { kind: "dynamic-import", specifier: "three" },
    { kind: "dynamic-import", specifier: null },
    { kind: "require", specifier: "optional", guarded: true },
    { kind: "require", specifier: "later", guarded: false },
    { kind: "require", specifier: "required-after-failure", guarded: false },
    { kind: "require", specifier: "still-required", guarded: false },
    { kind: "require", specifier: null, guarded: false },
  ]);
});

test("retains syntax diagnostics and data-only JSON source admission", () => {
  const data = JSON.stringify({ text: 'require("spurious")' });
  assert.deepEqual(readJsnodeRuntimeModuleRequests(data, "data.json"), []);
  assert.throws(() => readJsnodeRuntimeModuleRequests("const value: string = 'x';", "source.ts"), /source\.ts: TypeScript and JSX/);
  assert.throws(() => readJsnodeRuntimeModuleRequests("const value = ;", "source.mjs"), {
    name: "SyntaxError", message: /^source\.mjs:1:\d+: /u,
  });
});
