import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importIntoPlace, type PlaceImportCard } from '../../src/collection/importIntoPlace.ts'
import { placedCopies } from '../../src/collection/storagePlaces.ts'
import { UNSORTED_COLLECTION_ID, type Collection, type CollectionEntry, type StoragePlace } from '../../src/types/models.ts'

// Importing a list into a storage place: each copy put away there as if it had been scanned. The
// Android app has the same checks — see ImportIntoPlaceTest.kt.

const sol = 'sol-ring'
const bolt = 'bolt'
const card = (id: string, name: string, plain: number, foil = 0): PlaceImportCard =>
  ({ cardId: id, name, plain, foil, newEntry: { scryfallId: id, name, imageUrl: null, quantity: 0, foilQuantity: 0 } })
const entry = (id: string, name: string, quantity: number, places?: CollectionEntry['places']): CollectionEntry =>
  ({ scryfallId: id, name, imageUrl: null, quantity, foilQuantity: 0, ...(places ? { places } : {}) })
const box: StoragePlace = { id: 'box', name: 'Red box', kind: 'BOX', createdAt: 1 }
const shelf: StoragePlace = { id: 'shelf', name: 'Shelf', kind: 'SHELF', createdAt: 2 }
const pile = (entries: CollectionEntry[] = []): Collection[] =>
  [{ id: UNSORTED_COLLECTION_ID, name: 'No binder', entries, createdAt: 0, type: 'DEFAULT', storagePlaces: [box, shelf] } as Collection]
const copiesIn = (cols: Collection[], placeId: string, id: string, foil = false) =>
  cols.flatMap((c) => c.entries).filter((e) => e.scryfallId === id).flatMap(placedCopies).filter((p) => p.placeId === placeId && !!p.foil === foil).reduce((n, p) => n + p.qty, 0)
const owned = (cols: Collection[], id: string) =>
  cols.flatMap((c) => c.entries).filter((e) => e.scryfallId === id).reduce((n, e) => n + e.quantity + (e.foilQuantity ?? 0), 0)

test('cards not owned are added here', () => {
  const { collections, counts } = importIntoPlace(pile(), 'box', [card(sol, 'Sol Ring', 2, 1)])
  assert.deepEqual(counts, { placed: 0, moved: 0, added: 3, alreadyHere: 0 })
  assert.equal(copiesIn(collections, 'box', sol), 2)
  assert.equal(copiesIn(collections, 'box', sol, true), 1)
  assert.equal(owned(collections, sol), 3)
})

test('copies with no location are given this one, and others move here', () => {
  const start = pile([entry(sol, 'Sol Ring', 1), entry(bolt, 'Lightning Bolt', 1, [{ placeId: 'shelf', qty: 1 }])])
  const { collections, counts } = importIntoPlace(start, 'box', [card(sol, 'Sol Ring', 1), card(bolt, 'Lightning Bolt', 2)])
  assert.deepEqual(counts, { placed: 1, moved: 1, added: 1, alreadyHere: 0 })
  assert.equal(copiesIn(collections, 'box', sol), 1)
  assert.equal(copiesIn(collections, 'box', bolt), 2)
  assert.equal(copiesIn(collections, 'shelf', bolt), 0)
  assert.equal(owned(collections, sol), 1)
  assert.equal(owned(collections, bolt), 2)
})

test('importing the same list twice does not double it', () => {
  const list = [card(sol, 'Sol Ring', 3)]
  const once = importIntoPlace(pile(), 'box', list).collections
  const twice = importIntoPlace(once, 'box', list)
  assert.deepEqual(twice.counts, { placed: 0, moved: 0, added: 0, alreadyHere: 3 })
  assert.equal(owned(twice.collections, sol), 3)
})

test('one more than is here is added', () => {
  const once = importIntoPlace(pile(), 'box', [card(sol, 'Sol Ring', 1)]).collections
  const twice = importIntoPlace(once, 'box', [card(sol, 'Sol Ring', 2)])
  assert.deepEqual(twice.counts, { placed: 0, moved: 0, added: 1, alreadyHere: 1 })
  assert.equal(copiesIn(twice.collections, 'box', sol), 2)
})
