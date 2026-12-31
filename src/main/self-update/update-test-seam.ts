// Test builds only: ORIVON_TEST_UPDATE_RELEASE=<tag> stands a release of that tag in for the GitHub answer, and
// `__orivonDevUpdateCheckNow` runs one scheduled look even though every test launch forces the checks off
// (`ORIVON_UPDATE_CHECK=off`), so an e2e can prove what the person is shown without reaching GitHub. Gated on the
// compiled-in flag the developer grant uses (../dev/dev-grant.ts), so an ordinary build carries none of it:
// scripts/guards/dev-grant-absent.mjs looks for the names below in the output.
// ORIVON_TEST_UPDATE_NAME_URL and ORIVON_TEST_UPDATE_GITHUB_URL stand a local server in for the two places a release is
// read from, and ORIVON_TEST_UPDATE_KEY (a public key, PEM) is trusted to sign one as well.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReadyUpdate, UpdateInstaller } from './auto-update-types.js'
import { releaseUrl } from './release-url.js'
import type { FetchLatestRelease } from './update-check.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

declare global {
  // `var`: TypeScript requires it for a `declare global` augmentation.
  var __orivonDevUpdateCheckNow: (() => Promise<void>) | undefined
}

/** Undefined outside a test build, where SEAM_ENABLED is a literal `false` and this whole branch is dead code. */
export function testUpdateFetch (env: NodeJS.ProcessEnv = process.env): FetchLatestRelease | undefined {
  if (!SEAM_ENABLED) return undefined
  const tag = env['ORIVON_TEST_UPDATE_RELEASE']
  if (tag === undefined || tag === '') return undefined
  return async () => ({ version: tag, url: releaseUrl(tag) })
}

/**
 * ORIVON_TEST_UPDATE_INSTALLER=record stands an installer in that replaces nothing: it writes what it was asked to do to
 * `update-installer.json` in the profile, and what it prepared counts as ready until it is discarded.
 */
export function testUpdateInstaller (userData: string, env: NodeJS.ProcessEnv = process.env): UpdateInstaller | undefined {
  if (!SEAM_ENABLED) return undefined
  if (env['ORIVON_TEST_UPDATE_INSTALLER'] !== 'record') return undefined
  const file = join(userData, 'update-installer.json')
  const record: { ready: ReadyUpdate | null, discards: number, restarts: number } = { ready: null, discards: 0, restarts: 0 }
  try {
    Object.assign(record, JSON.parse(readFileSync(file, 'utf8')) as typeof record)
  } catch {}
  const save = (): void => { writeFileSync(file, JSON.stringify(record)) }
  return {
    ability: async () => ({ ok: true, kind: 'unpacked', packageName: (version) => `orivon-${version}-record` }),
    downloadDir: join(userData, 'update-downloads'),
    claim: () => () => {},
    prepare: async (release) => {
      record.ready = { version: release.version, kind: 'unpacked', attempts: 0 }
      save()
      return record.ready
    },
    ready: () => record.ready,
    discard: async () => { record.ready = null; record.discards += 1; save() },
    othersOpen: () => false,
    restartNow: () => { record.restarts += 1; save() }
  }
}

/** Lets a test run the scheduled look now, instead of waiting for the schedule that a test launch switches off. */
export function exposeUpdateCheckNow (run: () => Promise<void>): void {
  if (SEAM_ENABLED) globalThis.__orivonDevUpdateCheckNow = run
}

export interface UpdateSourceSeam {
  readonly nameUrl: string | undefined
  readonly githubUrl: string | undefined
  readonly key: string | undefined
}

/** The stand-ins of ./release-reader-runner.ts; undefined outside a test build. */
export function updateSourceSeam (env: NodeJS.ProcessEnv = process.env): UpdateSourceSeam | undefined {
  if (!SEAM_ENABLED) return undefined
  const given = (value: string | undefined): string | undefined => value === '' ? undefined : value
  return {
    nameUrl: given(env['ORIVON_TEST_UPDATE_NAME_URL'])?.replace(/\/$/, ''),
    githubUrl: given(env['ORIVON_TEST_UPDATE_GITHUB_URL'])?.replace(/\/$/, ''),
    key: given(env['ORIVON_TEST_UPDATE_KEY'])
  }
}
