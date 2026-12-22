// Which kind of executable a file's first bytes say it is. The extension of a file and the first line of a script are what a shim copies, so a
// program is judged by these bytes alone.
export type ExecutableFormat = 'elf' | 'macho' | 'pe'

/** How much of a file is read to judge it: the header of a PE file says where its second header begins, near the start in every real build. */
export const HEADER_BYTES = 4096

/** The format a native program has on each system. */
export const NATIVE_FORMAT: Readonly<Record<string, ExecutableFormat>> = { linux: 'elf', darwin: 'macho', win32: 'pe' }

const MH_EXECUTE = 2
const IMAGE_FILE_EXECUTABLE_IMAGE = 0x0002
const IMAGE_FILE_DLL = 0x2000
const MAX_FAT_SLICES = 16

function reader (head: Uint8Array, littleEndian: boolean): { u16: (at: number) => number, u32: (at: number) => number } {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  return { u16: (at) => view.getUint16(at, littleEndian), u32: (at) => view.getUint32(at, littleEndian) }
}

function isElf (head: Uint8Array): boolean {
  if (head.length < 20 || head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) return false
  if (head[4] !== 1 && head[4] !== 2) return false
  const order = head[5]
  if (order !== 1 && order !== 2) return false
  const type = reader(head, order === 1).u16(16)
  return type === 2 || type === 3
}

function isMachO (head: Uint8Array): boolean {
  if (head.length < 16) return false
  const magic = reader(head, false).u32(0)
  // A thin 64-bit file, written in either byte order, that is a program and not a library or a plug-in.
  if (magic === 0xcffaedfe || magic === 0xfeedfacf) return reader(head, magic === 0xcffaedfe).u32(12) === MH_EXECUTE
  // A universal file starts like a Java class file; the count of slices tells them apart, since a class file holds a version number there.
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const slices = reader(head, false).u32(4)
    return slices >= 1 && slices <= MAX_FAT_SLICES
  }
  return false
}

function isPe (head: Uint8Array): boolean {
  if (head.length < 64 || head[0] !== 0x4d || head[1] !== 0x5a) return false
  const little = reader(head, true)
  const at = little.u32(0x3c)
  if (at < 64 || at + 24 > head.length) return false
  if (head[at] !== 0x50 || head[at + 1] !== 0x45 || head[at + 2] !== 0 || head[at + 3] !== 0) return false
  const characteristics = little.u16(at + 22)
  return (characteristics & IMAGE_FILE_EXECUTABLE_IMAGE) !== 0 && (characteristics & IMAGE_FILE_DLL) === 0
}

/** The format `head` (the first bytes of a file) shows, or undefined when it is none of them. */
export function formatOf (head: Uint8Array): ExecutableFormat | undefined {
  if (isElf(head)) return 'elf'
  if (isMachO(head)) return 'macho'
  if (isPe(head)) return 'pe'
  return undefined
}
