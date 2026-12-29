// The install question of an extension in words and rows: what it reaches, what it asks for later, which standards it uses from
// the browser, and the Web3 Score of the copy. Pure (this directory's own README): the manifest facts come from
// `./extension-manifest.ts`, and what only main knows (the words of the standards, the judgement a site carries) is handed in.

import {
  GRANTED_APPS_CLAUSE, GRANTS_STAY_WITH_APPS, describeHostAccess, describeOptionalAccess, describePermissions, hostReach
} from './extension-manifest.js'
import type { ExtensionManifestFacts, ExtensionReach } from './extension-manifest.js'

/** Where the package came from: `site` is a copy a Web3site carries, which is neither a file the person picked nor the store's. */
export type ExtensionInstallSource = 'unpacked' | 'file' | 'store' | 'site'

/** One standard code the extension asks for, as a row of "Uses from your browser": main words it from the standards it holds, so this file stays free of the registry. */
export interface ExtensionUseRow {
  readonly code: string
  /** The row's headline: what the code is called and the group, such as "Ethereum network (read)". */
  readonly words: string
  /** Who answers the group now. */
  readonly detail: string
  /** The group's risk from 0 to 10, its module's risk raised to its section's floor. */
  readonly risk: number
}

/** A judgement of the copy of the extension a site carries, bound to the site's name and the file's hash before it is handed in. */
export interface ExtensionInstallScore {
  readonly level: 1 | 2 | 3 | 4
  /** The provider that judged. */
  readonly by: string
  /** The name of the site that carries the copy. */
  readonly carrier: string
}

/** What main knows of an extension that the manifest does not say. */
export interface ExtensionInstallExtras {
  readonly uses?: readonly ExtensionUseRow[]
  readonly score?: ExtensionInstallScore
  /** The name of the site that carries the copy, for a `site` source: the question says whose it is whether or not the copy was judged. */
  readonly carrier?: string
  /** The name to show when the manifest's own is a reference the extension's pages resolve (`__MSG_name__`). */
  readonly name?: string
  /** The description to show when the manifest's own is such a reference. */
  readonly description?: string
}

/** The install question as rows: what a person is told the extension reaches, in the order it is drawn. */
export interface ExtensionInstallRows {
  readonly reach: ExtensionReach
  /** The host-access line; absent when the extension has no host access. */
  readonly host?: string
  /** One line per API permission that has words. */
  readonly permissions: readonly string[]
  readonly uses: readonly ExtensionUseRow[]
  /** "Carried by: ..." for a copy a Web3site carries, which the store did not publish; absent for any other source. */
  readonly carried?: string
  /** "Web3 Score: ..." for the copy being installed. */
  readonly score: string
}

export interface ExtensionInstallDescription {
  readonly title: string
  readonly message: string
  /** What the rows do not say: where the extension also runs, and what it may ask for later. */
  readonly detail: string
  readonly warning: boolean
  /** The label of the button that agrees, when it is not "Add extension" (a removal). */
  readonly accept?: string
  /** Absent for a question that is not an install (a removal). */
  readonly rows?: ExtensionInstallRows
}

const MAX_LISTED_OPTIONAL = 6

/** The name in the typographic quotes a title wears. */
const quoted = (name: string): string => `\u201c${name}\u201d`

const TITLE_BY_SOURCE: Record<ExtensionInstallSource, (name: string, carrier: string) => string> = {
  unpacked: (name) => `Load ${quoted(name)}?`,
  file: (name) => `Install ${quoted(name)}?`,
  store: (name) => `Add ${quoted(name)} to Orivon?`,
  site: (name, carrier) => `Add ${quoted(name)} from ${carrier}?`
}

const NOT_JUDGED = 'Web3 Score: not judged'
const UNNAMED_CARRIER = 'a site'

function scoreLineOf (score: ExtensionInstallScore | undefined, carrier: string | undefined): string {
  if (score !== undefined) return `Web3 Score: L${String(score.level)} (${score.by}), for the copy ${score.carrier} carries`
  return carrier === undefined ? NOT_JUDGED : `${NOT_JUDGED}, for the copy ${carrier} carries`
}

/** What `describeExtensionInstall` answers: a description that always has its rows. */
export interface ExtensionInstallWithRows extends ExtensionInstallDescription {
  readonly rows: ExtensionInstallRows
}

/**
 * The install prompt for `facts`, from `source`: the rows (host access in Chrome's wording, then the API permissions, then the
 * standards the extension uses from the browser, which `extras.uses` words from the registry main holds) and `detail`, which
 * says what the rows do not. The Web3 line always follows host access, because an extension with any host access also runs on
 * sites opened from a Web3 name or network, which share the default session with it, and on Web3sites the person has given
 * permissions to while they are delivered from the network -- but not on a Web3site kept offline, which runs in its own
 * session partition, where no extension loads.
 */
export function describeExtensionInstall (facts: ExtensionManifestFacts, source: ExtensionInstallSource, extras: ExtensionInstallExtras = {}): ExtensionInstallWithRows {
  const name = extras.name ?? facts.name
  const carrier = source === 'site' ? extras.carrier ?? extras.score?.carrier : undefined
  const reach = hostReach(facts)
  const host = describeHostAccess(facts)

  const permissions = describePermissions(facts)
  const lines: string[] = []
  if (reach !== 'none') {
    lines.push(`It also runs on sites opened from a Web3 name or network, and on ${GRANTED_APPS_CLAUSE}. ${GRANTS_STAY_WITH_APPS}`)
  }
  const optional = describeOptionalAccess(facts)
  if (optional.length > 0) {
    const shown = optional.slice(0, MAX_LISTED_OPTIONAL)
    const rest = optional.length - shown.length
    lines.push(...(lines.length > 0 ? [''] : []), 'It may later ask for:', ...shown.map((line) => `- ${line}`), ...(rest > 0 ? [`- and ${rest} more`] : []))
  }

  return {
    title: TITLE_BY_SOURCE[source](name, carrier ?? UNNAMED_CARRIER),
    message: extras.description ?? facts.description ?? name,
    detail: lines.join('\n'),
    warning: reach === 'all-sites',
    rows: {
      reach,
      ...(host === undefined ? {} : { host }),
      permissions,
      uses: extras.uses ?? [],
      ...(source === 'site' ? { carried: `Carried by: ${carrier ?? UNNAMED_CARRIER}, not from the Chrome Web Store` } : {}),
      score: scoreLineOf(extras.score, carrier)
    }
  }
}

/** Every line of words the rows carry, in the order the question draws them: what an update is compared by to say what is new. */
export function installRowWords (rows: ExtensionInstallRows): readonly string[] {
  return [...(rows.host === undefined ? [] : [rows.host]), ...rows.permissions, ...rows.uses.map((use) => use.words)]
}

