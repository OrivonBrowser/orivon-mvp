// The identity every web page in this browser is told: plain Chromium, for the
// engine this build runs on. The User-Agent is set app-wide from ../index.ts;
// ./install-browser-identity.ts gives the sessions the rest.
import { isLoopbackHost } from '../../broker/policy/origin.js'

/** Chrome freezes the platform part of its User-Agent to one string per OS,
 * whatever the real OS version or CPU; these are those strings. */
const CHROME_PLATFORM_TOKENS: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Windows NT 10.0; Win64; x64',
  darwin: 'Macintosh; Intel Mac OS X 10_15_7'
}
const LINUX_PLATFORM_TOKEN = 'X11; Linux x86_64'

/** `chromeVersion` is `process.versions.chrome`. Only its major survives:
 * Chrome itself reports `<major>.0.0.0`, so a full build number would mark
 * this browser out as not-Chrome as surely as an `Electron/` token does. */
export function chromeUserAgent (chromeVersion: string, platform: NodeJS.Platform): string {
  const major = chromeVersion.split('.')[0] ?? '0'
  const platformToken = CHROME_PLATFORM_TOKENS[platform] ?? LINUX_PLATFORM_TOKEN
  return `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/** The names Chromium builds its made-up brand from (`user_agent_utils.cc`): the major version picks the punctuation, the version and the order. */
const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_']
const GREASE_VERSIONS = ['8', '99', '24']
const CLIENT_HINT_PLATFORMS: Partial<Record<NodeJS.Platform, string>> = { win32: 'Windows', darwin: 'macOS' }

/** The `Sec-CH-UA` list Electron puts on its requests and `navigator.userAgentData.brands` reports: Chromium and one made-up brand. */
export function chromeBrands (chromeVersion: string): ReadonlyArray<{ brand: string, version: string }> {
  const major = Number(chromeVersion.split('.')[0]) || 0
  const char = (offset: number): string => GREASE_CHARS[(major + offset) % GREASE_CHARS.length] ?? ' '
  const made = { brand: `Not${char(0)}A${char(1)}Brand`, version: GREASE_VERSIONS[major % GREASE_VERSIONS.length] ?? '24' }
  const real = { brand: 'Chromium', version: String(major) }
  return major % 2 === 0 ? [made, real] : [real, made]
}

/** The three low-entropy client hints Chromium sends on every request to a trustworthy address. */
export function clientHintHeaders (chromeVersion: string, platform: NodeJS.Platform): Readonly<Record<string, string>> {
  return {
    'sec-ch-ua': chromeBrands(chromeVersion).map(({ brand, version }) => `"${brand}";v="${version}"`).join(', '),
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': `"${CLIENT_HINT_PLATFORMS[platform] ?? 'Linux'}"`
  }
}

/** https, or http on this computer: where Chromium sends client hints. */
function trustworthy (url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' || (protocol === 'http:' && isLoopbackHost(hostname))
  } catch {
    return false
  }
}

/**
 * `headers` for a document request to `url`: with `hints` where Chromium would send them, and without any of them
 * elsewhere, so a request a redirect sent on to a plain address carries none. The same object when nothing changes.
 */
export function withClientHints (
  headers: Record<string, string>, url: string, hints: Readonly<Record<string, string>>
): Record<string, string> {
  const wanted = trustworthy(url)
  const present = Object.keys(headers).filter((name) => Object.hasOwn(hints, name.toLowerCase()))
  if (!wanted && present.length === 0) return headers
  const kept = Object.fromEntries(Object.entries(headers).filter(([name]) => !present.includes(name)))
  // Ahead of the rest, where Chromium sends them: a request keeps the order it is given here.
  return wanted ? { ...hints, ...kept } : kept
}

/**
 * The languages a session asks for in `Accept-Language`: Chromium's own locale, then the system's, each once. It is
 * the list `navigator.languages` reads, which Electron takes from the system and offers no way to change.
 */
export function acceptLanguages (locale: string, system: readonly string[]): string {
  return [...new Set([locale, ...system].filter((code) => code !== ''))].join(',')
}
