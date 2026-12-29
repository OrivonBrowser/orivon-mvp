// Windows keeps the classes of URL schemes and of file types in one place, `Software\Classes` under the user's hive and under the machine's, and registering a
// scheme there writes the user's key of that name without looking at what it holds. A scheme that names a file class (`exefile`, `folder`, a browser's own
// class) would replace what the system runs for every file of that type, so a key that is not a URL scheme's is left alone, and so is a name that is a known
// file class, whatever the registry says. Pure over a reader of the registry, so a unit stands in for the machine.

/** What the registry says of one key, or one value of it: `unreadable` is any failure but the system saying it is not there. */
export type RegistryRead = (key: string, value?: string) => Promise<'found' | 'absent' | 'unreadable'>

/** The value that marks a class as a URL scheme's (the documented mark of a registered URL protocol). */
const URL_PROTOCOL = 'URL Protocol'

/** The two places a class of a name may be kept. */
const HIVES: readonly string[] = ['HKCU', 'HKLM']

/** A scheme as it is written under `Classes`: no separator and no dot first, so it can never name a file extension or reach another key. */
const CLASS_NAME = /^[a-z][a-z0-9+.-]{0,30}$/

/**
 * Names Windows gives file types and browsers' own classes. The registry check is what protects a machine; this is the second line, so a name that is
 * plainly one is refused on every system without asking the system anything.
 */
const FILE_CLASSES: ReadonlySet<string> = new Set([
  'exefile', 'comfile', 'batfile', 'cmdfile', 'scrfile', 'piffile', 'lnkfile', 'inffile', 'regfile', 'mscfile', 'cplfile', 'dllfile', 'sysfile',
  'jsfile', 'jsefile', 'vbsfile', 'vbefile', 'wshfile', 'wsffile', 'txtfile', 'htmlfile', 'inifile', 'logfile', 'themefile', 'ttffile',
  'folder', 'directory', 'drive', 'unknown', 'applications', 'appxpackage',
  'chromehtml', 'msedgehtm', 'msedgemhtml', 'firefoxhtml', 'firefoxurl', 'bravehtml', 'operastable'
])

/** Whether `scheme` is a name Windows gives to a file type or a browser's class. */
export const namesFileClass = (scheme: string): boolean => FILE_CLASSES.has(scheme)

/**
 * Whether Orivon may register `scheme`: no class of that name exists under either hive, or each one that does carries the `URL Protocol` value. A key
 * that cannot be read, or a name that cannot be a class, is not written over.
 */
export async function mayRegisterScheme (read: RegistryRead, scheme: string): Promise<boolean> {
  if (!CLASS_NAME.test(scheme) || namesFileClass(scheme)) return false
  for (const hive of HIVES) {
    const key = `${hive}\\Software\\Classes\\${scheme}`
    const exists = await read(key)
    if (exists === 'unreadable') return false
    if (exists === 'absent') continue
    if (await read(key, URL_PROTOCOL) !== 'found') return false
  }
  return true
}
