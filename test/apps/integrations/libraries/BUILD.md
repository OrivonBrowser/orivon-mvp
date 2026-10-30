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
