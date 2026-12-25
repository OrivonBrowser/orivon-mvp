// The child hosts this process built, each with the origin it was built for:
// its document is in no tab, so what speaks for it has to know its site.

const builtHosts = new WeakMap<object, string>()

export function noteChildHost (contents: object, origin: string): void {
  builtHosts.set(contents, origin)
}

export function childHostOrigin (contents: object): string | undefined {
  return builtHosts.get(contents)
}
