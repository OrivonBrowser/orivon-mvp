// What a built-in package gives the build to become a pre-installed site (a packet), and what the build's list says of it. Types only: the package's door
// exports its `PacketListing` to `../../packages/preinstalled.ts`, and the package's `packet.ts` exports its `PacketContent` for the build to read.
import type { Publisher } from '../../integrations/publisher.js'

/** How the row of a declaration starts once the build has added it, when it is not how any added row starts: the person's own switches decide afterwards, and a profile that already holds the row keeps them. */
export interface PacketRowStart {
  /**
   * The groups of each code the declaration uses that the build grants it, by code. The install question is answered as it is drawn, and the packet draws an optional group of a listed code
   * switched off unless it is named here: a page that asks for two groups of a code holds those two, never the rest of the code's groups, nor one the standard defines later. A code that is not listed is drawn as any is.
   * It narrows what the first start grants; the person's own switches decide afterwards.
   */
  readonly takes?: Readonly<Record<string, readonly string[]>>
  /** Added switched off: the person turns it on. */
  readonly off?: true
  /**
   * Added as the row its key is in use through, the build's choice among the rows of an exclusive key (a link scheme's links open in it without asking which app): taken only while the key is still as the browser
   * starts it, so a key the person gave to an app, an installed integration or the system's app is left to them. Ignored for a row that starts off.
   */
  readonly active?: true
}

/** One package of the list a build pre-installs (`../../packages/preinstalled.ts`). */
export interface PacketListing {
  /** The package's folder under `src/packages/`. With `orivon.` in front it is the `id` of the packet's manifest, and it is the packet's folder in the build's output. */
  readonly name: string
  /** The site as 'Add from a site...' takes it (a name or an https address); the integrations are added from the origin it names. */
  readonly address: string
  /** The declaration ids to add; the packet's other integrations are left for the person to add. */
  readonly ids: readonly string[]
  /**
   * The ids among `ids` the packet may do without: an install of the packet that is refused is tried once more without them, so an integration that cannot be added never keeps the others from
   * being. What is refused is told in a notice, and it is not added again at a later start: the person adds it from the packet's site.
   */
  readonly optional?: readonly string[]
  /** How the rows of some of those declarations start, by declaration id; a declaration left out starts as any added row does. */
  readonly starts?: Readonly<Record<string, PacketRowStart>>
  /** Who publishes the site, as `publisher-reader.ts` reads it for `address`: the baseline each added integration records. */
  readonly publisher: Publisher
}

/** What `src/packages/<name>/packet.ts` exports, as `packet`: the files of the package's site. The build puts them together, hashes them and writes them beside the main build. */
export interface PacketContent {
  /** The files that are served as they are (pages, the icon), by canonical path (a leading slash). */
  readonly pages: Readonly<Record<string, string | Uint8Array>>
  /** The page scripts: the canonical path a script is served at, and the source file (relative to the repository root) the build bundles into that one file. */
  readonly scripts: Readonly<Record<string, string>>
  /** The files too large or too binary to be written in the packet: the canonical path a file is served at, and the file (relative to the repository root) the build reads as it is. A file that is not there fails the build. */
  readonly files?: Readonly<Record<string, string>>
  /** The manifest text, given the paths (no leading slash) of every other file; it lists each one and declares the integrations. */
  readonly manifest: (paths: readonly string[]) => string
}
