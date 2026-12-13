/*
 * Filing copies by the locations' rules, without scanning them: what an import does with the rows it
 * was told to "Sort by my rules", and what the Storage tab's "Sort them by my rules" does with every
 * copy that has no location yet. Each card goes where Put away's "the location whose rules fit" would
 * send it — the first location in rule order whose rules it fits (storageRules.ts placeFor), and the
 * section and spot inside it (suggestSpot). A location that's full still takes it; the summary says
 * which ones went over their size. Copies no location fits stay with no location.
 *
 * Pure, so it can be tested. Mirrors the Android app's data/RuleFiling.kt rule for rule, with the same
 * tests (tests/collection/ruleFiling.test.ts ↔ RuleFilingTest.kt).
 */
import type { Collection, CollectionEntry, Deck } from '../types/models'
import { spaceOf } from './boxSpace'
import type { ImportedCard } from './importCards'
import { locationKey, type PlaceTarget } from './importPlaces'
import { bestPlaceByRule } from './pullList'
import type { RuleCard } from './storageRules'
import { lentByEntry, lentCopies, lentOf, lentTag, placeCopies, placesOf, unplacedCopies } from './storagePlaces'

/** Copies of one card in [collectionId] to file: [plain] and [foil] of them, judged as [card]. */
export interface RuleFiling { collectionId: string; scryfallId: string; plain: number; foil: number; card: RuleCard }

/** What filing did: copies given a location, by location id; copies no location fits; locations now over their size. */
export interface FiledSummary { placed: Map<string, number>; unfit: number; overSize: string[] }

export const placedCopiesOf = (s: FiledSummary): number => [...s.placed.values()].reduce((n, v) => n + v, 0)

/**
 * [collections] with [filings]' copies given the location their rules pick, each only up to the copies
 * of its entry with no location (plain and foil apart). [toUsd]: a price in the user's money in dollars.
 */
export function fileByRules(collections: Collection[], filings: RuleFiling[], toUsd: (n: number) => number = (n) => n): { collections: Collection[]; summary: FiledSummary } {
  const places = placesOf(collections)
  if (places.length === 0 || filings.length === 0) {
    return { collections, summary: { placed: new Map(), unfit: filings.reduce((n, f) => n + f.plain + f.foil, 0), overSize: [] } }
  }
  let out = collections
  const placed = new Map<string, number>()
  let unfit = 0
  for (const f of filings) {
    for (const [foil, want] of [[false, f.plain], [true, f.foil]] as const) {
      if (want <= 0) continue
      const c = out.find((x) => x.id === f.collectionId)
      const entry = c?.entries.find((e) => e.scryfallId === f.scryfallId)
      if (!c || !entry) { unfit += want; continue }
      const free = unplacedCopies(entry)
      const n = Math.min(want, foil ? free.foil : free.plain)
      if (n <= 0) continue
      const card: RuleCard = { ...f.card, facts: { ...f.card.facts, foil } }
      const best = bestPlaceByRule(places, card.facts, out, card, () => null, toUsd)
      if (!best) { unfit += n; continue }
      const { entry: next, moved } = placeCopies(entry, best.spot, n, foil)
      out = out.map((col) => (col.id !== c.id ? col : { ...col, entries: col.entries.map((e) => (e.scryfallId === f.scryfallId ? next : e)) }))
      placed.set(best.place.id, (placed.get(best.place.id) ?? 0) + moved)
      unfit += n - moved
    }
  }
  const overSize = [...placed.keys()].filter((id) => {
    const p = places.find((x) => x.id === id)
    const space = p ? spaceOf(p, out) : null
    return !!space && space.used > space.size
  })
  return { collections: out, summary: { placed, unfit, overSize } }
}

/**
 * The copies an import leaves to the rules: those of a location value matched to "rule", and — when
 * the blank value ("") is — every copy the file gave no location (no column, or a blank cell).
 */
export function importFilings(collectionId: string, cards: ImportedCard[], targets: Map<string, PlaceTarget>, ruleCard: (c: ImportedCard, foil: boolean) => RuleCard): RuleFiling[] {
  const blankByRule = targets.get('')?.kind === 'rule'
  const out: RuleFiling[] = []
  for (const c of cards) {
    let plain = 0, foil = 0, saidPlain = 0, saidFoil = 0
    for (const l of c.locations ?? []) {
      const key = locationKey(l.value)
      if (key) { if (l.foil) saidFoil += l.qty; else saidPlain += l.qty }
      if (key && targets.get(key)?.kind === 'rule') { if (l.foil) foil += l.qty; else plain += l.qty }
    }
    if (blankByRule) {
      plain += Math.max(0, c.quantity - saidPlain)
      foil += Math.max(0, c.foilQuantity - saidFoil)
    }
    if (plain + foil > 0) out.push({ collectionId, scryfallId: c.card.id, plain, foil, card: ruleCard(c, false) })
  }
  return out
}

/**
 * Every copy with no location yet, in binders the user owns, as filings — less copies out on loan, and
 * none of an entry tagged "lent …". [ruleCard] null: its data isn't here, so it's left as it is.
 */
export function unplacedFilings(collections: Collection[], decks: Deck[], ruleCard: (e: CollectionEntry) => RuleCard | null): RuleFiling[] {
  const lent = lentByEntry(lentCopies(collections, decks))
  const out: RuleFiling[] = []
  for (const c of collections) {
    if (c.type === 'WISHLIST') continue
    for (const e of c.entries) {
      if (lentTag(e)) continue
      const free = unplacedCopies(e)
      const out1 = lentOf(lent, c.id, e)
      const plain = Math.max(0, free.plain - out1.plain)
      const foil = Math.max(0, free.foil - out1.foil)
      if (plain + foil === 0) continue
      const card = ruleCard(e)
      if (!card) continue
      out.push({ collectionId: c.id, scryfallId: e.scryfallId, plain, foil, card })
    }
  }
  return out
}
