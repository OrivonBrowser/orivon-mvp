// The real I/O around allow-list.ts: the list read the way a Web3 Score provider's files are (so the verifier's
// signature check and sequence floor apply), and the last good copy kept as `bare-allow-list.json` under the profile.
// Tied to Electron through `netFetchJson`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { netFetchJson } from '../browsing/score-provider-client.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import { createBareAllowList } from './allow-list.js'
import type { AllowListRead, BareAllowList, BareAllowListStore } from './allow-list.js'
import { BARE_ALLOW_LIST_IPNS_NAME, MAX_ALLOW_LIST_BYTES, bareAllowListUrl, parseStoredAllowList, readAllowListText, serializeStoredAllowList } from './allow-list-format.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The file in the profile's folder that holds the last good list. */
export const ALLOW_LIST_STORE_FILE = 'bare-allow-list.json'

/**
 * Test builds only: the path of a JSON file read as the list instead of the network. Set by an end-to-end launch; an
 * ordinary build carries none of this (scripts/guards/dev-grant-absent.mjs), and no page-supplied value reaches it.
 */
function fixtureListPath (env: Readonly<Record<string, string | undefined>>): string | undefined {
  const path = SEAM_ENABLED ? env['ORIVON_TEST_BARE_ALLOW_LIST'] : undefined
  return path === undefined || path === '' ? undefined : path
}

/** Test builds only: how long after a read the list is read again, so a spec that changes the list need not wait an hour. */
function fixtureRefreshMs (env: Readonly<Record<string, string | undefined>>): number | undefined {
  const ms = SEAM_ENABLED ? Number(env['ORIVON_TEST_BARE_ALLOW_LIST_REFRESH_MS']) : Number.NaN
  return Number.isSafeInteger(ms) && ms >= 50 ? ms : undefined
}

function fileStore (path: string): BareAllowListStore {
  return {
    read () {
      try {
        return parseStoredAllowList(readFileSync(path, 'utf8'))
      } catch {
        return undefined
      }
    },
    write (copy) {
      writeFileAtomic(path, serializeStoredAllowList(copy))
    }
  }
}

export interface ProfileAllowListOptions {
  /** The profile's folder, where the last good list is kept. */
  readonly profileDir: string
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Reads a file as JSON, by default as a Web3 Score provider's files are read. */
  readonly fetchJson?: (url: string, origin: undefined, maxBytes: number) => Promise<FetchedJson>
}

/** The allow-list of this build: the list at its compiled name, or no list when the build has none. Not started. */
export function createProfileAllowList (options: ProfileAllowListOptions): BareAllowList {
  const fixture = fixtureListPath(options.env ?? process.env)
  const refreshMs = fixtureRefreshMs(options.env ?? process.env)
  const fetchJson = options.fetchJson ?? netFetchJson
  return createBareAllowList({
    readList: fixture !== undefined ? () => Promise.resolve(readFixture(fixture)) : listReader(BARE_ALLOW_LIST_IPNS_NAME, fetchJson),
    store: fileStore(join(options.profileDir, ALLOW_LIST_STORE_FILE)),
    ...(refreshMs === undefined ? {} : { refreshMs })
  })
}

function listReader (name: string | null, fetchJson: NonNullable<ProfileAllowListOptions['fetchJson']>): (() => Promise<AllowListRead>) | null {
  if (name === null) return null
  const url = bareAllowListUrl(name)
  if (url === undefined) throw new Error('The allow-list name compiled into this build is not an IPNS key.')
  return async () => await fetchJson(url, undefined, MAX_ALLOW_LIST_BYTES)
}

function readFixture (path: string): AllowListRead {
  try {
    return readAllowListText(readFileSync(path, 'utf8'))
  } catch (error) {
    return { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
}
