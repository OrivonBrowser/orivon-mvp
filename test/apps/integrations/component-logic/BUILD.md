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
asynchronously are `ASYNC_IMPORTS` in [`wasi-p2/jco-output.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi-p2/jco-output.ts) of `@orivon/shim`, and its
`reactorTranspileCommand` names the same command.

The glue is then minified with esbuild (`esbuild.transform(glue, { minify: true, format: 'esm' })`), which keeps it under the size
guard and leaves the lines the host reads (`unmarkedAsyncImports`, `glueRefusal`) as they are. The module and the core modules are
copied as they are.

Made with rustc 1.98.1, wit-bindgen 0.57.1 and jco-transpile 0.15.0. The component answers `CALC_0_1@component-logic.eth` and, for `relay` alone,
`RELAY_0_1@component-logic.eth`.

| File | SHA-256 |
|---|---|
| `logic/component-logic.wasm` | `866c97f8be0dcc1f347efc38b35587b1df802efdf75bf58098f3f5743aa68482` |
| `logic/component-logic.p2/component-logic.core.wasm` | `69e35e96c63d214f058a272bb507c7ec5d6c5715b0f5731f1b062065894c04d4` |
| `logic/component-logic.p2/component-logic.core2.wasm` | `57fbbe13af36002d79ef91311f423b2fd1a840e581749fb446298d5480401403` |
| `logic/component-logic.p2/component-logic.core3.wasm` | `2f97c8a9234f3e71335fc075be97af18a32ff5680ef385518c2101f1f06207c8` |
| `logic/component-logic.p2/component-logic.js` (minified) | `94d4a3008d895c04d65c79987af64f260361494818a0fc2ce889a437c3981471` |
| `standards/calc-0-1.json` | `ebd77baa75f9b383ad910855b354fef18faff2b9eca02457a87b9ba9e3a77c43` |

The files of the `echo` option of `site.mjs` are written by hand, not built: `echo.html` and `echo.js` are the page that answers
`ECHO_0_1@component-logic.eth`, `echo-0-1.json` defines that code, and `relay-0-1.json` defines the code the component answers when it is
declared as a network node.

| File | SHA-256 |
|---|---|
| `echo.html` | `d5e1cee4dd82308c44080cf7bf89087ef58007746d9b10343774a7d12b0326d6` |
| `echo.js` | `23312adfd9021f5ddab8a622d592c5b6c246a956cd69a44ec5d5da1f9eb57d50` |
| `standards/echo-0-1.json` | `dfb423c7723f7b7c6ea47758e617b090cefb5b8f49c0272c209bd0f1e71bd4ef` |
| `standards/relay-0-1.json` | `239ba1f0aa1303a47c7f86d05c4723f08b654c4848b7c614978e016d682cafdf` |

`site.mjs` states the hash of the module and of the standard in the declarations from the bytes, so they cannot differ from the
files; a unit test (`src/main/integrations/tests/component-logic-site.test.ts`) checks the table above against them.
