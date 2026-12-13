import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileByRules, importFilings, unplacedFilings, type RuleFiling } from '../../src/collection/ruleFiling.ts'
import { suggestTargets, type PlaceTarget } from '../../src/collection/importPlaces.ts'
import { ruleCardOfFacts, type RuleCard } from '../../src/collection/storageRules.ts'
import type { CardFacts } from '../../src/collection/storagePlaces.ts'
import type { ImportedCard } from '../../src/collection/importCards.ts'
import type { ScryfallCard } from '../../src/types/scryfall.ts'
import type { Collection, CollectionEntry, CopyPlace, StoragePlace } from '../../src/types/models.ts'

// Filing copies by the locations' rules without scanning them. The Android app has the same checks —
// see RuleFilingTest.kt.

const holdsColour = (c: string) => ({ basic: { type: '', text: '', colors: [c], rarities: [] } })
// Blue box: blue cards, in sections by card type. Red box: red cards. Nothing holds colourless lands.
const blue: StoragePlace = { id: 'blue', name: 'Blue box', kind: 'BOX', createdAt: 1, holds: holdsColour('U'), sectionsBy: { by: 'TYPE' }, sortBy: ['NAME'] }
const red: StoragePlace = { id: 'red', name: 'Red box', kind: 'BOX', createdAt: 2, holds: holdsColour('R'), sortBy: ['NAME'] }

const facts = (name: string, colour: string | null, type: string): CardFacts =>
  ({ name, colors: colour ? [colour] : [], typeLine: type, set: 'm21', colorIdentity: colour ? [colour] : [], rarity: 'common' })
const counterspell = ruleCardOfFacts(facts('Counterspell', 'U', 'Instant'))
const bolt = ruleCardOfFacts(facts('Lightning Bolt', 'R', 'Instant'))
const forest = ruleCardOfFacts(facts('Forest', null, 'Basic Land — Forest'))

const entry = (id: string, quantity: number, foilQuantity = 0, places?: CopyPlace[], userTags: string[] = []): CollectionEntry =>
  ({ scryfallId: id, name: id, imageUrl: null, quantity, foilQuantity, userTags, ...(places ? { places } : {}) })
const library = (entries: CollectionEntry[], places: StoragePlace[] = [blue, red]): Collection[] =>
  [{ id: 'unsorted', name: 'Unsorted', entries, createdAt: 0, type: 'OWNED', storagePlaces: places }]
const linesOf = (cols: Collection[], id: string) => cols[0].entries.find((e) => e.scryfallId === id)?.places ?? []
const filing = (scryfallId: string, plain: number, foil: number, card: RuleCard): RuleFiling => ({ collectionId: 'unsorted', scryfallId, plain, foil, card })

test('each card goes where the rules say, with its section, and the rest waits', () => {
  const cols = library([entry('cs', 2, 1), entry('bolt', 1), entry('forest', 3)])
  const { collections: out, summary } = fileByRules(cols, [filing('cs', 2, 1, counterspell), filing('bolt', 1, 0, bolt), filing('forest', 3, 0, forest)])
  assert.deepEqual(Object.fromEntries(summary.placed), { blue: 3, red: 1 })
  assert.equal(summary.unfit, 3)
  assert.deepEqual(linesOf(out, 'cs').map((p) => [!!p.foil, p.qty]).sort(), [[false, 2], [true, 1]])
  assert.ok(linesOf(out, 'cs').every((p) => p.placeId === 'blue' && p.section === 'Instants'))
  assert.deepEqual(linesOf(out, 'bolt').map((p) => p.placeId), ['red'])
  assert.deepEqual(linesOf(out, 'forest'), [])
})

test("only copies with no location are filed, and one that's full still takes them", () => {
  const small = { ...blue, capacity: 1 }
  const cols = library([entry('cs', 3, 0, [{ placeId: 'red', qty: 1 }])], [small, red])
  const { collections: out, summary } = fileByRules(cols, [filing('cs', 3, 0, counterspell)])
  // One was in the red box already: it stays, and only the other two go to blue.
  assert.deepEqual(Object.fromEntries(summary.placed), { blue: 2 })
  assert.deepEqual(linesOf(out, 'cs').map((p) => [p.placeId, p.qty]), [['red', 1], ['blue', 2]])
  assert.deepEqual(summary.overSize, ['blue'])
})

test('no locations or nothing to file changes nothing', () => {
  const cols = library([entry('cs', 1)], [])
  const r = fileByRules(cols, [filing('cs', 1, 0, counterspell)])
  assert.equal(r.collections, cols)
  assert.equal(r.summary.unfit, 1)
  const none = library([entry('cs', 1)])
  assert.equal(fileByRules(none, []).collections, none)
})

test('an import leaves to the rules the values matched to them, and blank rows', () => {
  const card = (id: string) => ({ id, name: id }) as ScryfallCard
  const cards: ImportedCard[] = [
    // 4 copies: 2 said "Box A" (matched to the rules), 1 said "Binder" (matched to a location), 1 no location.
    { card: card('a'), quantity: 4, foilQuantity: 0, locations: [{ value: 'Box A', qty: 2, foil: false }, { value: 'Binder', qty: 1, foil: false }] },
    // No location column at all.
    { card: card('b'), quantity: 1, foilQuantity: 2 },
  ]
  const rule = (c: ImportedCard): RuleCard => ({ facts: { name: c.card.name } })
  const targets = new Map<string, PlaceTarget>([['box a', { kind: 'rule' }], ['binder', { kind: 'place', placeId: 'x' }], ['', { kind: 'rule' }]])
  const short = (fs: RuleFiling[]) => fs.map((f) => [f.scryfallId, f.plain, f.foil])
  assert.deepEqual(short(importFilings('c', cards, targets, rule)), [['a', 3, 0], ['b', 1, 2]])
  // Blank rows left with no location: only what was matched to the rules.
  const noBlank = new Map(targets); noBlank.delete('')
  assert.deepEqual(short(importFilings('c', cards, noBlank, rule)), [['a', 2, 0]])
  assert.deepEqual(importFilings('c', cards, new Map(), rule), [])
})

test('copies with no location leave out lent ones and cards without data', () => {
  const cols = library([entry('cs', 2, 0, [{ placeId: 'blue', qty: 1 }]), entry('bolt', 1, 0, undefined, ['lent to Sam']), entry('forest', 2)])
  const filings = unplacedFilings(cols, [], (e) => (e.scryfallId === 'forest' ? null : counterspell))
  assert.deepEqual(filings.map((f) => [f.scryfallId, f.plain, f.foil]), [['cs', 1, 0]])
})

test('blank rows go by the rules once there are locations', () => {
  const counts = [{ value: 'Box A', copies: 2 }, { value: '', copies: 3 }]
  assert.deepEqual(suggestTargets(counts, [blue]).get(''), { kind: 'rule' })
  assert.deepEqual(suggestTargets(counts, []).get(''), { kind: 'none' })
  assert.equal(suggestTargets([], [blue]).get(''), undefined)
})
