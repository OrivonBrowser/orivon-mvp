// Transcribed from docs/architecture/capability-api.md's `<orivon-mark>` note.
//
// mark.ts - A Web3 mark a page places in its own HTML (ADR-TBD-a-web3site-places-a-web3-mark-the-browser-draws)
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `OrivonTrust.mark` in trust.ts is the only member that points here.

/**
 * `<orivon-mark of="ipfs://bafy...">`: a Web3 mark the BROWSER draws and
 * resolves where the page put the element. The page names the subject; the
 * person's Web3 Score providers decide what to show for it, and the browser
 * draws what the lead provider resolves, Web2 included. Web? (`'unscored'`)
 * is drawn only when no provider judged the subject, or the subject is past
 * `MARK_LIMITS.perDocument` or the origin's allowance. A subject a provider
 * warns about draws the red "!", Web? included; a graded verdict's result says
 * so as `MarkResult.warned`, and a Web? result never does.
 *
 * Needs the page's live `trust.score` grant, the one `orivon.trust.websiteScore`
 * needs. Without it every element draws Web? with no "!", asks no provider and
 * fires no event. Works in a tab's top frame only: a frame inside the page, a
 * `<webview>` guest and an extension's page leave the element as written.
 * The element's own content is for a browser that does not know it; Orivon
 * does not draw it.
 *
 * The page sets none of the mark's look: colours, label, shape, font, text
 * fill, case and spacing are the browser's and the provider's, drawn in a root
 * the page cannot reach, on a span whose inherited text properties the browser
 * sets. The mark is as wide, as tall and as scrollable with the "!" as
 * without it: a Web? result never says whether a provider warns, so its box
 * must not either, and a mark does not move when a warning arrives or goes.
 * The page can still hide, cover or distort the element through its
 * ancestors, and draw a look-alike; a real mark is the one a press of the
 * person opens a card for, at the toolbar's own mark.
 */
export interface OrivonMarkAttributes {
  /**
   * Required. What to rate: an address as `OrivonTrust.websiteScore` reads it
   * (`https://<name>` or a bare `<name>` for a name a name resolver serves, or
   * an address of a scheme an installed protocol integration serves whose
   * integration names its content outright, as `ipfs://` and `bzz://` do; each
   * with an optional path) or an identifier `<type>:<value>` of a type
   * web3-score-provider.md section Identifiers lists for a website (`cid`,
   * `sha256`, `arw`, `btmh`, `btih`). A name is read as its integration
   * spells it. At most `MARK_LIMITS.subjectChars`. A
   * value that names nothing draws Web?. Changing it names a new subject.
   */
  readonly of: string
  /**
   * Optional. A mark the page would like drawn. It is honoured only when the
   * resolution yields exactly that mark: its id is the graded name drawn, or
   * one of `MarkResult.providerMarks`. A matching graded id draws the
   * resolution unchanged; a matching added id draws that added mark alone
   * beside the graded one. Otherwise the element draws what the
   * resolution yields, never the requested mark. A request never changes the
   * result a granted page reads.
   */
  readonly mark?: MarkId
  /** Optional. The scale of the same mark, `'m'` by default. Nothing else about its look is the page's. */
  readonly size?: MarkSize
}

/**
 * A mark's name: a lower-case word, `a` to `z` and then `a` to `z`, `0` to `9`
 * and `-`, at most `MARK_LIMITS.idChars`. `web2`, `web25` and `web3` are the
 * graded marks; any other id is one a provider's `marks.json` defines.
 */
export type MarkId = string

export type MarkSize = 's' | 'm'

/** What the element draws for the grade: Web3, Web2.5, Web2, or Web? when no provider judged the subject. */
export type MarkGrade = 'web3' | 'web25' | 'web2' | 'unscored'

/** A mark a provider's verdict adds beside the graded one. `label` is plain text of at most 12 characters. */
export interface AddedMark {
  readonly id: MarkId
  readonly label: string
}

/**
 * What an element draws and a granted page may read, in one shape whoever the
 * provider is and whatever its marks look like: a provider's styling never
 * changes it. Read through `OrivonTrust.mark`, and as the `detail` of the
 * element's `orivon-mark-change` event.
 */
export interface MarkResult {
  /** `'web3'` for a judged Level 4, `'web25'` for 2 and 3, `'web2'` for 1; `'unscored'` when no provider judged the subject. */
  readonly graded: MarkGrade
  /** The level the lead provider judged, as `WebsiteScore.level` answers it. Absent when `graded` is `'unscored'`. */
  readonly level?: 1 | 2 | 3 | 4
  /**
   * The lead provider's name, as `WebsiteScore.provider` gives it. Absent when
   * `graded` is `'unscored'`. Naming it is a fingerprint of the person's
   * settings, which is why a result needs the grant.
   */
  readonly provider?: string
  /** The marks that verdict adds beside the graded one. Absent when it adds none. */
  readonly providerMarks?: readonly AddedMark[]
  /**
   * `true` when the verdict is graded and a provider the person uses warns
   * about the subject, which is when the element draws the red "!". Absent
   * otherwise, so a subject nobody warns about and every `'unscored'` result
   * carry nothing: a Web? element still draws the "!" for a warning, but every
   * reason for Web? answers alike. The lead provider need not be the one that
   * warns, and with the person's mixing off only the first provider's
   * warnings count (`OrivonTrust.websiteScore` words the same rule for the
   * level). `OrivonTrust.mark` answers what an element would draw and has no
   * per-document cap, so for a subject past `MARK_LIMITS.perDocument` it
   * returns `warned` where the element, drawn Web?, shows no "!". Whether a
   * provider warns is a fingerprint of the person's settings, which is why a
   * result needs the grant. The result changes, and the event fires, when only
   * this changes.
   */
  readonly warned?: true
}

/**
 * The element's one event, for a typed `addEventListener`. It bubbles and
 * fires only for a page holding the grant: when the element's result first
 * arrives and each time it changes after that. It is for the page: the
 * browser reads nothing from a listener.
 */
export interface MarkEventMap {
  readonly 'orivon-mark-change': CustomEvent<MarkResult>
}

/** Bounds on `<orivon-mark>` and `OrivonTrust.mark`. */
export const MARK_LIMITS = {
  /** Characters in `of`, the bound `OrivonTrust.websiteScore` holds an address to. */
  subjectChars: 2048,
  /** Characters in a `MarkId`. */
  idChars: 24,
  /** Distinct subjects resolved in one document; an element past them draws Web?. Provisional: a measurement of the most a real page places settles it. */
  perDocument: 64
} as const
