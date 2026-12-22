// A worker pack's path rule that the manifest reader and the pack writer share: a `%`, a `?` or a `#` means something
// else in a URL than in a file name, so a path holding one cannot be one file of the bundle and of the disk alike.

const URL_CHARACTERS = /[%?#]/

/** The first character of `path` that no pack path may hold, or undefined. */
export function urlCharacterIn (path: string): string | undefined {
  return URL_CHARACTERS.exec(path)?.[0]
}
