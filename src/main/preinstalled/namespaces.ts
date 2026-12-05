// The namespaces a packet's name-resolution integrations declare, as the build reads them from the checked manifest and the browser takes them from what the build embedded
// (`embedded.ts`), so a namespace is closed to the router whatever the files of the packet are when the browser runs. Pure, no Electron.
import type { Integration } from '../../contracts/index.js'

/**
 * The namespaces of the name-resolution integrations among `declarations` that `ids` name, in lower case, each once, `*` left out: it is the group of every other name, which the engine row
 * always holds.
 */
export function declaredNamespaces (declarations: readonly Integration[], ids: readonly string[]): readonly string[] {
  const found = declarations.flatMap((declaration) => declaration.type === 'name-resolution' && ids.includes(declaration.id) ? declaration.namespaces.filter((namespace) => namespace !== '*').map((namespace) => namespace.toLowerCase()) : [])
  return [...new Set(found)]
}
