import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { carriedDeclaration } from '../../../../main/integrations/builtins/packages.js'
import { EXTENSIONS_DECLARATIONS, EXTENSIONS_NAME, EXTENSIONS_ORIGIN } from '../index.js'
import { isReservedOrigin } from '../../../../integrations/reserved-origin.js'

const PROFILE = fileURLToPath(new URL('../../../../../resources/default-profile/', import.meta.url))
const read = <T>(file: string): T => JSON.parse(readFileSync(join(PROFILE, file), 'utf8')) as T

interface Fetched { readonly package: string, readonly declaration: string, readonly file: string, readonly name: string, readonly sha256: string }
interface Listed { readonly package: string, readonly declaration: string, readonly pinned: boolean }

describe('the declaration of the Default Extensions package', () => {
  const fetched = read<Fetched[]>('bundled-extensions.json').filter((entry) => entry.package === EXTENSIONS_NAME)

  it('is under a reserved origin, which no site can hold', () => {
    expect(isReservedOrigin(EXTENSIONS_ORIGIN)).toBe(true)
  })

  it('pins, for each extension it carries, the file the build fetches under that declaration, by name and SHA-256', () => {
    expect(fetched.map((entry) => entry.declaration).sort()).toEqual(EXTENSIONS_DECLARATIONS.map((declaration) => declaration.id).sort())
    for (const declaration of EXTENSIONS_DECLARATIONS) {
      const entry = fetched.find((each) => each.declaration === declaration.id)
      expect(entry, declaration.id).toMatchObject({ file: declaration.crx, name: declaration.name, sha256: declaration.hash })
    }
  })

  it('is what the browser reads a declaration of the package from', () => {
    for (const declaration of EXTENSIONS_DECLARATIONS) expect(carriedDeclaration(EXTENSIONS_NAME, declaration.id)).toEqual(declaration)
    expect(carriedDeclaration(EXTENSIONS_NAME, 'not-carried')).toBeUndefined()
  })

  it('is listed by every extension a new profile adds under the package, and by nothing else of this build\'s lists', () => {
    for (const listed of read<Listed[]>('default-extensions.json')) {
      expect(fetched.some((entry) => entry.package === listed.package && entry.declaration === listed.declaration), `${listed.package} ${listed.declaration}`).toBe(true)
    }
    for (const entry of read<Fetched[]>('bundled-extensions.json')) expect(entry.package, entry.name).toBe(EXTENSIONS_NAME)
  })
})
