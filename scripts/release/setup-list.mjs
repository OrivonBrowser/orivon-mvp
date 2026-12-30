/**
 * The signed list the Windows setup program reads (packaging/windows-setup/README.md): which package is newest, for
 * which Windows, its hash, and where to fetch it. Every copy of that program ever downloaded reads this format, so what
 * is written here may gain words but never change the ones there are. sign-update.mjs writes and signs it.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'

export const SETUP_LIST_NAME = 'orivon-setup.txt'
export const SETUP_PROGRAM_NAME = 'Orivon-Setup.exe'
/** The release that always holds the last signed list, beside the newest release's own copy. Never the newest itself. */
export const SETUP_RELEASE_TAG = 'windows-setup'
const FORMAT = 'orivon-setup/1'
const STORE_PAGE = 'https://apps.microsoft.com/detail/9MXV3FNMFBP4'
const HELP_PAGE = 'https://www.orivonstack.com/'

/** The number that tells the newer of two lists, from the version. `revision` (0 to 99) lifts one written again for the same version. */
export function serialOf (version, revision = 0) {
  const parts = version.split('.').map(Number)
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part > 999) || revision > 99) throw new Error(`no serial for ${version}`)
  return ((parts[0] * 1000 + parts[1]) * 1000 + parts[2]) * 100 + revision
}

/** The Windows package's own file name in a release. */
export const windowsPackage = (version) => `Orivon-Setup-${version}-x64.exe`

/** The words of the list for one release, whose Windows package is `file` ({ name, size, sha256 }). */
export function setupListBody (version, file, repo) {
  return [
    `version ${version}`,
    `serial ${serialOf(version)}`,
    'otherwise Orivon needs a 64-bit Windows: Windows 10 from version 1809, or Windows 11.',
    `page ${HELP_PAGE}`,
    // While the package carries no certificate, Smart App Control stops it and lets the Store's in.
    `smart-app-control ${STORE_PAGE}`,
    `package ${file.name} ${file.size} ${file.sha256}`,
    'for x64 17763',
    // Windows 11 is the first Windows on ARM that runs x64 programs.
    'for arm64 22000',
    `from https://latest.orivon.eth.limo/${file.name}`,
    `from https://github.com/${repo}/releases/download/v${version}/${file.name}`,
    ''
  ].join('\n')
}

const signedBytes = (body) => Buffer.from(`${FORMAT}\n${body}`, 'utf8')

/** `body` with its signature in front, as the program reads it. */
export function signSetupList (body, privateKeyPem) {
  return `${FORMAT} ${sign(null, signedBytes(body), createPrivateKey(privateKeyPem)).toString('hex')}\n${body}`
}

/** The body of a signed list, or null when none of `keys` (PEM) signed it. */
export function verifiedSetupList (text, keys) {
  const parts = /^orivon-setup\/1 ([0-9a-f]{128})\n([\s\S]*)$/.exec(text)
  if (parts === null) return null
  const signature = Buffer.from(parts[1], 'hex')
  return keys.some((pem) => verify(null, signedBytes(parts[2]), createPublicKey(pem), signature)) ? parts[2] : null
}
