# How the binaries in `files/logic/` were made

The component is built from a Rust crate kept outside this repository, in the ports checkout under
`integration-fixtures/component-background/` (the crate, its `wit/orivon-integration.wit` copy of
[`resources/wit/orivon-integration.wit`](../../../../resources/wit/orivon-integration.wit), `build.sh` and `transpile.mjs`).
Orivon depends on neither the Rust toolchain nor jco (Rule 8): only the output is committed.

```
OUT_DIR=<an empty directory> sh integration-fixtures/component-background/build.sh
```

`build.sh` needs `RUSTUP_HOME` and `CARGO_HOME` (Rust with the `wasm32-wasip2` target) and `ORIVON_JCO_DIR` (the jco library, outside
every repository). It writes `component-background.wasm` and `component-background.p2/` into `OUT_DIR`. The component is built against the
world `integration-with-background`, and `transpile.mjs` names `orivon:integration/background#run` beside `provider#call` among the exports the
browser suspends through JSPI.

The glue is then minified with esbuild (`esbuild.transform(glue, { minify: true, format: 'esm' })`). The module and the core modules are
copied as they are.

Made with rustc 1.98.1, wit-bindgen 0.57.1 and jco-transpile 0.15.0. The component answers `TICK_0_1@component-background.eth`.

| File | SHA-256 |
|---|---|
| `logic/component-background.wasm` | `c5a5164a055de935883f3eb9b1d18d1d4710b84359f6ecd666db82fbfbf55a47` |
| `logic/component-background.p2/component-background.core.wasm` | `e8247f32f201e7d8c9fe3d16d39a22a3272b51bca0c9038f77b6b0c7f4514669` |
| `logic/component-background.p2/component-background.core2.wasm` | `e996019bc87aa0bcb2979bc7ec91f0bb92afc3e670a81eefb46f608f2d6147e0` |
| `logic/component-background.p2/component-background.core3.wasm` | `a26965b77762a97d6cea606bfa29f393a27a378bb60fae97b577af74a1205686` |
| `logic/component-background.p2/component-background.js` (minified) | `c84a59f9e3a9ccc5e58c304d62fc29990ec85efdbba4e0e068be67680e83bc9d` |
| `standards/tick-0-1.json` | `139789e024fecc9e1be6863c2041fd03c0164e8320f64def4ce2a3d899977d5b` |

`site.mjs` states the hash of the module and of the standard in the declarations from the bytes, so they cannot differ from the
files; a unit test (`src/main/integrations/tests/component-background-site.test.ts`) checks the table above against them.
