// test:changed reads resources/preinstalled-sites/ scripts/preinstalled-sites-bundle.ts
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { isPublisher } from '../../../integrations/publisher.js'
import { parseManifest } from '../../../loader/manifest/manifest.js'
import { folderFiles, preinstalledRecords, preinstalledSnapshots } from '../../../../scripts/preinstalled-sites-bundle.js'
import { PREINSTALLED_SITES } from '../sites.js'
import { checkSnapshot } from '../snapshot.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

const ADDRESS = 'example-names.eth'
const BUNDLE_HASH = 'sha256:b566e1c1de8cdf18a4bfe9bb36d8dbe0218fa3d694a1ec51b9b0106a8c0fd0db'
const OWNER = '0x0c8b0442753e888b6261bc94a02cefed4c56b90c'

const entry = PREINSTALLED_SITES.find((site) => site.address === ADDRESS)

describe('the OG names site this build pre-installs', () => {
  it('is listed once, as the integration example-names of its folder', () => {
    expect(PREINSTALLED_SITES.filter((site) => site.address === ADDRESS)).toHaveLength(1)
    expect(entry).toMatchObject({ folder: 'example-names', ids: ['example-names'], bundleHash: BUNDLE_HASH })
  })

  it('has a folder of files that hash to the list, and declares example-names as the resolver of .og', async () => {
    const files = folderFiles(ROOT, entry!)
    await expect(checkSnapshot(entry!, files)).resolves.toBeUndefined()
    expect(files.has('/.well-known/orivon-ddoc.json')).toBe(true)
    const parsed = parseManifest(new TextDecoder().decode(files.get(MANIFEST_PATH)))
    if (!parsed.ok) throw new Error(parsed.reason)
    const declared = parsed.manifest.integrations?.find((declaration) => declaration.id === 'example-names')
    expect(declared).toMatchObject({ type: 'name-resolution', namespaces: ['.og'] })
  })

  it('is carried by the build, with the ddoc the site published', async () => {
    const carried = await preinstalledSnapshots(ROOT)
    const own = carried.find((snapshot) => snapshot.folder === 'example-names')
    expect(Object.keys(own?.files ?? {})).toEqual(expect.arrayContaining([MANIFEST_PATH, '/index.html', '/resolver/resolver.js', '/.well-known/orivon-ddoc.json']))
  })

  it('names the integration to a provider by the bundle hash and its declaration id', () => {
    const record = preinstalledRecords().find((each) => each.fileName.endsWith('preinstalled-example-names-example-names.json'))
    expect(JSON.parse(record?.source ?? '{}')).toMatchObject({ id: `integration:${BUNDLE_HASH.slice('sha256:'.length)}#example-names`, origin: `https://${ADDRESS}`, bundleHash: BUNDLE_HASH })
  })

  it('records a publisher that is well formed: the account of the name, and no key while the name has no contenthash', () => {
    const publisher = entry!.publisher
    expect(isPublisher(publisher)).toBe(true)
    expect(publisher).toEqual({ kind: 'ens', owner: OWNER })
  })
})
