# How `files/add.wasm` was made

`add.wasm` is a WebAssembly core module with no imports and one export, `add(i32, i32) -> i32`, which returns the sum of its
two arguments. It is the library two sites declare in the shared-library specs: pure logic that needs nothing from its caller.
It is written out byte for byte, so no toolchain is involved (Rule 8):

```
00 61 73 6d 01 00 00 00                              magic and version
01 07 01 60 02 7f 7f 01 7f                           type 0: (i32, i32) -> i32
03 02 01 00                                          one function, of type 0
07 07 01 03 61 64 64 00 00                           export "add", function 0
0a 09 01 07 00 20 00 20 01 6a 0b                     body: local.get 0, local.get 1, i32.add
```

The equivalent text format, for `wat2wasm` if a reader wants to check it:

```
(module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
```

| File | SHA-256 |
|---|---|
| `files/add.wasm` | `f61fd62f57c41269c3c23f360eeaf1090b1db9c38651106674d48bc65dba88ba` |

`SHA256SUMS` holds the same line for `sha256sum -c`. `site.mjs` works the hash a site declares out from the bytes, so it cannot
drift from the file.

# How the files in `files/component/` were made

The two components are built from Rust crates kept outside this repository, in the ports checkout under
`integration-fixtures/library-linking/` (`lib-hash/` and `consumer/`, each with its `wit/`, and `build.sh` and `transpile.mjs`). Orivon
depends on neither the Rust toolchain nor jco (Rule 8): only the output is committed.

```
OUT_DIR=<an empty directory> sh integration-fixtures/library-linking/build.sh
```

`build.sh` needs `RUSTUP_HOME` and `CARGO_HOME` (Rust with the `wasm32-wasip2` target) and `ORIVON_JCO_DIR` (the jco library, outside every
repository). It writes `lib-hash.wasm`, `lib-hash.p2/`, `consumer.wasm` and `consumer.p2/` into `OUT_DIR`.

- **`lib-hash`** is a `no_std` crate with `sha2` (a pure-Rust SHA-256) behind one function, `sha256: func(list<u8>) -> list<u8>`, of the
  interface `orivon:lib/hash@0.1.0`. It uses no `std`, so the component imports no interface at all (no `wasi:cli`, no `wasi:io`), which is
  what a library is allowed to need; its own small allocator serves the canonical ABI. It is transpiled with no asynchronous import or export:
  a library answers where it is called.
- **`consumer`** is a logic component of the world `orivon:integration` that also imports `orivon:lib/hash@0.1.0`. It answers
  `LIBHASH_0_1@library-component.eth`: `digest` (the 32 bytes), `hex` (as 64 digits) and `twice` (the hash of the hash, as 64 digits), each by
  calling the library. It is transpiled as a logic component is (`reactorTranspileCommand` in
  [`wasi-p2/jco-output.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi-p2/jco-output.ts) of `@orivon/shim` names the same command); the library import is not among
  the imports the host answers asynchronously, so it is called as a plain function.

The glue is then minified with esbuild (`esbuild.transform(glue, { minify: true, format: 'esm' })`), which keeps the lines the host reads
(`libraryImportsOf`, `libraryGlueRefusal`, `unmarkedAsyncImports`) as they are. The modules and the core modules are copied as they are.

Made with rustc 1.98.1, wit-bindgen 0.57.1, sha2 0.10.9 and jco-transpile 0.15.0.

| File (under `files/component/`) | SHA-256 |
|---|---|
| `libs/lib-hash.wasm` | `562e74cfe438e3b2691f397619f87ca76d9f22f558e4f9eb3f81f606238f7d31` |
| `libs/lib-hash.p2/lib-hash.core.wasm` | `fca5d465328831e6e026b7d65a0469984d8cc95ffa02fb5fa04a43ca9f5f6544` |
| `libs/lib-hash.p2/lib-hash.js` (minified) | `2e1c7eea0a190650f16e20c1c96871071713f0e40a2bef01397f1a57bf5f9422` |
| `logic/consumer.wasm` | `8f68da05d1750c55199f3a6a2cf5161582a14e9d1deb941636865a655fb41ff1` |
| `logic/consumer.p2/consumer.core.wasm` | `b58edb810818dc7ae81bb6f850a17e5b43b40ef6fb656a81594099a9e48d41e3` |
| `logic/consumer.p2/consumer.core2.wasm` | `eeacdfd943a62069669be7970a6a568a48599b68ccda89be68091ee8802db517` |
| `logic/consumer.p2/consumer.core3.wasm` | `536e084c4037229343e4328127f129ebf2c20912cb20743f0bd9518185d06272` |
| `logic/consumer.p2/consumer.js` (minified) | `cf53233871a260cd8ac8043011f7b14186f75ee1d753f0651c18a3be7fa4b660` |
| `standards/libhash-0-1.json` | `213d717f2c422029829ccf40fd1166fd32d975b9f986038709577ea843f17893` |

`SHA256SUMS` holds the same lines for `sha256sum -c`. `component-site.mjs` states the hash of each module and of the standard in the
declarations from the bytes, so they cannot differ from the files; a unit test
(`src/main/integrations/tests/library-component-site.test.ts`) checks `SHA256SUMS` against them.
