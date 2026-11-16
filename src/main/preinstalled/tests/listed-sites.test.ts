// test:changed reads resources/preinstalled-sites/ scripts/preinstalled-sites-bundle.ts
import { fileURLToPath } from 'node:url'
import { decodeFunctionData, hexToBytes, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { isPublisher } from '../../../integrations/publisher.js'
import { parseManifest } from '../../../loader/manifest/manifest.js'
import { decodeContenthash } from '../../../protocols/ens/contenthash.js'
import { folderFiles, preinstalledRecords, preinstalledSnapshots } from '../../../../scripts/preinstalled-sites-bundle.js'
import { PREINSTALLED_SITES } from '../sites.js'
import { checkSnapshot } from '../snapshot.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

const ADDRESS = 'example-names.eth'
const BUNDLE_HASH = 'sha256:a19cfd4bf627709d01b2efeea9d67674bfb4ce4f73137160d6f037f0597391f4'
const OWNER = '0x0c8b0442753e888b6261bc94a02cefed4c56b90c'

/** The call that sets the contenthash of `example-names.eth` to the site's IPNS key: the bytes the publisher's `key` is read from. */
const SET_CONTENTHASH_CALLDATA = '0xc5d7badd000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000014026f670b6f7269766f6e737461636b0365746800000000000000000000000000000000000000000000000000000000000000000000000000000000000000002ae5010172002408011220ffdb7f2391d41913e072036dc8de305ed267afa267fcfa80bde3391d0dce481700000000000000000000000000000000000000000000'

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

  it('records a publisher that is well formed: the account of the name and the key its contenthash names', () => {
    const publisher = entry!.publisher
    expect(isPublisher(publisher)).toBe(true)
    expect(publisher).toMatchObject({ kind: 'ens', owner: OWNER })
    const call = decodeFunctionData({ abi: parseAbi(['function setContenthash(bytes dnsName, bytes contenthash)']), data: SET_CONTENTHASH_CALLDATA as `0x${string}` })
    const [dnsName, contenthash] = call.args as readonly [`0x${string}`, `0x${string}`]
    expect(dnsName).toBe('0x026f670b6f7269766f6e737461636b0365746800')
    const pointer = decodeContenthash(hexToBytes(contenthash))
    expect(pointer?.kind).toBe('ipns-key')
    expect(publisher.kind === 'ens' ? publisher.key : undefined).toBe(pointer?.kind === 'ipns-key' ? pointer.key : undefined)
  })
})
