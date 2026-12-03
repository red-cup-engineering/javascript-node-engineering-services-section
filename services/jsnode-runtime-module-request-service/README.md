# Node.js runtime module requests

`readJsnodeRuntimeModuleRequests(source, fileName)` reads static imports,
reexports, dynamic imports, and direct `require` calls from authored JavaScript.
Each request carries its kind and literal specifier. Computed requests carry
`null`. A direct `require` inside a lexical `try` with a `catch` is marked
`guarded`. Nested function bodies establish their own boundary.

This service performs syntax observation. The materializer resolves requests
and decides which unresolved requests prevent receiving a release. The broader
JavaScript Node syntax service re-exports this exact reader.
