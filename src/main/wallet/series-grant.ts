// What a series is sent under: the grant of the `series` group the site held when the person confirmed it, and what becomes of that grant while the series goes on. The person
// confirmed the whole series, so the site's last page closing does not stop it, and it takes a this-time grant with it; a grant the person removes does, and so does a lost
// one that nothing says why it ended. A grant is "removed" when it is gone while a page of the site is still open (the visit ends with the last page, and that page is not counted
// by then), or when it was a remembered one, which only a removal ends. Durable: the broker's grants and the shell's open pages come in as ports.

export type SeriesGrantDuration = 'this-time' | 'remembered'

export interface SeriesGrantPorts {
  /** How long the grant of the group these ports read that `principal` holds lasts, or undefined when it holds none. */
  readonly durationOf: (principal: string) => SeriesGrantDuration | undefined
  /** Told after a grant of the site `root` (or of an integration it offers) changed, whatever the change; returns the unsubscribe. */
  readonly onChange: (listener: (root: string) => void) => () => void
  /** Whether a page of the site is open in any window now. */
  readonly open: (root: string) => boolean
}

/** The part of the broker the ports read: a principal's code grants, and the change of any grant by the site it belongs to. */
export interface GrantBroker {
  readonly use: { readonly granted: (principal: string) => readonly { readonly code: string, readonly group: string, readonly duration: SeriesGrantDuration }[] }
  readonly onGrantsChanged: (listener: (origin: string) => void) => () => void
}

/** The ports over the broker's own grants and the shell's open pages, for the grant of `group` of ETH_0_1 (the `series` group, or the `plan` group of a storage plan). With no broker nothing is held, and a series stops at its first step. */
export function seriesGrantPorts (broker: GrantBroker | undefined, open: (root: string) => boolean, group = 'series'): SeriesGrantPorts {
  return {
    durationOf: (principal) => broker?.use.granted(principal).find((grant) => grant.code === 'ETH_0_1' && grant.group === group)?.duration,
    onChange: (listener) => broker?.onGrantsChanged(listener) ?? (() => undefined),
    open
  }
}

export interface SeriesGrantWatch {
  /** Whether the series may still send: the grant is held, or it ended with the visit rather than by the person. */
  readonly stands: () => boolean
  /** Stops listening; the series is over. */
  readonly release: () => void
}

/**
 * The watch of the grant `principal` holds for a series of the site `root`, started when the person confirmed; null when it holds none then. A later grant after a removal
 * stands again, and what ended with the visit stays ended with it however often the site is opened again.
 */
export function watchSeriesGrant (ports: SeriesGrantPorts, principal: string, root: string): SeriesGrantWatch | null {
  const first = ports.durationOf(principal)
  if (first === undefined) return null
  let thisTime = first === 'this-time'
  let end: 'visit' | 'removed' | undefined
  const look = (): boolean => {
    const now = ports.durationOf(principal)
    if (now !== undefined) {
      thisTime = now === 'this-time'
      end = undefined
      return true
    }
    // The first look at a grant that is gone decides why, and the answer stays: a page opened or closed afterwards says nothing of why it went.
    end ??= thisTime && !ports.open(root) ? 'visit' : 'removed'
    return end === 'visit'
  }
  const off = ports.onChange((changed) => { if (changed === root) look() })
  let released = false
  return {
    stands: look,
    release: () => {
      if (released) return
      released = true
      off()
    }
  }
}
