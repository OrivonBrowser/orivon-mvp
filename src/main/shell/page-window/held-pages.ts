// The pages made for a window the person has not yet allowed. Whatever asks the person or saves something on a page's
// behalf looks here and answers as a cancel. No Electron import.

const held = new WeakSet<object>()

export function holdPage (contents: object): void { held.add(contents) }
export function releasePage (contents: object): void { held.delete(contents) }
export function isHeldPage (contents: unknown): boolean {
  return typeof contents === 'object' && contents !== null && held.has(contents)
}
