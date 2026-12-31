// Real wiring for ./release-reader.ts: the two fetches and their addresses. The name is read through the verifier's
// server, which proves it; GitHub is asked anonymously. Each goes through the tunnel while the whole browser is on it.
// `electron` is imported inside a call, so that importing this file does not need it. Untested by design: every
// decision is in the injected module beside it.
import { fetchFromVerifier } from '../../loader/electron/fetch.js'
import { anonymousFetch } from '../route/own-requests.js'
import { namesVerifierHost } from '../route/verifier-name-guard.js'
import type { ReleaseReader } from './auto-update-types.js'
import type { PackageFetch } from './package-download.js'
import { createReleaseReader } from './release-reader.js'
import { GITHUB_OWNER, GITHUB_REPO, LATEST_RELEASE_NAME } from './release-url.js'
import { TRUSTED_UPDATE_KEYS } from './update-signing-key.js'
import { updateSourceSeam } from './update-test-seam.js'

const USER_AGENT = `${GITHUB_REPO}-update-check`
const RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=30`
const DOWNLOADS = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download`

const plain: PackageFetch = async (url, init) => {
  const { net } = await import('electron')
  return await anonymousFetch(async (target, options) => await net.fetch(target, options))(url, {
    headers: { 'user-agent': USER_AGENT, ...init.headers },
    signal: init.signal,
    redirect: 'follow'
  })
}

const proved: PackageFetch = async (url, init) => {
  // With no integration that reads the name, the request would leave as an ordinary one for a host no resolver knows.
  if (!namesVerifierHost(url)) throw new Error(`nothing here can prove ${LATEST_RELEASE_NAME}`)
  return await fetchFromVerifier(url, { method: 'GET', headers: { ...init.headers }, signal: init.signal })
}

/** The one reader of a process. */
export function createBrowserReleaseReader (log: (message: string) => void): ReleaseReader {
  const seam = updateSourceSeam()
  return createReleaseReader({
    name: seam?.nameUrl === undefined ? { fetch: proved, base: `https://${LATEST_RELEASE_NAME}` } : { fetch: plain, base: seam.nameUrl },
    github: seam?.githubUrl === undefined
      ? { fetch: plain, list: RELEASES_API, download: DOWNLOADS }
      : { fetch: plain, list: `${seam.githubUrl}/releases`, download: `${seam.githubUrl}/releases/download` },
    keys: seam?.key === undefined ? TRUSTED_UPDATE_KEYS : [...TRUSTED_UPDATE_KEYS, seam.key],
    log
  })
}
