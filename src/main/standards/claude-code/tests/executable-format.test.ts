import { describe, expect, it } from 'vitest'
import { NATIVE_FORMAT, formatOf } from '../executable-format.js'
import { ELF_EXECUTABLE, ELF_PIE, JAVA_CLASS, MACHO_THIN_LIBRARY, MACHO_UNIVERSAL, PE_EXECUTABLE, SCRIPT_SHIM, patched } from './header-vectors.js'

describe('formatOf, on the first bytes of real files', () => {
  it('knows a 64-bit ELF program and a position-independent one', () => {
    expect(formatOf(ELF_EXECUTABLE)).toBe('elf')
    expect(formatOf(ELF_PIE)).toBe('elf')
  })

  it('refuses an ELF file that is neither a program nor a shared object (a relocatable object)', () => {
    expect(formatOf(patched(ELF_EXECUTABLE, 16, 1))).toBeUndefined()
  })

  it('knows a Windows program by its two headers, and refuses a library', () => {
    expect(formatOf(PE_EXECUTABLE)).toBe('pe')
    expect(formatOf(patched(PE_EXECUTABLE, 240 + 23, 0x20))).toBeUndefined()
  })

  it('refuses a file that starts with MZ but holds no PE signature, or is cut before it', () => {
    expect(formatOf(patched(PE_EXECUTABLE, 240, 0x00))).toBeUndefined()
    expect(formatOf(PE_EXECUTABLE.subarray(0, 100))).toBeUndefined()
    expect(formatOf(Uint8Array.from([0x4d, 0x5a]))).toBeUndefined()
  })

  it('knows a universal macOS file, tells it from a Java class file, and refuses a thin library', () => {
    expect(formatOf(MACHO_UNIVERSAL)).toBe('macho')
    expect(formatOf(JAVA_CLASS)).toBeUndefined()
    expect(formatOf(MACHO_THIN_LIBRARY)).toBeUndefined()
  })

  it('knows a thin 64-bit macOS program, in either byte order', () => {
    expect(formatOf(patched(MACHO_THIN_LIBRARY, 12, 2))).toBe('macho')
    const bigEndian = Uint8Array.from([0xfe, 0xed, 0xfa, 0xcf, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2])
    expect(formatOf(bigEndian)).toBe('macho')
  })

  it('refuses a script, whatever its name, an empty file and noise', () => {
    expect(formatOf(SCRIPT_SHIM)).toBeUndefined()
    expect(formatOf(new Uint8Array())).toBeUndefined()
    expect(formatOf(Uint8Array.from({ length: 64 }, (_, at) => at * 7))).toBeUndefined()
  })

  it('names the one format a program has on each system', () => {
    expect(NATIVE_FORMAT).toEqual({ linux: 'elf', darwin: 'macho', win32: 'pe' })
  })
})
