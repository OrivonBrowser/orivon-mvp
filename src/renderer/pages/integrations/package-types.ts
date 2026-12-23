// The packages main's `packages`, `package`, `packagePicture` and `findPackage` requests answer with: a copy of the types in
// `src/main/integrations/packages.ts`, as `types.ts` copies the rows', so a change to one is made in both.
import type { IntegrationType } from '../../../contracts/integrations.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import type { LevelFact } from './types.js'

/** One integration of a package, or a protocol the browser always serves that has no row. A copy of `PackageMember` in `src/main/integrations/packages.ts`. */
export interface PackageMember {
  readonly type: IntegrationType
  /** The row's name, or the addresses an always-on protocol opens. */
  readonly name: string
  /** The bundled mark of a built-in member; an installed member draws the icon main vetted for its `entry` (`PackagesAnswer.icons`). */
  readonly mark?: string
  /** The registry id; absent for an always-on protocol, which has no row and no switch. */
  readonly entry?: string
  /** The Web3 mark the integration's row wears, which the Info page draws beside its name; absent for an always-on protocol and when no verdict was given. */
  readonly levelMark?: IntegrationMark
  readonly alwaysOn?: true
}

/** What the shelf of packages draws for each package. A copy of `PackageCard` in `src/main/integrations/packages.ts`. */
export interface PackageCard {
  /** `orivon.<x>` for a built-in, else the name its site was added under. */
  readonly name: string
  readonly title: string
  readonly builtIn: boolean
  /** The origin that offers an installed package; every page that shows a package shows it beside the name. */
  readonly origin?: string
  /** The origin as a person reads it. */
  readonly site?: string
  /** The name is the site's own reversed host or under it, and the site is https. */
  readonly verified: boolean
  /** The build carries this package (`carried` of `PackageCard` in `src/main/integrations/packages.ts`): its GUI is the build's own module, as a built-in's is. */
  readonly carried?: true
  readonly mark?: string
  /** The Web3 mark of a package whose integrations that wear a mark are all at Level 4 (`levelMark` of `PackageCard` in `src/main/integrations/packages.ts`); absent for any other package. */
  readonly levelMark?: IntegrationMark
  /** The `data:` URL of the picture the package's manifest names, vetted by main. */
  readonly picture?: string
  readonly summary?: string
  /** The manifest names a picture: `picture` carries it when the cards were asked with pictures, `packagePicture` answers it by name. */
  readonly hasPicture?: true
  /** In the order of the integration types. */
  readonly members: readonly PackageMember[]
  readonly hasGui: boolean
}

/** An extension or a program's integration a package carries, which the Info page offers to add. A copy of `CarriedMember` in `src/main/integrations/packages.ts`. */
export interface CarriedMember {
  /** The declaration's id, which `addCarried` is asked with. */
  readonly id: string
  readonly name: string
  /** The browser holds the copy this declaration installed. */
  readonly added: boolean
  /** Set for an integration that runs a program on this computer; absent for an extension. */
  readonly program?: true
}

/** What the Info page draws: the card, and what a card leaves out. A copy of `PackageDetail` in `src/main/integrations/packages.ts`. */
export interface PackageDetail extends PackageCard {
  readonly description?: string
  readonly homepage?: string
  /** What the package carries and the person adds, when it carries any. */
  readonly carries?: readonly CarriedMember[]
}

/** The answer to the `packages` request. A copy of `PackagesReply` in `src/main/integrations/package-commands.ts`. */
export type PackagesAnswer =
  | { readonly ok: true, readonly packages: readonly PackageCard[], readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' }

/** The answer to the `packagePicture` request, which names a package: no `picture` when it has none or the file was refused. A copy of `PackagePictureReply` in `src/main/integrations/package-commands.ts`. */
export type PackagePictureAnswer =
  | { readonly ok: true, readonly picture?: string }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' }

/** The answer to the `package` request, which names a package: a name no package has is `not-installed`. A copy of `PackageReply` in `src/main/integrations/package-commands.ts`. */
export type PackageAnswer =
  | { readonly ok: true, readonly package: PackageDetail, readonly level?: LevelFact, readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' | 'not-installed' }

/** A catalogue entry that offers a package this browser does not have. A copy of `PackageCandidate` in `src/main/integrations/package-commands.ts`; every field is the catalogue's word. */
export interface PackageCandidate {
  readonly name: string
  readonly summary: string
  /** The entry's address as the feed wrote it. */
  readonly address: string
  /** The name of the catalogue's row. */
  readonly catalogue: string
  /** Whether Install can add it: only a site at a name can be added. */
  readonly installable: boolean
  /** The Web3 Score level of its address; absent when it could not be asked, null when no provider rates it. */
  readonly level?: 1 | 2 | 3 | 4 | null
}

/** The answer to the `findPackage` request: the package a name stands for, or the catalogue entries that offer it. A copy of `FindPackageReply` in `src/main/integrations/package-commands.ts`. */
export type FindPackageAnswer =
  | { readonly ok: true, readonly state: 'installed', readonly package: PackageCard, readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: true, readonly state: 'missing', readonly candidates: readonly PackageCandidate[] }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' }
