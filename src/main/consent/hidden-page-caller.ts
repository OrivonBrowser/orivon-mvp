// A question is drawn in the tab of the page that asked. An app's forked child asks from a page nobody sees, which is no tab,
// so the question would fall to whichever tab is in front: this puts it in a tab of the site the child runs for instead.

/** What tells a hidden page from a tab, and finds the site's own tab. */
export interface HiddenPages<Caller> {
  /** Whether `contents` is a page nobody sees that runs for `origin` (an app's forked child). */
  readonly isHidden: (contents: unknown, origin: string) => boolean
  /** The asker for a live tab of `origin`, the one in front first; undefined when the site has no tab open. */
  readonly tabCaller: (origin: string) => Caller | undefined
  /** Whether `contents` is a page that is no tab and has none to ask in (a widget's): it may ask nothing, whatever tabs its site has open. */
  readonly noTab?: (contents: unknown) => boolean
}

/**
 * Where a question from `caller` is drawn: `caller` itself, unless it is a hidden page of `origin`, then the site's own tab, so
 * the question waits for that tab and ends with its page. Undefined when the site has no tab: nothing is drawn over another site.
 * A page that is no tab and has none to ask in (`noTab`) is refused whatever tabs its site has.
 */
export function inSiteTab<Caller extends { readonly contents?: (() => unknown) | undefined }> ({ isHidden, tabCaller, noTab }: HiddenPages<Caller>): (origin: string, caller: Caller) => Caller | undefined {
  return (origin, caller) => {
    if (caller.contents === undefined) return caller
    const contents = caller.contents()
    if (noTab?.(contents) === true) return undefined
    return isHidden(contents, origin) ? tabCaller(origin) : caller
  }
}
