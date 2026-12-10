// The scanner off the network, as the phone app does it (ScanViewModel.localLookUp and friends): the
// printing chosen from the card index in the browser, the card shown at once with what the index
// knows of it, its details filled in after; a strip of the versions it looks most like; the title,
// the look and the small print voting on which card it is; and the light. Pure, tested in
// tests/scan/onDevice.test.ts.
import type { IndexEntry, IndexMatch } from './cardIndex'
import type { ScryfallCard } from '../types/scryfall'
import { sameCard } from './sight'

/** Scryfall's picture of printing [id] at [size], straight from its image server — no lookup needed. */
export function scryfallImage(id: string, face = 0, size: 'small' | 'normal' = 'small'): string {
  return `https://cards.scryfall.io/${size}/${face === 1 ? 'back' : 'front'}/${id[0]}/${id[1]}/${id}.jpg`
}

/**
 * A printing from the card index as a card to show until Scryfall's details arrive: name, set, number
 * and picture. [stub] marks it so its details are fetched and it's replaced.
 */
export function stubCard(entry: Pick<IndexEntry, 'id' | 'set' | 'number'>, name: string): ScryfallCard & { stub: true } {
  return {
    id: entry.id,
    name,
    set: entry.set,
    collector_number: entry.number,
    image_uris: { small: scryfallImage(entry.id), normal: scryfallImage(entry.id, 0, 'normal') },
    stub: true,
  }
}

/** Whether [card] is a stand-in still waiting for its details. */
export const isStub = (card: ScryfallCard): boolean => (card as { stub?: boolean }).stub === true

/** One version offered under a scan. */
export interface ScanAlternative {
  id: string
  name: string
  set: string
  number: string
  image: string
  /** Another card altogether, that the picture looks nearly as much like. */
  otherCard: boolean
}

export const STRIP_SIZE = 8
/** Another card is offered when it looks within this much of the best of the card's own printings. */
export const OTHER_CARD_WITHIN = 0.1
export const OTHER_CARDS = 2

const asAlternative = (m: Pick<IndexEntry, 'id' | 'name' | 'set' | 'number' | 'face'>, otherCard = false): ScanAlternative => ({
  id: m.id, name: m.name, set: m.set, number: m.number, image: scryfallImage(m.id, m.face), otherCard,
})

/**
 * The versions to offer under a scan, best first: the one shown, then the card's other printings by
 * how alike they look ([named]), then up to two other cards it looks nearly as much like ([anywhere]).
 */
export function scanAlternatives(shown: ScanAlternative, named: IndexMatch[], anywhere: IndexMatch[]): ScanAlternative[] {
  const out: ScanAlternative[] = [shown]
  const seen = new Set([shown.id])
  for (const m of named) {
    if (out.length >= STRIP_SIZE) break
    if (seen.has(m.id)) continue
    seen.add(m.id)
    out.push(asAlternative(m))
  }
  const best = named[0]?.score ?? -1
  const names = new Set<string>()
  let others = 0
  for (const m of anywhere) {
    if (others >= OTHER_CARDS) break
    if (sameCard(m.name, shown.name) || names.has(m.name) || seen.has(m.id)) continue
    if (named.length > 0 && m.score < best - OTHER_CARD_WITHIN) continue
    names.add(m.name)
    seen.add(m.id)
    out.push(asAlternative(m, true))
    others++
  }
  return out
}

/** A card's printings, as versions to offer when the card index had nothing to go by. */
export function alternativesOf(shown: ScryfallCard, printings: ScryfallCard[]): ScanAlternative[] {
  const card = (c: ScryfallCard): ScanAlternative => ({
    id: c.id, name: c.name, set: c.set ?? '', number: c.collector_number ?? '',
    image: c.image_uris?.small ?? c.card_faces?.[0]?.image_uris?.small ?? scryfallImage(c.id), otherCard: false,
  })
  return [card(shown), ...printings.filter((p) => p.id !== shown.id).slice(0, STRIP_SIZE - 1).map(card)]
}

/**
 * The card, when the title read [readName] and the look plainly says [lookName]: the title, the look
 * and the small print ([printedName], the card its set code and number name, if read) vote. The look
 * wins with the small print beside it, or over a title that was only near a name; a title read letter
 * for letter ([exactTitle]) that the small print doesn't contradict stands.
 */
export function cardVote(readName: string, exactTitle: boolean, lookName: string, printedName: string | null): string {
  const printed = printedName === null ? null : sameCard(printedName, lookName) ? lookName : sameCard(printedName, readName) ? readName : null
  if (printed === lookName) return lookName
  if (printed === readName) return readName
  return exactTitle ? readName : lookName
}

/**
 * How many reads of the same title running a card needs: a card's whole name letter for letter
 * ([score] 1), one; a close match, two; anything else, the mode's usual [steady].
 */
export function readsNeeded(steady: number, score: number | null): number {
  if (score === null) return steady
  if (score >= 1) return 1
  if (score >= NEAR_NAME) return Math.min(2, steady)
  return steady
}

/** A name match this close (cardNames.ts scores) is a letter or two off. */
export const NEAR_NAME = 0.85

/** How the card in the guide is lit: its mean brightness (0–255) and the share of it blown out white. */
export interface LightReading { brightness: number; glare: number }

/** A pixel this bright in every channel is glare: nothing printed on a card is that white. */
export const GLARE_LEVEL = 245

/** Measures RGBA pixels [data] (ImageData.data). */
export function lightOf(data: ArrayLike<number>): LightReading {
  const n = Math.floor(data.length / 4)
  if (n === 0) return { brightness: 128, glare: 0 }
  let sum = 0
  let blown = 0
  for (let i = 0; i < n * 4; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    sum += (r * 299 + g * 587 + b * 114) / 1000
    if (r >= GLARE_LEVEL && g >= GLARE_LEVEL && b >= GLARE_LEVEL) blown++
  }
  return { brightness: sum / n, glare: blown / n }
}

export type LightAction = 'none' | 'torch-on' | 'torch-off' | 'glare-hint' | 'dark-hint'

/**
 * What to do about the light, look by look — the phone app's AutoLight. The torch comes on by itself
 * once the card has been too dark for a while; if it then puts glare on the card, it goes off again and
 * rests. Once the person switches the light themselves, it's theirs for the rest of the scan.
 */
export class AutoLight {
  static readonly DARK_BELOW = 60
  static readonly DARK_FOR_MS = 1200
  static readonly GLARE_ABOVE = 0.04
  static readonly GLARE_FOR_MS = 900
  static readonly HINT_EVERY_MS = 6000
  static readonly REST_AFTER_GLARE_MS = 20000

  private darkSince = -1
  private glareSince = -1
  private lastHint = -Infinity
  private autoOn = false
  private restUntil = -Infinity
  private personChose = false

  personToggled(): void {
    this.personChose = true
    this.autoOn = false
  }

  get torchIsAuto(): boolean { return this.autoOn }

  onLook(light: LightReading, now: number, torchOn: boolean, hasTorch: boolean): LightAction {
    if (light.glare > AutoLight.GLARE_ABOVE) { if (this.glareSince < 0) this.glareSince = now } else this.glareSince = -1
    if (this.glareSince >= 0 && now - this.glareSince >= AutoLight.GLARE_FOR_MS) {
      this.glareSince = now
      if (this.autoOn && torchOn) {
        this.autoOn = false
        this.restUntil = now + AutoLight.REST_AFTER_GLARE_MS
        return 'torch-off'
      }
      if (now - this.lastHint >= AutoLight.HINT_EVERY_MS) { this.lastHint = now; return 'glare-hint' }
      return 'none'
    }
    if (light.brightness < AutoLight.DARK_BELOW && !torchOn) { if (this.darkSince < 0) this.darkSince = now } else this.darkSince = -1
    if (this.darkSince >= 0 && now - this.darkSince >= AutoLight.DARK_FOR_MS) {
      this.darkSince = now
      if (hasTorch && !this.personChose && now >= this.restUntil) { this.autoOn = true; return 'torch-on' }
      if (now - this.lastHint >= AutoLight.HINT_EVERY_MS) { this.lastHint = now; return 'dark-hint' }
    }
    return 'none'
  }
}
