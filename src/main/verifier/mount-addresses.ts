// Which addresses a mount id stands for. A provider chooses its ids, and one whose page started again hands the same ones out anew, so a read says the
// address its mount was made for and is answered only while the id was last handed out for it.

/** The most addresses one id is remembered for: a provider that gives many the same id has the older ones mounted again at their next read. */
export const MAX_MOUNT_ADDRESSES = 64

/**
 * The addresses of an id that `address` was just mounted under, `held` being what the id stood for before and `sameStart` whether the same start of the
 * provider handed it out: a later start holds none of the mounts of the one before.
 */
export function addressesOf (held: ReadonlySet<string> | undefined, sameStart: boolean, address: string): ReadonlySet<string> {
  const kept = [...(sameStart ? held ?? [] : [])].filter((one) => one !== address)
  return new Set([...kept, address].slice(-MAX_MOUNT_ADDRESSES))
}
