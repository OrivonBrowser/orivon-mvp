// A TrueType font a hostile page serves for the text of a mark: every printable ASCII character is the same solid block, so a
// "2" and a "3" (and every letter around them) read alike. It is built here, byte by byte, so the specs carry no binary file.
// A drawn mark that wears it reads as a row of blocks; one that does not wears the browser's own font.

const u16 = (value: number): number[] => [(value >> 8) & 0xff, value & 0xff]
const u32 = (value: number): number[] => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
const text16 = (text: string): number[] => Array.from(text).flatMap((char) => u16(char.charCodeAt(0)))
const zeros = (count: number): number[] => new Array<number>(count).fill(0)
const padded = (bytes: readonly number[]): number[] => [...bytes, ...zeros((4 - bytes.length % 4) % 4)]

const FIRST = 0x21
const LAST = 0x7e
const BLOCK = 1

function checksum (bytes: readonly number[]): number {
  let sum = 0
  const words = padded(bytes)
  for (let index = 0; index < words.length; index += 4) sum = (sum + ((words[index]! << 24 | words[index + 1]! << 16 | words[index + 2]! << 8 | words[index + 3]!) >>> 0)) >>> 0
  return sum
}

function nameTable (family: string): number[] {
  const strings = [family, 'Regular', `${family}-Regular`, family, 'Version 1.0', `${family}-Regular`]
  const ids = [1, 2, 3, 4, 5, 6]
  const records: number[] = []
  const data: number[] = []
  strings.forEach((string, index) => {
    const encoded = text16(string)
    records.push(...u16(3), ...u16(1), ...u16(0x409), ...u16(ids[index]!), ...u16(encoded.length), ...u16(data.length))
    data.push(...encoded)
  })
  return [...u16(0), ...u16(strings.length), ...u16(6 + 12 * strings.length), ...records, ...data]
}

/** One glyph, a block, in the box 50..450 by 0..700; glyph 0 (`.notdef`) is empty. */
const BLOCK_GLYPH = padded([
  ...u16(1), ...u16(50), ...u16(0), ...u16(450), ...u16(700), ...u16(3), ...u16(0), 1, 1, 1, 1,
  ...u16(50), ...u16(0), ...u16(400), ...u16(0), ...u16(0), ...u16(700), ...u16(0), ...u16(-700)
])

/** The bytes of the font, named `family`. */
export function blockFont (family: string): Uint8Array {
  const cmap = [
    ...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12),
    ...u16(4), ...u16(220), ...u16(0), ...u16(4), ...u16(4), ...u16(1), ...u16(0),
    ...u16(LAST), ...u16(0xffff), ...u16(0), ...u16(FIRST), ...u16(0xffff), ...u16(0), ...u16(1), ...u16(4), ...u16(0),
    ...Array.from({ length: LAST - FIRST + 1 }, () => u16(BLOCK)).flat()
  ]
  const head = [
    ...u32(0x00010000), ...u32(0x00010000), ...u32(0), ...u32(0x5f0f3cf5), ...u16(0x000b), ...u16(1000), ...u32(0), ...u32(0), ...u32(0), ...u32(0),
    ...u16(50), ...u16(0), ...u16(450), ...u16(700), ...u16(0), ...u16(8), ...u16(2), ...u16(0), ...u16(0)
  ]
  const hhea = [
    ...u32(0x00010000), ...u16(800), ...u16(-200), ...u16(0), ...u16(500), ...u16(0), ...u16(0), ...u16(450), ...u16(1), ...u16(0), ...u16(0),
    ...zeros(8), ...u16(0), ...u16(2)
  ]
  const maxp = [...u32(0x00010000), ...u16(2), ...u16(4), ...u16(1), ...u16(0), ...u16(0), ...u16(2), ...zeros(16)]
  const os2 = [
    ...u16(3), ...u16(500), ...u16(400), ...u16(5), ...u16(0), ...zeros(16), ...u16(50), ...u16(300), ...u16(0), ...zeros(10),
    ...u32(1), ...u32(0), ...u32(0), ...u32(0), 78, 79, 78, 69, ...u16(0x40), ...u16(FIRST), ...u16(LAST),
    ...u16(800), ...u16(-200), ...u16(0), ...u16(800), ...u16(200), ...u32(1), ...u32(0), ...u16(500), ...u16(700), ...u16(0), ...u16(0x20), ...u16(1)
  ]
  const post = [...u32(0x00030000), ...u32(0), ...u16(-100), ...u16(50), ...zeros(20)]
  const tables: Array<[string, number[]]> = [
    ['OS/2', os2], ['cmap', cmap], ['glyf', BLOCK_GLYPH], ['head', head], ['hhea', hhea], ['hmtx', [...u16(500), ...u16(0), ...u16(500), ...u16(50)]],
    ['loca', [...u16(0), ...u16(0), ...u16(BLOCK_GLYPH.length / 2)]], ['maxp', maxp], ['name', nameTable(family)], ['post', post]
  ]
  const directory: number[] = [...u32(0x00010000), ...u16(tables.length), ...u16(128), ...u16(3), ...u16(tables.length * 16 - 128)]
  const body: number[] = []
  let offset = 12 + 16 * tables.length
  for (const [tag, bytes] of tables) {
    directory.push(...Array.from(tag).map((char) => char.charCodeAt(0)), ...u32(checksum(bytes)), ...u32(offset), ...u32(bytes.length))
    body.push(...padded(bytes))
    offset += padded(bytes).length
  }
  const font = [...directory, ...body]
  const adjustment = (0xb1b0afba - checksum(font)) >>> 0
  const headAt = 12 + 16 * tables.length + tables.slice(0, 3).reduce((sum, [, bytes]) => sum + padded(bytes).length, 0)
  font.splice(headAt + 8, 4, ...u32(adjustment))
  return Uint8Array.from(font)
}
