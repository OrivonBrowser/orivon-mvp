// Which origins are the ones the build's list of packets pairs with a package. A packet's package name is held by one origin only (`PackageNames.paired`), so an origin that
// has a record of such a name is a packet's: it was added from the build's own files, and no site chose what it says about itself. Nothing here names a package.
import { isReservedPackageName } from '../../integrations/package-name.js'
import type { PackageNames } from './package-names.js'

/** What the build's list is read through: the records of package names and what pairs a name with an origin. */
export type ListedNames = Pick<PackageNames, 'of' | 'paired'>

/** Whether the build's list pairs `origin` with the package name this profile keeps for it. False while `names` is not there yet, or the origin keeps no name under the browser's prefix. */
export function isListedOrigin (names: ListedNames | undefined, origin: string | undefined): boolean {
  const name = origin === undefined ? undefined : names?.of(origin)?.name
  return origin !== undefined && name !== undefined && isReservedPackageName(name) && names?.paired(name, origin) === true
}

/** `isListedOrigin` over the install subsystem `context` holds, read at each question: false while that subsystem is not published, so an origin is carried only once the list is known. */
export const carriedOriginsOf = (context: { readonly integrationInstall: { readonly packageNames: ListedNames } | undefined }) =>
  (origin: string | undefined): boolean => isListedOrigin(context.integrationInstall?.packageNames, origin)
