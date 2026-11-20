// Every request the Models page and the pinning service make to a hosted service goes by the hosted road (`../hosted-road.ts`), which looks the name up before
// anything is sent and judges the address each response came from. This lists the places those requests are made, so a new one cannot be added without being
// read here: a file that makes a request of its own, or a fetch that is not handed down from the installers, fails until it is listed and justified.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// test:changed reads src/main/standards/model-providers/ src/main/standards/install-models.ts src/packages/ipfs/main/pinning/

const MAIN = join(import.meta.dirname, '../..')
/** The pinning service is the IPFS package's, and its installer builds the road for its requests. */
const PINNING = '../packages/ipfs/main/pinning'
const PINNING_INSTALL = `${PINNING}/install-pinning.ts`
const SCOPE = ['standards/model-providers', 'standards/install-models.ts', PINNING]

function sourcesIn (path: string): string[] {
  const full = join(MAIN, path)
  if (statSync(full).isFile()) return [path]
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'tests') return []
    return entry.isDirectory() ? sourcesIn(join(path, entry.name)) : entry.name.endsWith('.ts') ? [join(path, entry.name)] : []
  })
}

const files = SCOPE.flatMap(sourcesIn)
const text = new Map(files.map((file) => [file, readFileSync(join(MAIN, file), 'utf8')]))
const countOf = (pattern: RegExp): Record<string, number> => Object.fromEntries(files.flatMap((file) => {
  const found = (text.get(file) ?? '').match(pattern)?.length ?? 0
  return found === 0 ? [] : [[file, found]]
}))

describe('the requests of the Models page and the pinning service to a hosted service', () => {
  it('are made in no file of their own: none of these files reaches the network except by a fetch it is handed', () => {
    const own = /\b(?:net\.(?:fetch|request)|https?\.request|XMLHttpRequest|new WebSocket|ownFetch\(|createRequestFetch|createLocalRpcFetch\()/g
    expect(countOf(own), 'only the two installers build a road, and the local one is theirs').toEqual({
      'standards/install-models.ts': 1,
      [PINNING_INSTALL]: 1
    })
  })

  it('take the local road from `createLocalRpcFetch` in the two installers, and the hosted road from `installHostedRoads` there and nowhere else', () => {
    for (const file of ['standards/install-models.ts', PINNING_INSTALL]) {
      const source = text.get(file) ?? ''
      expect(source, file).toMatch(/installHostedRoads\(\)/)
      expect(source, file).not.toMatch(/\bnet\b.*from 'electron'|ownFetch/)
      expect(source.match(/const hosted = /g), `${file} makes one hosted road`).toHaveLength(1)
    }
    expect(countOf(/installHostedRoads\(\)/g)).toEqual({ 'standards/install-models.ts': 1, [PINNING_INSTALL]: 1 })
  })

  it('give the guarded fetch a hosted road or the local one and nothing else, in the installers', () => {
    const models = text.get('standards/install-models.ts') ?? ''
    expect(models).toMatch(/const hosted = roads\('models'\)/)
    expect(models).toMatch(/guardedFetch\(roads\('sign-in'\), OPENAI_ISSUER\)/)
    expect(models).toMatch(/fetchFor: \(connection\) => isLocalConnection\(connection\) \? local : hosted/)
    const pinning = text.get(PINNING_INSTALL) ?? ''
    expect(pinning).toMatch(/const hosted = installHostedRoads\(\)\('pinning'\)/)
    expect(pinning).toMatch(/guardedFetch\(isLocal \? local : hosted, url\)/)
  })

  it('list every place a guarded fetch is made, so a new one is read before it is added', () => {
    expect(countOf(/\bguardedFetch\(/g)).toEqual({
      'standards/install-models.ts': 1,
      'standards/model-providers/model-provider.ts': 1,
      'standards/model-providers/model-service.ts': 1,
      [PINNING_INSTALL]: 1
    })
    // The two in model-providers are handed the connection's fetch (`fetchFor`), which the installer chose; they build none.
    expect(text.get('standards/model-providers/model-provider.ts')).toMatch(/const reach = deps\.fetchFor\(connection\)/)
    expect(text.get('standards/model-providers/model-service.ts')).toMatch(/guardedFetch\(deps\.fetchFor\(connection\), connection\.baseUrl\)/)
  })

  it('call a bare `fetch` only in the files that take it as an argument, which the installers fill with a guarded one', () => {
    const bare = countOf(/(?:^|[^.\w])fetch\(/gm)
    expect(bare).toEqual({ 'standards/model-providers/plan-sign-in.ts': 3, [`${PINNING}/gateway-check.ts`]: 1 })
    for (const file of Object.keys(bare)) expect(text.get(file), `${relative(MAIN, file)} receives its fetch`).toMatch(/\bfetch: (?:LibraryFetch|Fetch)\b/)
  })
})
