// The first bytes of real files, as hex: what `executable-format.ts` is held to. Each was read from a file of the kind it names.
const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))

/** The Claude Code program on Linux (version 2.1.296): a 64-bit ELF executable. */
export const ELF_EXECUTABLE = bytes('7f454c4602010100000000000000000002003e000100000000a892010000000040000000000000003882520f0000000000000000400038000a0040002a002900')

/** A shared-object ELF file (`/bin/ls`, a position-independent program). */
export const ELF_PIE = bytes('7f454c4602010100000000000000000003003e0001000000306d0000000000004000000000000000282402000000000000000000400038000d0040001f001e00')

/** The first 264 bytes of a Windows program (7-Zip's `7z.exe`, x64): the DOS header, its stub, the PE signature and the file header. */
export const PE_EXECUTABLE = bytes('4d5a90000300000004000000ffff0000b800000000000000400000000000000000000000000000000000000000000000000000000000000000000000f00000000e1fba0e00b409cd21b8014ccd21546869732070726f6772616d2063616e6e6f742062652072756e20696e20444f53206d6f64652e0d0d0a240000000000000070549cff3435f2ac3435f2ac3435f2ac42a88fac3535f2ac42a889ac3f35f2ac3435f3aca435f2ac42a89cac7f35f2ac42a89fac3b35f2ac3d4d67ac3535f2ac42a88eac3535f2ac42a88aac3535f2ac526963683435f2ac0000000000000000000000000000000000000000000000005045000064860500f2c1f3570000000000000000f0002300')

/** The header of a universal macOS file (an Electron plug-in built for x86-64 and arm64): the fat magic, two slices. */
export const MACHO_UNIVERSAL = bytes('cafebabe00000002010000070000000300002000000af5a80000000d0100000c00000000000b40000009b7a00000000e')

/** The first slice of the same file: a thin 64-bit Mach-O header whose type is a library (6), not a program. */
export const MACHO_THIN_LIBRARY = bytes('cffaedfe0700000103000000060000000e000000580800008500900000000000')

/** A Java class file starts with the same four bytes as a universal macOS file. */
export const JAVA_CLASS = bytes('cafebabe0000004100000000')

/** What an npm package leaves in place of the program until its install step runs. */
export const SCRIPT_SHIM = Uint8Array.from(Buffer.from('#!/usr/bin/env node\nrequire("./cli.js")\n'))

/** `bytes` with one byte changed. */
export function patched (source: Uint8Array, at: number, value: number): Uint8Array {
  const copy = Uint8Array.from(source)
  copy[at] = value
  return copy
}
