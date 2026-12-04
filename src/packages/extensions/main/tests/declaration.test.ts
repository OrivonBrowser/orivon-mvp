import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EXTENSIONS_DECLARATIONS, EXTENSIONS_NAME } from '../../integration/declaration.js'
import { EXTENSIONS_PACKET } from '../index.js'

const PROFILE = fileURLToPath(new URL('../../../../../resources/default-profile/', import.meta.url))
const read = <T>(file: string): T => JSON.parse(readFileSync(join(PROFILE, file), 'utf8')) as T

interface Fetched { readonly package: string, readonly declaration: string, readonly file: string, readonly name: string, readonly sha256: string }

describe('the declaration of the Default Extensions package', () => {
  const fetched = read<Fetched[]>('bundled-extensions.json').filter((entry) => entry.package === EXTENSIONS_NAME)

  it('pins, for each extension it carries, the file the build fetches under that declaration, by name and SHA-256', () => {
    expect(fetched.map((entry) => entry.declaration).sort()).toEqual(EXTENSIONS_DECLARATIONS.map((declaration) => declaration.id).sort())
    for (const declaration of EXTENSIONS_DECLARATIONS) {
      const entry = fetched.find((each) => each.declaration === declaration.id)
      expect(entry, declaration.id).toMatchObject({ file: declaration.crx, name: declaration.name, sha256: declaration.hash })
    }
  })

  it('is pinned to the very file the packet carries: the fetched `.crx` hashes to the declaration, which fails (it never skips) while the fetch has not run', () => {
    for (const declaration of EXTENSIONS_DECLARATIONS) {
      expect(createHash('sha256').update(readFileSync(join(PROFILE, 'extensions', declaration.crx))).digest('hex'), declaration.crx).toBe(declaration.hash)
    }
  })

  it('is the whole of what the build fetches, and nothing else is', () => {
    for (const entry of read<Fetched[]>('bundled-extensions.json')) expect(entry.package, entry.name).toBe(EXTENSIONS_NAME)
  })

  it('is added from the site its listing names, each declaration by its id', () => {
    expect(EXTENSIONS_PACKET.name).toBe('extensions')
    expect(EXTENSIONS_PACKET.address).toBe('extensions.orivon.eth')
    expect(EXTENSIONS_PACKET.ids).toEqual(EXTENSIONS_DECLARATIONS.map((declaration) => declaration.id))
  })
})
