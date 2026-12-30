// What a built-in package gives the build to become a pre-installed site (a packet), and what the build's list says of it. Types only: the package's door
// exports its `PacketListing` to `../../packages/preinstalled.ts`, and the package's `packet.ts` exports its `PacketContent` for the build to read.
import type { Publisher } from '../../integrations/publisher.js'

/**
 * A row of the load order that an earlier build kept in core under a plain id, and a row of this packet's declaration that took its place. The person's mode for the earlier
 * row (On, Ask or Off) is given to the row that took over, once, when the profile first holds it: the earlier ids are dropped, and the order the person gave them is not carried.
 */
export interface RowCarry {
  /** The id the earlier build's row had in the load order. */
  readonly from: string
  /** The declaration of this packet that declares the row that took over, the record type it loads, and its id in `loadRows` (left out for a row the declaration lists with no id of its own). */
  readonly declaration: string
  readonly record: string
  readonly row?: string
  /** The setting an earlier build kept this row's service switched by, when it had one (`CarriedSetting`). */
  readonly setting?: CarriedSetting
}

/**
 * What an earlier build's setting meant for a row. While the settings file still holds `key` as `when`, the row is given `mode`, once, and the setting leaves the file; held as
 * any other value, it only leaves the file. The setting is no setting of this build: nothing shows or reads it but this carry. A row the person has Off is never given a mode that
 * raises it, and `yieldsToOrder` says the load order the same file held (`web3.loadOrder`) was the later word, so the setting is read as nothing when that order was brought over.
 */
export interface CarriedSetting {
  readonly key: string
  readonly when: string | boolean
  readonly mode: 'on' | 'ask' | 'off'
  readonly yieldsToOrder?: boolean
}

/**
 * A file or folder of the profile that the browser lends once to one declaration's page, which keeps it in its own storage. `file` is a path under the profile's folder (a plain
 * relative path with no `..`); a folder is lent whole. The page reads each file under the path the offer lists (`file`, then the path inside a folder), and says it holds every one at its
 * size; only then does the browser delete the file or folder, and a move the page does not finish is offered again at the next start. Core names no file: this is where a packet does.
 */
export interface FileCarry {
  readonly file: string
  /** The declaration of this packet whose page takes it. */
  readonly to: string
  /** The name of the file, under the profile's folder, that records how far the move went. Carries to the same declaration that name the same file are one move, offered together and finished together; left out, a name made from `to`. */
  readonly state?: string
}

/**
 * The value of a credential vault of the profile that the browser hands once to one declaration's `secrets`, then forgets. `secret` is `<vault file>#<id>`: the vault's file under the
 * profile's folder (a plain name ending `.json`) and the id the value is kept under in it. The browser opens it with the system's secret store, seals it for the declaration's principal
 * (`secrets.encrypt`), and offers the sealed text under the name `secret` itself, so only that page can open it. A value the browser cannot open or seal leaves the vault as it is and
 * keeps the page's other carries from finishing. The vault's entry is removed once the page says it holds what was offered.
 */
export interface SecretCarry {
  readonly secret: string
  /** The declaration of this packet whose page takes it. */
  readonly to: string
  /** The move this secret belongs to: the same as `FileCarry.state`. */
  readonly state?: string
  /** `hex`: the value is hex text, which the page keeps as the bytes it spells, as a secret it sealed itself from random bytes; left out, the value's own text is what is sealed. */
  readonly encoding?: 'hex'
}

/**
 * The value of a setting an earlier build kept in the browser's settings file, which the browser lends once to one declaration's page and then puts back to its default. `setting` is the
 * key the earlier build wrote (it is no setting of this build: the file keeps it as it was, and nothing shows or reads it but this carry). The value goes into the offer's `values` under
 * the key, as the JSON text of what the file holds; the page keeps it only where it holds no value of its own, and says it holds what it was offered (`OFFER_DONE`); only then does the
 * browser take the value out of the file. A setting the file holds none of (the person never changed it) is not offered, and a private session moves nothing. Core names no key: this is
 * where a packet does.
 */
export interface SettingCarry {
  readonly setting: string
  /** The declaration of this packet whose page takes it. */
  readonly to: string
  /** The move this setting belongs to: the same as `FileCarry.state`. A move of its own, so a profile whose files were carried before the setting existed still carries it. */
  readonly state?: string
}

/** The key and the profile session an earlier build kept this tunnel under: the tunnel keeps both, so no website's storage moves. */
export interface TunnelCarry {
  readonly tunnel: string
  readonly session: string
  /** The declaration of this packet that provides the tunnel. */
  readonly to: string
}

/**
 * A service of an earlier build's payments that a declaration of this packet took over. The browser reads it from the build's own list at a start, gives the person's choice for the
 * earlier row to the new one, and hands every stored leg of that service to `leg`.
 */
export interface PaymentCarry {
  /** The earlier row's id. */
  readonly payment: string
  /** The declaration of this packet that took over. */
  readonly declaration: string
  /** The executor id the earlier build's stored legs name. */
  readonly executor: string
  /** The row that took over is the one whose card tells of the saved payments no version of this file reads. */
  readonly keepsUnread?: true
  /** A file under the profile's folder the legs need; read, never written or deleted. */
  readonly beside?: string
  /** One stored leg as this build reads it, `wait` when it cannot be told yet (the file cannot be read): the leg then stays as it is written and is tried at the next start. */
  readonly leg: (leg: Record<string, unknown>, beside: string | undefined) => Record<string, unknown> | 'wait'
  /**
   * Of a carry that writes what a signed record says of its chain and its place under other names: the `network`, `chainId` and `nonce` such a record says, undefined when it does
   * not say them whole. The browser keeps the carried leg only when they are the stored ones, every other member of the record is as it was, and a `move` in place of `expected`
   * moves the leg's asset to the same address for the same amount.
   */
  readonly earlier?: (held: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>> | undefined
}

/**
 * A setting an earlier build kept that the package's own door reads and acts on (`main/index.ts`), rather than a row or a page taking it: the
 * settings file keeps it until the door drops it. Core names no key: this is where a packet does.
 */
export interface DoorCarry {
  readonly keeps: string
}

/**
 * A built-in row that an earlier build ran with a principal of its own, and the declaration of this packet that took it over. The person's switch for the row, its private
 * windows choice, what they allowed it and the mode they chose for it are given to the new row once, when the profile first holds it.
 */
export interface BuiltInCarry {
  /** The earlier row's id. */
  readonly builtIn: string
  /** The address the earlier build ran it at, whose principal for this declaration id holds its grants. */
  readonly earlierOrigin: string
  /** The declaration of this packet that took over, with the same id the earlier row declared. */
  readonly declaration: string
}

export type PacketCarry = BuiltInCarry | RowCarry | FileCarry | SecretCarry | SettingCarry | TunnelCarry | PaymentCarry | DoorCarry

export const isBuiltInCarry = (carry: PacketCarry): carry is BuiltInCarry => 'builtIn' in carry
export const isDoorCarry = (carry: PacketCarry): carry is DoorCarry => 'keeps' in carry
export const isPaymentCarry = (carry: PacketCarry): carry is PaymentCarry => 'payment' in carry
export const isRowCarry = (carry: PacketCarry): carry is RowCarry => 'from' in carry
export const isFileCarry = (carry: PacketCarry): carry is FileCarry => 'file' in carry
export const isSecretCarry = (carry: PacketCarry): carry is SecretCarry => 'secret' in carry
/** A row's carry also has a `setting` (the one that switched the row), but it has no `to`: a setting carried to a page is the one with both. */
export const isSettingCarry = (carry: PacketCarry): carry is SettingCarry => 'setting' in carry && 'to' in carry

/** How the row of a declaration starts once the build has added it, when it is not how any added row starts: the person's own switches decide afterwards, and a profile that already holds the row keeps them. */
export interface PacketRowStart {
  /** Added switched off: the person turns it on. */
  readonly off?: true
  /**
   * Added as the row its key is in use through, the build's choice among the rows of an exclusive key (a link scheme's links open in it without asking which app): taken only while the key is still as the browser
   * starts it, so a key the person gave to an app, an installed integration or the system's app is left to them. Ignored for a row that starts off.
   */
  readonly active?: true
  /** Added with its Background execution switched off, so its host starts when it is first used and not with the browser. Nothing for a declaration that asks for none. */
  readonly onDemand?: true
  /**
   * The declaration of this packet whose row it is placed directly ahead of, where the two share a key: a row a later build adds lands last, and the first engine on is the one a mode searches with
   * until the person chooses. Every other row keeps its place, so one the person moved ahead of the named row stays ahead of both. Nothing moves while the named row is not there, is off, or already stands after it.
   */
  readonly aheadOf?: string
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
  /**
   * Those of `ids` a later build gave the package. A profile that already holds rows of the packet tries each once, under its own key in the record of tries, after
   * bringing those rows to the build's files where that asks nothing; a profile the packet was removed from is never given them.
   */
  readonly later?: readonly string[]
  /** How the rows of some of those declarations start, by declaration id; a declaration left out starts as any added row does. */
  readonly starts?: Readonly<Record<string, PacketRowStart>>
  /** The id among `ids` of the search engine that finds the site that provides a standard by its code: where the missing-provider sheet looks for one while the engine is on. */
  readonly findsProviders?: string
  /**
   * The packet is the build's own wallet: the answer the build gives its install question may give the person's keys, addresses or payments. Without it, a packet that would be given any is not added, and
   * the person adds it (`../integrations/build-answer.ts`). The mark is read from the compiled list alone, never from a packet's files.
   */
  readonly ownWallet?: true
  /** Functions, as `CODE.function`, that the first provider of the code in the person's order answers alone: what it answers says where money goes (`../standards/call-rules.ts`). */
  readonly answeredAlone?: readonly string[]
  /** Who publishes the site, as `publisher-reader.ts` reads it for `address`: the baseline each added integration records. */
  readonly publisher: Publisher
  /**
   * What this packet takes over from an earlier build or from the profile: the rows of an earlier build's load order that its rows took over, each with the row that did (`RowCarry`),
   * and the files, secrets and settings of the profile that move once into a declaration's page (`FileCarry`, `SecretCarry`, `SettingCarry`, each read by one door that names none of them).
   */
  readonly carries?: readonly PacketCarry[]
  /**
   * The names of the files the package keeps in the profile's `package-preferences/` folder that a private session starts with a copy of (`../launch/package-preferences.ts`): plain file
   * names, each holding only a choice the person made for the package. A file in that folder that no listing names is never carried.
   */
  readonly preferenceFiles?: readonly string[]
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
