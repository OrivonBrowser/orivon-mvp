# Upstream

- Source: https://monocypher.org
- Version: 4.0.2
- Archive: https://monocypher.org/download/monocypher-4.0.2.tar.gz
- SHA-512 of the archive: `bf275d4c53ff94af6cdc723a4e002e9f080f4d1436c86c76bb37870b34807f1d7b32331d8ff8a1aeb369e946f3769021e03e63efac25b82efc5abf54dc084714`
- License: BSD-2-Clause or CC0-1.0, at the user's choice (`LICENCE.md`).
- Vendored: `monocypher.c`, `monocypher.h`, `monocypher-ed25519.c`, `monocypher-ed25519.h` and `LICENCE.md`,
  unmodified.

## Patches

None.

## Who uses it

`packaging/windows-setup/build.ps1` compiles it into the Windows setup program, which checks the signature of the list it
reads. The program's bytes never change once released, so an upgrade here reaches no program already released.
