// Which web contents are a widget's page. A widget's view is in no tab, so a question its page asks has no tab of its own to be
// drawn in; the places that draw questions refuse it. Plain TypeScript over a WeakSet: the contents are only ever a key.
const pages = new WeakSet<object>()

/** Records that `contents` is a widget's page. */
export function markWidgetPage (contents: object): void {
  pages.add(contents)
}

/** Whether `contents` is a widget's page, which is no tab. */
export function isWidgetPage (contents: unknown): boolean {
  return typeof contents === 'object' && contents !== null && pages.has(contents)
}
