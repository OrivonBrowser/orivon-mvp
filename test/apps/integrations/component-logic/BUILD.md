# How the binaries in `files/logic/` were made

The component is built from a Rust crate kept outside this repository, in the ports checkout under
`integration-fixtures/component-logic/` (the crate, its `wit/orivon-integration.wit` copy of
[`resources/wit/orivon-integration.wit`](../../../../resources/wit/orivon-integration.wit), `build.sh` and `transpile.mjs`).
Orivon depends on neither the Rust toolchain nor jco (Rule 8): only the output is committed.

```
OUT_DIR=<an empty directory> sh integration-fixtures/component-logic/build.sh
```

`build.sh` needs `RUSTUP_HOME` and `CARGO_HOME` (Rust with the `wasm32-wasip2` target) and `ORIVON_JCO_DIR` (the jco library, outside
every repository). It writes `component-logic.wasm` and `component-logic.p2/` into `OUT_DIR`. The imports the host answers
asynchronously are `ASYNC_IMPORTS` in [`src/shim/wasi-p2/jco-output.ts`](../../../../src/shim/wasi-p2/jco-output.ts), and its
`reactorTranspileCommand` names the same command.

The glue is then minified with esbuild (`esbuild.transform(glue, { minify: true, format: 'esm' })`), which keeps it under the size
guard and leaves the lines the host reads (`unmarkedAsyncImports`, `glueRefusal`) as they are. The module and the core modules are
copied as they are.

Made with rustc 1.98.1, wit-bindgen 0.57.1 and jco-transpile 0.15.0.

| File | SHA-256 |
|---|---|
| `logic/component-logic.wasm` | `530121312d8b0165500c267886d82f24ebb59f8a650ab42c025eb82f826ffcde` |
| `logic/component-logic.p2/component-logic.core.wasm` | `23c03f81e4fe981684acaa6427a53e79e1d9480867d8cf02a735404ffbf25a93` |
| `logic/component-logic.p2/component-logic.core2.wasm` | `57fbbe13af36002d79ef91311f423b2fd1a840e581749fb446298d5480401403` |
| `logic/component-logic.p2/component-logic.core3.wasm` | `2f97c8a9234f3e71335fc075be97af18a32ff5680ef385518c2101f1f06207c8` |
| `logic/component-logic.p2/component-logic.js` (minified) | `94d4a3008d895c04d65c79987af64f260361494818a0fc2ce889a437c3981471` |
| `standards/calc-0-1.json` | `ebd77baa75f9b383ad910855b354fef18faff2b9eca02457a87b9ba9e3a77c43` |

`site.mjs` states the hash of the module and of the standard in the declarations from the bytes, so they cannot differ from the
files; a unit test (`src/main/integrations/tests/component-logic-site.test.ts`) checks the table above against them.
