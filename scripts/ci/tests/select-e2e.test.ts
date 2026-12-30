// test:changed reads test/impact-map.json
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { areaOf, areasOf, decide, lockOnlyShimMoved, onlyShimMoved, packShards, selectImpacted, shimMovedOnly, tokensFor, weightOf } from '../select-e2e.mjs'

const SPECS = [
  'test/app-behaviours/e2e-app-broker-rules.test.ts',
  'test/app-loading/e2e-served-csp.test.ts',
  'test/capabilities/e2e-fetch-routing.test.ts',
  'test/library/e2e-history.test.ts',
  'test/library/e2e-downloads.test.ts',
  'test/node-runtime/e2e-sqlite.test.ts',
  'test/qa/e2e-qa-adversarial.test.ts',
  'test/qa/e2e-qa-visual.test.ts',
  'test/sites/e2e-site-info.test.ts',
  'test/support/launch-electron-teardown.test.ts',
  'test/tabs/e2e-tab-move.test.ts'
]
const MAP = {
  core: { areas: ['capabilities', 'app-loading', 'node-runtime'], specs: ['test/qa/e2e-qa-adversarial.test.ts'], catalogue: true },
  ignore: ['\\.md$', '^docs/', '^src/(?:.*/)?tests/'],
  fallback: ['@full'],
  rules: [
    { prefix: 'src/broker', run: ['@core'] },
    { prefix: 'src/main', run: ['@full'] },
    { prefix: 'src/main/history', run: ['library'] },
    { prefix: 'src/main/tab-groups', run: ['tabs'] },
    { prefix: 'scripts/guards', run: [] },
    { prefix: 'scripts', run: ['@full'] },
    { prefix: 'test/library', run: ['library'] },
    { prefix: 'test/spec-weights.json', run: [] }
  ]
}
const CATALOGUE = ['test/sites/e2e-site-info.test.ts']
const base = { map: MAP, specs: SPECS, catalogue: CATALOGUE }

describe('areas', () => {
  it('reads the area folder of a spec, and nothing for one at the top of test/', () => {
    expect(areaOf('test/tabs/e2e-x.test.ts')).toBe('tabs')
    expect(areaOf('test/e2e-loose.test.ts')).toBe('')
    expect(areasOf(SPECS)).toContain('library')
  })

  it('gives a spec in the e2e folder of a package the area of that package, which a rule that names it selects', () => {
    const own = 'src/packages/ipfs/e2e/e2e-node.test.ts'
    expect(areaOf(own)).toBe('packages/ipfs')
    expect(areaOf('src/packages/ipfs/e2e/nested/e2e-deep.test.ts')).toBe('packages/ipfs')
    const map = { ...MAP, rules: [...MAP.rules, { prefix: 'src/packages/ipfs', run: ['packages/ipfs'] }] }
    const picked = selectImpacted({ map, changed: ['src/packages/ipfs/main/index.ts'], specs: [...SPECS, own], catalogue: [] })
    expect(picked.files).toEqual([own])
    expect(picked.areas).toEqual(['packages/ipfs'])
  })
})

describe('tokensFor', () => {
  it('uses the most specific rule, ignores history and unit tests, and falls back to everything', () => {
    expect(tokensFor(MAP, 'src/main/history/store.ts')).toEqual(['library'])
    expect(tokensFor(MAP, 'src/main/index.ts')).toEqual(['@full'])
    expect(tokensFor(MAP, 'docs/development/testing.md')).toEqual([])
    expect(tokensFor(MAP, 'src/broker/tests/x.test.ts')).toEqual([])
    expect(tokensFor(MAP, 'scripts/guards/size.mjs')).toEqual([])
    expect(tokensFor(MAP, 'scripts/build/build-e2e.mjs')).toEqual(['@full'])
    expect(tokensFor(MAP, 'package.json')).toEqual(['@full'])
  })
})

describe('the committed map', () => {
  it('sends a change under the name relay to the specs of the route folder and the web3 specs', () => {
    const committed = JSON.parse(readFileSync(new URL('../../../test/impact-map.json', import.meta.url), 'utf8')) as typeof MAP
    expect(tokensFor(committed, 'src/main/route/name-relay/relay-opener.ts')).toEqual(tokensFor(committed, 'src/main/route/proxy-mirror/pac-fetch.ts'))
    expect(tokensFor(committed, 'src/main/route/name-relay/relay-opener.ts')).toEqual(['@core', 'shell-pages', 'sites', 'web3', 'packages/helios', 'packages/ipfs', 'packages/og', 'packages/wei', 'packages/unstoppable', 'packages/swarm', 'packages/wallet', 'packages/search', 'packages/extensions', 'packages/ens'])
  })

  it('keeps a change under a core prefix running the specs that moved from the areas it selected into a package\'s own e2e folder', () => {
    const committed = JSON.parse(readFileSync(new URL('../../../test/impact-map.json', import.meta.url), 'utf8')) as typeof MAP
    // The wallet's specs lived in integrations, qa and shell-pages: every core prefix that selected one of them selects the package area too.
    expect(tokensFor(committed, 'src/packages/coin-lib/eth/eth-decoder.ts')).toEqual(expect.arrayContaining(['integrations', 'packages/wallet', 'packages/ens', 'packages/nodes']))
    expect(tokensFor(committed, 'src/trust/score-reader.ts')).toEqual(expect.arrayContaining(['web3', 'shell-pages', 'packages/wallet', 'packages/ipfs', 'packages/swarm', 'packages/og', 'packages/helios']))
    // The ENS, EthFS and og specs: the library of each, and the verifier that serves a name, reach them as they did from integrations and web3.
    expect(tokensFor(committed, 'src/standards/record-writing.ts')).toEqual(expect.arrayContaining(['integrations', 'packages/ens', 'packages/og']))
    expect(tokensFor(committed, 'src/packages/ethfs/integration/library/file-store.ts')).toEqual(expect.arrayContaining(['integrations', 'packages/ethfs']))
    expect(tokensFor(committed, 'src/main/verifier/serve.ts')).toEqual(expect.arrayContaining(['web3', 'packages/og', 'packages/swarm', 'packages/ipfs', 'packages/helios']))
    // A fixture a moved spec serves keeps selecting it.
    expect(tokensFor(committed, 'test/apps/integrations/ethfs-site/site.mjs')).toEqual(expect.arrayContaining(['integrations', 'packages/ethfs']))
    // A package's own prefix runs its own area and no other package's.
    expect(tokensFor(committed, 'src/packages/swarm/main/index.ts')).toEqual(['integrations', 'web3', 'shell-pages', 'qa', 'packages/swarm'])
  })
})

describe('selectImpacted', () => {
  it('runs the specs of the mapped areas', () => {
    expect(selectImpacted({ ...base, changed: ['src/main/history/store.ts'] })).toMatchObject({ mode: 'impacted', areas: ['library'], files: ['test/library/e2e-downloads.test.ts', 'test/library/e2e-history.test.ts'] })
  })

  it('maps the app core to the catalogue proofs, the core areas and the adversarial spec', () => {
    const { files } = selectImpacted({ ...base, changed: ['src/broker/capabilities/fs.ts'] })
    expect(files).toEqual([
      'test/app-loading/e2e-served-csp.test.ts',
      'test/capabilities/e2e-fetch-routing.test.ts',
      'test/node-runtime/e2e-sqlite.test.ts',
      'test/qa/e2e-qa-adversarial.test.ts',
      'test/sites/e2e-site-info.test.ts'
    ])
  })

  it('selects nothing for a docs-only change, and everything for an unknown file or a full trigger', () => {
    expect(selectImpacted({ ...base, changed: ['README.md', 'docs/a.md'] }).mode).toBe('none')
    expect(selectImpacted({ ...base, changed: [] }).mode).toBe('none')
    expect(selectImpacted({ ...base, changed: ['something/new.ts'] })).toMatchObject({ mode: 'full', files: SPECS })
    expect(selectImpacted({ ...base, changed: ['src/main/history/a.ts', 'src/main/index.ts'] }).mode).toBe('full')
  })
})

describe('a new version of the Node shim', () => {
  const manifest = (devDependencies: object, extra: object = {}): string => JSON.stringify({ name: 'app', ...extra, devDependencies })
  const core = ['test/app-loading/e2e-served-csp.test.ts', 'test/capabilities/e2e-fetch-routing.test.ts', 'test/node-runtime/e2e-sqlite.test.ts', 'test/qa/e2e-qa-adversarial.test.ts', 'test/sites/e2e-site-info.test.ts']

  it('is told from any other change to package.json by what else differs', () => {
    const before = manifest({ vite: '1.0.0', 'orivon-shim': '0.1.0' })
    expect(onlyShimMoved(before, manifest({ vite: '1.0.0', 'orivon-shim': '0.1.1' }))).toBe(true)
    expect(onlyShimMoved(manifest({ vite: '1.0.0' }), before)).toBe(true)
    expect(onlyShimMoved(before, manifest({ vite: '2.0.0', 'orivon-shim': '0.1.1' }))).toBe(false)
    expect(onlyShimMoved(before, manifest({ vite: '1.0.0', 'orivon-shim': '0.1.1' }, { scripts: { a: 'x' } }))).toBe(false)
    expect(onlyShimMoved(before, 'not json')).toBe(false)
  })

  describe('in the lockfile', () => {
    type Entries = Record<string, object>
    const lockfile = (shim: string, entries: Entries = {}, root: object = {}): string => JSON.stringify({
      name: 'app',
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', devDependencies: { vite: '1.0.0', 'orivon-shim': shim }, ...root },
        'node_modules/orivon-shim': { version: shim, integrity: `sha512-${shim}`, dependencies: { events: '^3.3.0' } },
        'node_modules/orivon-shim/node_modules/left-pad': { version: shim },
        'node_modules/events': { version: '3.3.0' },
        'node_modules/vite': { version: '1.0.0' },
        ...entries
      }
    })
    const before = lockfile('0.1.0')

    it('keeps the shortcut for the shim entry, the entries nested in it and its value in the root entry', () => {
      expect(lockOnlyShimMoved(before, lockfile('0.1.1'))).toBe(true)
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', { 'node_modules/orivon-shim/node_modules/right-pad': { version: '1' } }))).toBe(true)
    })

    it('loses it for any other locked package: a changed one, a new hoisted dependency of the shim, one dropped', () => {
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', { 'node_modules/vite': { version: '2.0.0' } }))).toBe(false)
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', { 'node_modules/new-shim-dependency': { version: '1.0.0' } }))).toBe(false)
      expect(lockOnlyShimMoved(lockfile('0.1.1', { 'node_modules/new-shim-dependency': { version: '1.0.0' } }), before)).toBe(false)
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', { 'node_modules/orivon-shim-other': { version: '1.0.0' } }))).toBe(false)
    })

    it('loses it when the root entry or the lockfile itself changes beyond the shim', () => {
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', {}, { devDependencies: { vite: '2.0.0', 'orivon-shim': '0.1.1' } }))).toBe(false)
      expect(lockOnlyShimMoved(before, lockfile('0.1.1', {}, { license: 'MIT' }))).toBe(false)
      expect(lockOnlyShimMoved(before, before.replace('"lockfileVersion":3', '"lockfileVersion":4'))).toBe(false)
      expect(lockOnlyShimMoved(before, 'not json')).toBe(false)
      expect(lockOnlyShimMoved(before, JSON.stringify({ name: 'app' }))).toBe(false)
    })
  })

  it('is read from a branch by its package.json and its lockfile both', () => {
    const root = mkdtempSync(join(tmpdir(), 'select-e2e-'))
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' })
    const commit = (shim: string, vite: string, lockVite: string): void => {
      writeFileSync(join(root, 'package.json'), manifest({ vite, 'orivon-shim': shim }))
      writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { devDependencies: { vite, 'orivon-shim': shim } }, 'node_modules/orivon-shim': { version: shim }, 'node_modules/vite': { version: lockVite } } }))
      git('add', '.')
      git('commit', '-m', shim)
    }
    try {
      git('init', '-b', 'main')
      commit('0.1.0', '1.0.0', '1.0.0')
      git('branch', 'base')
      commit('0.1.1', '1.0.0', '1.0.0')
      const changed = ['package.json', 'package-lock.json']
      expect(shimMovedOnly(root, 'base', 'HEAD', changed)).toBe(true)
      commit('0.1.2', '1.0.0', '1.0.1')
      expect(shimMovedOnly(root, 'base', 'HEAD', changed)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('asks for the app core where any other change to package.json or its lockfile asks for everything', () => {
    const changed = ['package.json', 'package-lock.json']
    expect(selectImpacted({ ...base, changed, shimMovedOnly: true })).toMatchObject({ mode: 'impacted', files: core })
    expect(selectImpacted({ ...base, changed }).mode).toBe('full')
    expect(selectImpacted({ ...base, changed: [...changed, 'src/main/index.ts'], shimMovedOnly: true }).mode).toBe('full')
  })

  it('reaches the plan of a pull request', () => {
    expect(decide({ ...base, event: 'pull_request', changed: ['package.json'], shimMovedOnly: true })).toMatchObject({ mode: 'impacted', files: core })
  })
})

describe('decide', () => {
  const changed = ['src/main/tab-groups/a.ts']

  it('runs everything on main and on the nightly schedule', () => {
    expect(decide({ ...base, event: 'push', ref: 'main', changed: [] })).toMatchObject({ mode: 'full', files: SPECS })
    expect(decide({ ...base, event: 'push', ref: 'refs/heads/main', changed: [] }).mode).toBe('full')
    expect(decide({ ...base, event: 'schedule', changed: [] }).mode).toBe('full')
  })

  it('runs the impacted areas for a same-repo pull request', () => {
    expect(decide({ ...base, event: 'pull_request', changed })).toMatchObject({ mode: 'impacted', areas: ['tabs'] })
  })

  it('runs nothing for a fork pull request until a maintainer labels it, then treats it as any other', () => {
    expect(decide({ ...base, event: 'pull_request', fork: true, changed }).mode).toBe('none')
    expect(decide({ ...base, event: 'pull_request', fork: true, labels: ['ci:e2e'], changed })).toMatchObject({ mode: 'impacted', areas: ['tabs'] })
  })

  it('runs everything for the ci:e2e-full label, fork or not', () => {
    expect(decide({ ...base, event: 'pull_request', labels: ['ci:e2e-full'], changed }).mode).toBe('full')
    expect(decide({ ...base, event: 'pull_request', fork: true, labels: ['ci:e2e-full'], changed }).mode).toBe('full')
  })

  it('honours a dispatch: all, a list of areas, or the impacted set', () => {
    expect(decide({ ...base, event: 'workflow_dispatch', dispatchAreas: 'all', changed: [] }).mode).toBe('full')
    expect(decide({ ...base, event: 'workflow_dispatch', dispatchAreas: 'tabs, sites', changed: [] }).areas).toEqual(['sites', 'tabs'])
    expect(decide({ ...base, event: 'workflow_dispatch', dispatchAreas: 'nowhere', changed: [] }).mode).toBe('none')
    expect(decide({ ...base, event: 'workflow_dispatch', dispatchAreas: 'impacted', changed }).areas).toEqual(['tabs'])
  })

  it('says why', () => {
    expect(decide({ ...base, event: 'pull_request', changed: ['docs/a.md'] }).reason).toContain('no changed file reaches')
    expect(decide({ ...base, event: 'pull_request', changed })).toMatchObject({ reason: expect.stringContaining('tabs') })
  })
})

describe('shards', () => {
  const files = Array.from({ length: 30 }, (_, i) => `test/a/e2e-${String(i)}.test.ts`)

  it('weighs a recorded file by its seconds and an unknown one by the median', () => {
    expect(weightOf('a', { a: 10, b: 20, c: 30 })).toBe(10)
    expect(weightOf('z', { a: 10, b: 20, c: 30 })).toBe(20)
    expect(weightOf('z', {})).toBe(15)
  })

  it('makes no shard for no files and one for a short list', () => {
    expect(packShards([], {})).toEqual([])
    expect(packShards(files.slice(0, 2), { [files[0] as string]: 5, [files[1] as string]: 5 })).toHaveLength(1)
  })

  it('splits the full load into at most sixteen shards, each file once, evenly', () => {
    const weights = Object.fromEntries(files.map((file, i) => [file, 20 + (i % 7) * 10]))
    const shards = packShards(files, weights)
    expect(shards.length).toBeLessThanOrEqual(16)
    expect(shards.flatMap((shard) => shard.files).sort()).toEqual([...files].sort())
    const seconds = shards.map((shard) => shard.seconds)
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThanOrEqual(70)
  })

  it('numbers the shards from 1 and sorts the files in each', () => {
    const shards = packShards(files, {})
    expect(shards.map((shard) => shard.shard)).toEqual(shards.map((_, i) => i + 1))
    for (const shard of shards) expect(shard.files).toEqual([...shard.files].sort())
  })
})
