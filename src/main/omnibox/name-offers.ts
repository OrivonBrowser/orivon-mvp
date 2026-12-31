// What the suggestions hold for text that is a name of another kind than a host: a name written with a sign that a resolver answers, or a way of writing addresses the person added. Types alone: who
// makes offers says so to the window (`omnibox-window.ts`), and `suggest-sources.ts` turns them into rows.

/** A name the text can be opened as. */
export interface NameOffer {
  /** The name as the person would write it, with its path. */
  readonly title: string
  /** Where choosing it goes. */
  readonly url: string
  /** Who opens it: the integration's name, or the one the person gave. */
  readonly by: string
  /** A `data:` image, or null for the generic icon. */
  readonly icon: string | null
}

/** The offers for the text, in the order they are listed. It is asked at every key, so it reads what this computer holds and asks nobody. */
export type NameOffers = (text: string) => readonly NameOffer[]
