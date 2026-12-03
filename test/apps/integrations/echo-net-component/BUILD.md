# How the binaries in `files/node/` were made

The component is built from a Rust crate kept outside this repository, in the ports checkout under
`integration-fixtures/echo-net-component/` (the crate, its `wit/orivon-integration.wit` copy of
[`resources/wit/orivon-integration.wit`](../../../../resources/wit/orivon-integration.wit), `build.sh` and `transpile.mjs`).
Orivon depends on neither the Rust toolchain nor jco (Rule 8): only the output is committed.

```
OUT_DIR=<an empty directory> sh integration-fixtures/echo-net-component/build.sh
```

`build.sh` needs `RUSTUP_HOME` and `CARGO_HOME` (Rust with the `wasm32-wasip2` target) and `ORIVON_JCO_DIR` (the jco library, outside
every repository). It writes `echo-net-component.wasm` and `echo-net-component.p2/` into `OUT_DIR`. The imports the host answers
asynchronously are `ASYNC_IMPORTS` in [`wasi-p2/jco-output.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi-p2/jco-output.ts) of `@orivon/shim`, and its
`reactorTranspileCommand` names the same command. The component imports `wasi:sockets` through Rust's standard library, so the
browser serves it sockets only while its integration holds its network.

The glue is then minified with esbuild (`esbuild.transform(glue, { minify: true, format: 'esm' })`), which keeps it under the size
guard and leaves the lines the host reads (`unmarkedAsyncImports`, `glueRefusal`) as they are. The module and the core modules are
copied as they are.

Made with rustc 1.98.1, wit-bindgen 0.57.1 and jco-transpile 0.15.0.

| File | SHA-256 |
|---|---|
| `node/echo-net-component.wasm` | `3f40505e4b8240a0532e754fc3f7deac4a012ed1144b2f4ad45ae85663ad9805` |
| `node/echo-net-component.p2/echo-net-component.core.wasm` | `03aaec58e7740f569b65d942c792599f6d16c7088a11194ea26dc22b60698774` |
| `node/echo-net-component.p2/echo-net-component.core2.wasm` | `7f2a389ebc4e522ba01c1689731587f162226ec68bc8e232a176ca2842eea993` |
| `node/echo-net-component.p2/echo-net-component.core3.wasm` | `36c46ccd727bcd54ed09bde408169f8298c86b333583821771ddba957e967f3b` |
| `node/echo-net-component.p2/echo-net-component.js` (minified) | `e6af4ac9994d9bec9972d12da8d5477289289eaa812f0c073d75b611e4a2de32` |
| `standards/echo-logic-0-1.json` | `58e1411486182d629d824b44b523774ce2b4f78cdcb6ffd1ac874d0af8c22148` |
| `standards/echo-net-0-1.json` | `10c7c498118673cd4441cb8b3b9f3c45c6ceddf8d48ded185f824c3d1ff9ff28` |

`site.mjs` states the hash of the module and of the standards in the declarations from the bytes, so they cannot differ from the
files; a unit test (`src/main/integrations/tests/echo-net-site.test.ts`) checks the table above against them.
