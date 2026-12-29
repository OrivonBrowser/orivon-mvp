/** A version as a page draws it: the build part (after the first `+`) is left off, since it is no part of the order Orivon compares. */
export function shortVersion (version: string): string {
  return version.split('+', 1)[0] ?? version
}
