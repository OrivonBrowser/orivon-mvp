// The environment a program is started with: a list of names it may be given, and nothing else, plus the names its declaration adds. A variable
// that chooses how a program signs in or where it sends requests (a key, a token, a base address, a configuration folder) is on no list here, so a
// program gets one only when its declaration names it and the person added the integration.

const COMMON = [
  'PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'all_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'
]

const POSIX = [...COMMON, 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR']

const MACOS = [...POSIX, '__CF_USER_TEXT_ENCODING']

const WINDOWS = [
  ...COMMON, 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR',
  'TEMP', 'TMP', 'PATHEXT', 'COMSPEC', 'USERNAME', 'USERDOMAIN', 'PROCESSOR_ARCHITECTURE'
]

/** The names allowed on a system, in the case that system writes them (Windows ignores case, so its names are compared in capitals). */
export function allowedNames (platform: NodeJS.Platform): readonly string[] {
  return platform === 'win32' ? WINDOWS : platform === 'darwin' ? MACOS : POSIX
}

/** The variables of `env` a program may be given on `platform`, the declared `extra` names among them, with the case of their names kept. */
export function childEnvironment (env: NodeJS.ProcessEnv, platform: NodeJS.Platform, extra: readonly string[] = []): Record<string, string> {
  const windows = platform === 'win32'
  const names = [...allowedNames(platform), ...extra]
  const allowed = new Set(windows ? names.map((name) => name.toUpperCase()) : names)
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value === '' || value.includes('\0')) continue
    if (allowed.has(windows ? name.toUpperCase() : name)) kept[name] = value
  }
  return kept
}
