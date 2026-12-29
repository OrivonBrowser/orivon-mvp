// The packages the index draws, read from main while the index is on show: every card without its picture, the icons of the installed integrations
// the cards name, and each picture once, when its card comes into view. A picture can be up to 512 KiB, so the cards never carry them.
import { vettedIcon } from '../shared/service-icon.js'
import { withoutMarks } from './package-model.js'
import type { PackageCard, PackagePictureAnswer, PackagesAnswer } from './types.js'

type Ask = (type: string, body?: object) => Promise<unknown>

/** A card as main sends it: the page draws only what it can read, whatever else the reply carries. */
export function isCard (value: unknown): value is PackageCard {
  if (typeof value !== 'object' || value === null) return false
  const card = value as Partial<PackageCard>
  return typeof card.name === 'string' && typeof card.title === 'string' && typeof card.builtIn === 'boolean' && Array.isArray(card.members) && typeof card.hasGui === 'boolean'
}

export const vettedIcons = (icons: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(icons ?? {}).flatMap(([id, url]) => vettedIcon(url) === undefined ? [] : [[id, url]]))

export class PackagesFeed {
  /** Every package, built-ins first in the shelf's order; none until an answer has arrived. */
  cards: readonly PackageCard[] = []
  /** The vetted icon of each installed integration a card names, by registry id. */
  icons: Readonly<Record<string, string>> = {}
  /** Whether the last answer was a list: false before the first, and after main said it cannot say. */
  available = false
  /** Whether the last read that changed anything changed only the Web3 marks of the cards: a page that draws them shows the new marks where they stand. */
  marksOnly = false
  /** Counts the reads that changed what the page draws from the cards. */
  version = 0
  private known = false
  private stale = true
  private reading: Promise<boolean> | undefined
  private signature = ''
  private layout = ''
  private readonly cardSignatures = new Map<string, string>()
  /** The picture of each package asked for, by name: null when it has none, so it is asked for once. */
  private readonly pictures = new Map<string, string | null>()
  private readonly loading = new Map<string, Promise<boolean>>()

  constructor (private readonly ask: Ask) {}

  /** The registry changed: the next `refresh` reads again. */
  invalidate (): void {
    this.stale = true
  }

  /** Reads the cards when none was read or the registry changed since. Resolves true when what the page draws from them is not what it drew. */
  async refresh (): Promise<boolean> {
    if (!this.stale && this.known) return false
    const joined = this.reading !== undefined
    const changed = await this.readOnce()
    // A read joined under way may have asked before the change that made the cards stale: it is read once more.
    return joined && this.stale ? await this.readOnce() || changed : changed
  }

  private async readOnce (): Promise<boolean> {
    this.reading ??= this.read().finally(() => { this.reading = undefined })
    return await this.reading
  }

  /** The picture of `name` once it was loaded; undefined while it was not, and for a package with none. */
  pictureOf (name: string): string | undefined {
    return this.pictures.get(name) ?? undefined
  }

  /** Asks main for the picture of the package `card` names, once. Resolves true when one arrived. */
  async loadPicture (card: PackageCard): Promise<boolean> {
    if (card.hasPicture !== true || this.pictures.has(card.name)) return false
    const asking = this.loading.get(card.name) ?? this.askPicture(card.name).finally(() => { this.loading.delete(card.name) })
    this.loading.set(card.name, asking)
    return await asking
  }

  private async askPicture (name: string): Promise<boolean> {
    let answer: PackagePictureAnswer | undefined
    try {
      answer = await this.ask('packagePicture', { name }) as PackagePictureAnswer | undefined
    } catch {
      return false
    }
    if (answer?.ok !== true) return false
    const picture = vettedIcon(answer.picture)
    this.pictures.set(name, picture ?? null)
    return picture !== undefined
  }

  private async read (): Promise<boolean> {
    this.stale = false
    let answer: PackagesAnswer | undefined
    try {
      answer = await this.ask('packages', { pictures: false }) as PackagesAnswer | undefined
    } catch {
      // The registry is still drawn; the shelf keeps what it had and asks again at the next change.
      this.stale = true
      return false
    }
    const list = answer !== undefined && answer.ok && Array.isArray(answer.packages) ? answer : undefined
    const listed = list !== undefined
    const cards = list?.packages.filter(isCard) ?? []
    const icons = vettedIcons(list?.icons)
    const signature = JSON.stringify([listed, cards, icons])
    const layout = JSON.stringify([listed, cards.map(withoutMarks), icons])
    const changed = !this.known || signature !== this.signature
    this.marksOnly = changed && this.known && layout === this.layout
    this.known = true
    if (changed) this.version += 1
    this.signature = signature
    this.layout = layout
    this.available = listed
    this.cards = cards
    this.icons = icons
    this.forgetChangedPictures(cards)
    return changed
  }

  /** A package whose card changed may have a new picture: the one held is dropped, and asked for again when its card is next in view. A new mark is no new picture. */
  private forgetChangedPictures (cards: readonly PackageCard[]): void {
    const next = new Map(cards.map((card) => [card.name, JSON.stringify(withoutMarks(card))]))
    for (const [name, signature] of next) if (this.cardSignatures.has(name) && this.cardSignatures.get(name) !== signature) this.pictures.delete(name)
    for (const name of this.pictures.keys()) if (!next.has(name)) this.pictures.delete(name)
    this.cardSignatures.clear()
    for (const [name, signature] of next) this.cardSignatures.set(name, signature)
  }
}
