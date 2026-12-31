import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withNoSections } from '../../src/collection/storageRules.ts'
import type { Collection, StoragePlace } from '../../src/types/models.ts'

// Locations have no sections: whatever's stored or synced loses them, and nothing else.
// The Android app's StoragePlacesTest has the same rule.

const place = (id: string, more: Partial<StoragePlace>): StoragePlace => ({ id, name: id, kind: 'BOX', createdAt: 1, ...more })
const library = (): Collection[] => [{
  id: 'unsorted', name: 'Unsorted', createdAt: 0, type: 'OWNED',
  entries: [{
    scryfallId: 'bolt', name: 'Lightning Bolt', imageUrl: null, quantity: 4, foilQuantity: 0,
    places: [{ placeId: 'red', qty: 1, section: 'Red' }, { placeId: 'red', qty: 2, section: 'Lands' }, { placeId: 'trade', qty: 1, page: 2, slot: 3 }],
  }],
  storagePlaces: [
    place('red', { sections: ['Red', 'Lands'], sortRule: 'COLOUR' }),
    place('ruled', { sections: ['Creature'], sectionsBy: { by: 'TYPE' }, sortBy: ['MANA_VALUE', 'NAME'], holds: { basic: { type: '', text: '', colors: ['U'], rarities: [] } } }),
    place('plain', { sortRule: 'NAME' }),
    place('trade', { kind: 'BINDER', sortRule: 'COLOUR' }),
  ],
  graded: [{ id: 'g', scryfallId: 'x', name: 'Mox', placeId: 'red', section: 'Slabs', createdAt: 1 }],
  loans: [{ id: 'l', to: 'Sam', createdAt: 1, cards: [{ name: 'Shock', scryfallId: 's', qty: 1, placeId: 'red', section: 'Red' }] }],
} as unknown as Collection]

test('every section goes; cards, counts and orders stay', () => {
  const [c] = withNoSections(library())
  assert.equal(JSON.stringify(c).includes('"section'), false)
  // Two sections of one box become one line; the binder's pocket is untouched.
  assert.deepEqual(c.entries[0].places, [{ placeId: 'red', qty: 3 }, { placeId: 'trade', qty: 1, page: 2, slot: 3 }])
  assert.equal(c.entries[0].quantity, 4)
  const by = new Map(c.storagePlaces!.map((p) => [p.id, p]))
  assert.deepEqual(by.get('red')!.sortBy, ['NAME'])
  assert.deepEqual(by.get('ruled')!.sortBy, ['MANA_VALUE', 'NAME'])
  assert.deepEqual(by.get('ruled')!.holds!.basic!.colors, ['U'])
  assert.equal(by.get('trade')!.sortRule, 'COLOUR')
  assert.equal(c.graded![0].placeId, 'red')
  assert.equal(c.loans![0].cards[0].qty, 1)
})

test('nothing to take out: the very same library, so nothing syncs', () => {
  const once = withNoSections(library())
  assert.equal(withNoSections(once), once)
})
