import type { Collection, CollectionEntry } from '../types/models'
import { backImageUrl, cardTags, displayImageUrl } from '../types/scryfall'
import { withCopyDetails } from './copyDetails'
import type { ImportResult } from './importCards'
import { addedHere, cardFactsOf, type CardFacts, placeAndInside, placedCopies, placesOf, putAway, suggestSpot } from './storagePlaces'

/*
 * Import a list into a storage place (a box, a binder place, a deck box, a shelf or any other): a
 * pasted list or a ManaBox-style CSV, put away into the place copy by copy as if each had been
 * scanned there with "Put cards away" (putAway in storagePlaces.ts). A copy the user owns with no
 * place is given this one, a copy in another place moves here, and a card not owned is added to the
 * Unsorted pile, here. Copies the list names that are already here count towards it, so importing
 * the same list twice doesn't double the place.
 *
 * Pure, so it can be tested. Mirrors the Android app's data/ImportIntoPlace.kt, with the same tests
 * (tests/collection/importIntoPlace.test.ts ↔ ImportIntoPlaceTest.kt).
 */

/** What an import into a place did, copy by copy. */
export interface PlaceImportCounts { placed: number; moved: number; added: number; alreadyHere: number }

/** One card to put away: the card, its copies (plain and foil) and how a new entry for it looks. */
export interface PlaceImportCard {
  cardId: string
  name: string
  plain: number
  foil: number
  newEntry: CollectionEntry
  facts?: CardFacts | null
}

export const placeImportTotal = (c: PlaceImportCounts) => c.placed + c.moved + c.added + c.alreadyHere

/**
 * [collections] with [cards] put away into [placeId], and what happened. [factsOf] gives the facts
 * of cards already in the collection, for a box sorted by rule (suggestSpot).
 */
export function importIntoPlace(
  collections: Collection[], placeId: string, cards: PlaceImportCard[],
  factsOf: (e: CollectionEntry) => CardFacts | null = () => null,
): { collections: Collection[]; counts: PlaceImportCounts } {
  let out = collections
  const counts: PlaceImportCounts = { placed: 0, moved: 0, added: 0, alreadyHere: 0 }
  for (const card of cards) {
    for (const foil of [false, true]) {
      const wanted = foil ? card.foil : card.plain
      if (wanted <= 0) continue
      const here = placeAndInside(placesOf(out), placeId)
      let already = 0
      for (const c of out) {
        if (c.type === 'WISHLIST') continue
        for (const e of c.entries) {
          if (e.scryfallId !== card.cardId) continue
          for (const p of placedCopies(e)) if (here.has(p.placeId) && !!p.foil === foil) already += p.qty
        }
      }
      const counted = Math.min(already, wanted)
      counts.alreadyHere += counted
      for (let i = counted; i < wanted; i++) {
        const place = placesOf(out).find((p) => p.id === placeId)
        if (!place) return { collections: out, counts }
        const { spot } = suggestSpot(place, card.facts ?? null, out, factsOf)
        const o = putAway(out, { id: card.cardId, name: card.name }, spot, card.newEntry, foil)
        if (o.result === 'here') {
          // Another printing or copy is here already; the list says there's one more, so add it.
          out = addedHere(out, { id: card.cardId }, spot, card.newEntry, foil).collections
          counts.added++
        } else {
          out = o.collections
          if (o.result === 'placed') counts.placed++
          else if (o.result === 'moved') counts.moved++
          else counts.added++
        }
      }
    }
  }
  return { collections: out, counts }
}

/** The resolved import's cards, ready to put away into a place. */
export function placeImportCards(result: ImportResult): PlaceImportCard[] {
  return result.cards.map((c) => ({
    cardId: c.card.id,
    name: c.card.name,
    plain: c.quantity,
    foil: c.foilQuantity,
    newEntry: withCopyDetails({
      scryfallId: c.card.id, name: c.card.name, imageUrl: displayImageUrl(c.card), quantity: 0, foilQuantity: 0,
      backImageUrl: backImageUrl(c.card), tags: cardTags(c.card),
    }, c.condition ?? null, c.language ?? null),
    facts: cardFactsOf(c.card),
  }))
}

/** What an import into a place did, in a sentence: "12 cards are in Red box now: 8 added, 3 moved here…". */
export function placeImportNote(c: PlaceImportCounts, place: string): string {
  const parts = [
    c.added > 0 ? `${c.added} added` : null,
    c.placed > 0 ? `${c.placed} you had with no location given this one` : null,
    c.moved > 0 ? `${c.moved} moved here from other locations` : null,
    c.alreadyHere > 0 ? `${c.alreadyHere} already here` : null,
  ].filter(Boolean)
  const n = placeImportTotal(c)
  return `${n} ${n === 1 ? 'card is' : 'cards are'} in ${place} now${parts.length ? `: ${parts.join(', ')}.` : '.'}`
}
