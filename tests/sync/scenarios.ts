// Sync scenarios: two or three devices editing, syncing, failing and racing, checked against what
// each device and the server end up with. Run against both servers (see sync.test.ts and
// sync-cas.test.ts). The Android app's SyncCoreTest.kt runs the same cases.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSim, sortedCards } from './harness.ts'
import { withHistory } from '../../src/decks/deckHistory.ts'

export function syncScenarios(cas: boolean) {
  const sim = createSim(cas)
  const casOnly = cas ? {} : { skip: 'needs push_library_items_v2 (compare-and-swap)' }

  // A library that goes missing wholesale — storage cleared, a browser's data wiped, a backup half
  // restored — used to be read as "the user deleted all of this" and empty the account, taking every
  // card list with it (the server keeps no copy of a deleted item).
  test('a device whose decks all vanished fills back up instead of emptying the account', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]])
    sim.setDeck('A', 'd2', [['y', 2]])
    sim.setDeck('A', 'd3', [['z', 3]])
    await sim.settle('A', 'B')

    // A's decks are gone from under it, bookkeeping and binders intact, and nothing deleted them.
    sim.loseDecks('A')
    await sim.settle('A')

    assert.equal(sim.server('d1'), 'x1')
    assert.equal(sim.server('d2'), 'y2')
    assert.equal(sim.server('d3'), 'z3')
    assert.equal(sim.show('A', 'd1'), 'x1')
    assert.equal(sim.show('A', 'd3'), 'z3')
    // And the other device never hears about a deletion.
    await sim.settle('B')
    assert.equal(sim.show('B', 'd2'), 'y2')
  })

  test('deleting decks by hand still reaches the other device', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]])
    sim.setDeck('A', 'd2', [['y', 2]])
    await sim.settle('A', 'B')
    sim.removeDeck('A', 'd1')
    await sim.settle('A', 'B')
    assert.equal(sim.server('d1'), '(deleted)')
    assert.equal(sim.show('B', 'd1'), '(none)')
    assert.equal(sim.show('B', 'd2'), 'y2')
  })

  test('deleting the only deck there is still counts as a deletion', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]])
    await sim.settle('A', 'B')
    sim.removeDeck('A', 'd1')
    await sim.settle('A', 'B')
    assert.equal(sim.server('d1'), '(deleted)')
    assert.equal(sim.show('B', 'd1'), '(none)')
  })

  test('an edit made twice in a row counts once', async () => {
    sim.reset('A')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A')
    sim.setDeck('A', 'd1', [['x', 2]]); await sim.pass('A')
    sim.setDeck('A', 'd1', [['x', 3]]); await sim.pass('A'); await sim.pass('A')
    assert.equal(sim.show('A'), 'x3')
    assert.equal(sim.server(), 'x3')
  })

  test("another device's edit merges with ours, and ours counts once", async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 2]]); await sim.pass('A')
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]]); await sim.pass('B')
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x2,y1')
    assert.equal(sim.show('B'), 'x2,y1')
  })

  test('a push that fails after a pull keeps what was pulled', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]]); await sim.pass('B')
    sim.setDeck('A', 'd2', [['q', 1]]) // something for A to push
    sim.hooks.failPush = true; await sim.pass('A')
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x1,y1')
    assert.equal(sim.server(), 'x1,y1')
  })

  test('an edit made while a sync is running is merged with what it pulled', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]]); await sim.pass('B')
    await sim.pass('A', (lib) => ({ ...lib, decks: lib.decks.map((d) => ({ ...d, cards: [...d.cards, { ...d.cards[0], scryfallId: 'z', name: 'z' }] })) }))
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x1,y1,z1')
    assert.equal(sim.show('B'), 'x1,y1,z1')
  })

  test('a commander change survives the server reordering keys', async () => {
    sim.reset('A', 'B')
    const commander = (name: string) => ({ scryfallId: name, name, imageUrl: null, quantity: 1, canBeCommander: true, typeLine: 'Legendary Creature' })
    sim.setDeck('A', 'd1', [['x', 1]], { commander: commander('old') }); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]], { commander: commander('new') })
    await sim.sleep()
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]], { commander: sim.library('B').decks[0].commander }); await sim.pass('B')
    await sim.settle('A', 'B')
    assert.equal(sim.library('A').decks[0].commander?.name, 'new')
    assert.equal(sim.library('B').decks[0].commander?.name, 'new')
    assert.equal(sim.show('A'), 'x1,y1')
  })

  test('an edit from a device whose clock is behind still gets through', async () => {
    sim.reset('A', 'B')
    sim.setDeck('B', 'd1', [['x', 1]]); await sim.settle('B', 'A')
    sim.skew.A = -60_000
    sim.setDeck('A', 'd1', [['x', 1], ['z', 1]])
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x1,z1')
    assert.equal(sim.server(), 'x1,z1')
    assert.equal(sim.show('B'), 'x1,z1')
  })

  test('a card removed then added back is not doubled; a deleted deck goes everywhere', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1], ['y', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A')
    sim.setDeck('A', 'd1', [['x', 1], ['y', 1]]); await sim.pass('A')
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x1,y1')
    assert.equal(sim.show('B'), 'x1,y1')
    sim.removeDeck('B', 'd1'); await sim.settle('B', 'A')
    assert.equal(sim.show('A'), '(none)')
    assert.equal(sim.server(), '(deleted)')
  })

  test('a row whose push committed late is still pulled', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('B', 'd2', [['q', 1]]); await sim.pass('B'); await sim.pass('B') // B's cursor moves past everything
    sim.backdate('d1', 3, (row) => {
      row.data = { ...row.data, cards: [...(row.data!.cards as object[]), { scryfallId: 'late', name: 'late', imageUrl: null, quantity: 1 }] }
      row.edited_ms = Date.now()
    })
    await sim.settle('B')
    assert.equal(sim.show('B'), 'x1,late1')
  })

  test('a partly skipped push, then another device building on the part that landed', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); sim.setDeck('A', 'd2', [['q', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 2]]); sim.setDeck('A', 'd2', [['q', 1], ['r', 1]])
    sim.recordEdits('A'); await sim.sleep()
    sim.hooks.beforePush = async () => { sim.setDeck('B', 'd2', [['q', 1], ['s', 1]]); await sim.pass('B') }
    await sim.pass('A')
    await sim.pass('B'); sim.setDeck('B', 'd1', [...sim.cards('B'), ['y', 1]]); await sim.pass('B')
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x2,y1')
    assert.equal(sim.server(), 'x2,y1')
    assert.equal(sim.show('A', 'd2'), 'q1,r1,s1')
  })

  test('a lost push answer, then another device building on it: counts once', casOnly, async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 2]]); sim.hooks.loseResponse = true; await sim.pass('A')
    await sim.pass('B'); sim.setDeck('B', 'd1', [...sim.cards('B'), ['y', 1]]); await sim.pass('B')
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x2,y1')
    assert.equal(sim.server(), 'x2,y1')
  })

  test('a lost push answer on a single device counts once', async () => {
    sim.reset('A')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A')
    sim.setDeck('A', 'd1', [['x', 2]]); sim.hooks.loseResponse = true; await sim.pass('A')
    await sim.settle('A')
    assert.equal(sim.show('A'), 'x2')
    assert.equal(sim.server(), 'x2')
  })

  test('two devices syncing the same deck at once keep both edits', casOnly, async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1], ['a', 1]]); sim.setDeck('B', 'd1', [['x', 1], ['b', 1]])
    sim.recordEdits('A'); await sim.sleep(); sim.recordEdits('B')
    const pulledA = await sim.pullPhase('A'); await sim.sleep()
    const pulledB = await sim.pullPhase('B')
    await sim.pushPhase('A', pulledA)
    await sim.pushPhase('B', pulledB)
    await sim.settle('A', 'B')
    assert.equal(sortedCards(sim.show('A')), 'a1,b1,x1')
    assert.equal(sortedCards(sim.server()), 'a1,b1,x1')
  })

  test('two devices merging onto the same timestamp keep both edits', casOnly, async () => {
    sim.reset('A', 'B', 'C')
    sim.setDeck('C', 'd1', [['x', 1]]); await sim.settle('C', 'A', 'B')
    sim.skew.A = -120_000; sim.skew.B = -120_000
    sim.setDeck('A', 'd1', [['x', 1], ['a', 1]]); sim.setDeck('B', 'd1', [['x', 1], ['b', 1]])
    sim.recordEdits('A'); sim.recordEdits('B')
    sim.setDeck('C', 'd1', [['x', 1], ['c', 1]]); await sim.pass('C')
    const pulledB = await sim.pullPhase('B')
    await sim.pass('A')
    await sim.pushPhase('B', pulledB)
    await sim.settle('A', 'B', 'C')
    assert.equal(sortedCards(sim.server()), 'a1,b1,c1,x1')
  })

  test('the same deck already on two devices, synced for the first time at once, keeps both', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1], ['a', 1]]); sim.setDeck('B', 'd1', [['x', 1], ['b', 1]])
    sim.setDeck('B', 'd9', [['z', 1]])
    const pulledB = await sim.pullPhase('B')
    await sim.sleep()
    await sim.pass('A')
    await sim.pushPhase('B', pulledB)
    await sim.settle('A', 'B')
    assert.equal(sortedCards(sim.show('B')), 'a1,b1,x1')
    assert.equal(sortedCards(sim.server()), 'a1,b1,x1')
  })

  test('reading back our own write keeps the card order', async () => {
    sim.reset('A')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A')
    sim.setDeck('A', 'd1', [['x', 1], ['z', 1], ['a', 1]]); await sim.pass('A')
    assert.equal(sim.show('A'), 'x1,z1,a1')
  })

  test('a deletion re-read from the overlap stays deleted', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.removeDeck('B', 'd1'); await sim.pass('B')
    await sim.pass('A'); await sim.pass('A')
    assert.equal(sim.show('A'), '(none)')
    assert.equal(sim.server(), '(deleted)')
  })

  test('a tab closed after applying a pull, before saving it, loses nothing', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]]); await sim.pass('B')
    sim.recordEdits('A')
    const snapshot = sim.library('A')
    const pulled = await sim.cs.pullChanges(snapshot, sim.cs.loadCloudState(), 'u', 't')
    sim.setLibrary('A', sim.cs.applyRemoteChanges(snapshot, snapshot, pulled.remoteChanges)) // ...and the tab closes
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x1,y1')
    assert.equal(sim.show('B'), 'x1,y1')
    assert.equal(sim.server(), 'x1,y1')
  })

  // ---- Signing out and back in ----

  /** A session ending on its own: kept edits captured, then the library and its bookkeeping removed. */
  const sessionEnds = (dev: string) => {
    sim.recordEdits(dev)
    const rescue = sim.cs.captureRescue(sim.library(dev), sim.cs.loadCloudState(), 'u', Date.now())
    sim.cs.clearCloudState()
    sim.setLibrary(dev, { decks: [], collections: [] })
    return rescue
  }
  /** Signing back in: the first pass pulls the account's library, then the kept edits go back in. */
  const signBackIn = async (dev: string, rescue: ReturnType<typeof sessionEnds>) => {
    await sim.pass(dev)
    if (rescue) sim.setLibrary(dev, sim.cs.applyRescue(sim.library(dev), rescue))
    await sim.pass(dev)
  }

  test("an edit that hadn't synced when the session ended is put back on signing in", async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); await sim.settle('A', 'B')
    sim.setDeck('A', 'd1', [['x', 2]]) // not synced yet...
    const rescue = sessionEnds('A') // ...when the server ends the session
    assert.ok(rescue, 'the unsynced edit is kept')
    sim.setDeck('B', 'd1', [['x', 1], ['y', 1]]); await sim.pass('B') // meanwhile, on another device
    await signBackIn('A', rescue)
    await sim.settle('A', 'B')
    assert.equal(sim.show('A'), 'x2,y1')
    assert.equal(sim.show('B'), 'x2,y1')
    assert.equal(sim.server(), 'x2,y1')
  })

  test('a deletion kept through a sign-out goes through, unless the deck changed elsewhere meanwhile', async () => {
    sim.reset('A', 'B')
    sim.setDeck('A', 'd1', [['x', 1]]); sim.setDeck('A', 'd2', [['q', 1]]); await sim.settle('A', 'B')
    sim.removeDeck('A', 'd1'); sim.removeDeck('A', 'd2')
    const rescue = sessionEnds('A')
    sim.setDeck('B', 'd2', [['q', 1], ['r', 1]]); await sim.pass('B') // d2 edited elsewhere; d1 untouched
    await signBackIn('A', rescue)
    await sim.settle('A', 'B')
    assert.equal(sim.show('A', 'd1'), '(none)')
    assert.equal(sim.server('d1'), '(deleted)')
    assert.equal(sim.show('A', 'd2'), 'q1,r1')
  })

  test('a sign-out cut short (library half-removed) pushes no deletions on signing in again', async () => {
    sim.reset('A')
    sim.setDeck('A', 'd1', [['x', 1]]); sim.setDeck('A', 'd2', [['q', 1]]); await sim.settle('A')
    sim.switchTo('A'); sim.cs.clearCloudState() // bookkeeping goes first...
    sim.removeDeck('A', 'd1') // ...and the tab closes halfway through removing the library
    await sim.settle('A')
    assert.equal(sim.server('d1'), 'x1')
    assert.equal(sim.server('d2'), 'q1')
    assert.equal(sim.show('A', 'd1'), 'x1')
  })

  // Storage places ride in the binders' JSON (collection/storagePlaces.ts). An app from before them
  // drops the keys whenever it saves a binder; this app keeps its own and puts them back.
  const unsorted = (entries: object[], places?: object[]) =>
    ({ id: 'unsorted', name: 'Unsorted', createdAt: 0, type: 'OWNED', entries, ...(places ? { storagePlaces: places } : {}) }) as unknown as cs.Library['collections'][number]
  const card = (id: string, quantity: number, places?: object[]) => ({ scryfallId: id, name: id, imageUrl: null, quantity, foilQuantity: 0, ...(places ? { places } : {}) })
  const redBox = { id: 'red', name: 'Red box', kind: 'BOX', createdAt: 1 }

  test("an older app's save of a binder doesn't lose where its cards are kept", async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [unsorted([card('x', 2, [{ placeId: 'red', qty: 2 }])], [redBox])] })
    await sim.settle('A', 'B')
    // B is an older app: it reads the binder without the keys it doesn't know, and saves it so.
    sim.setLibrary('B', { decks: [], collections: [unsorted([card('x', 2), card('y', 1)])] })
    await sim.pass('B')
    assert.equal((sim.collectionRow('unsorted')!.data as { storagePlaces?: unknown }).storagePlaces, undefined)
    await sim.settle('A')
    const a = sim.library('A').collections[0]
    assert.deepEqual(a.storagePlaces, [redBox])
    assert.deepEqual(a.entries.map((e) => [e.scryfallId, e.places]), [['x', [{ placeId: 'red', qty: 2 }]], ['y', undefined]])
    // ...and they're back on the server for every other device.
    const row = sim.collectionRow('unsorted')!.data as { storagePlaces?: unknown; entries: { places?: unknown }[] }
    assert.deepEqual(row.storagePlaces, [redBox])
    assert.deepEqual(row.entries[0].places, [{ placeId: 'red', qty: 2 }])
  })

  // When a place was last checked (StoragePlace.lastChecked, collection/placeCheck.ts) rides on the
  // place: an app from before it drops the key when it saves the pile, and this app keeps the check.
  test("an older app's save of a location doesn't lose when it was last checked", async () => {
    const checked = { ...redBox, lastChecked: 1_790_000_000_000 }
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [unsorted([card('x', 2, [{ placeId: 'red', qty: 2 }])], [checked])] })
    await sim.settle('A', 'B')
    // B is an older app: it renames the box and saves the place without the key it doesn't know.
    sim.setLibrary('B', { decks: [], collections: [unsorted([card('x', 2, [{ placeId: 'red', qty: 2 }])], [{ ...redBox, name: 'Red box, top' }])] })
    await sim.pass('B')
    await sim.settle('A')
    const a = sim.library('A').collections[0]
    assert.deepEqual(a.storagePlaces, [{ ...checked, name: 'Red box, top' }])
    const row = sim.collectionRow('unsorted')!.data as { storagePlaces?: unknown }
    assert.deepEqual(row.storagePlaces, [{ ...checked, name: 'Red box, top' }])
  })

  // Loans ride on the Unsorted pile (Collection.loans, collection/loans.ts): an app from before them
  // drops the key when it saves the pile, and this app keeps its loans and puts them back.
  const loan = { id: 'L1', to: 'Sam', lentAt: 1_790_000_000_000, cards: [{ name: 'x', scryfallId: 'x', qty: 1, collectionId: 'unsorted', placeId: 'red' }] }
  test("an older app's save of the pile doesn't lose the loans", async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2, [{ placeId: 'red', qty: 1 }])], [redBox]), loans: [loan] }] })
    await sim.settle('A', 'B')
    // B knows places but not loans: it renames the box and saves the pile without the key.
    sim.setLibrary('B', { decks: [], collections: [unsorted([card('x', 2, [{ placeId: 'red', qty: 1 }])], [{ ...redBox, name: 'Red box, top' }])] })
    await sim.pass('B')
    await sim.settle('A')
    const a = sim.library('A').collections[0]
    assert.deepEqual(a.loans, [loan])
    assert.equal(a.storagePlaces?.[0].name, 'Red box, top')
    assert.deepEqual((sim.collectionRow('unsorted')!.data as { loans?: unknown }).loans, [loan])
  })

  test('a card got back on one device and a loan made on another keep both', async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), loans: [loan] }] })
    await sim.settle('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2, [{ placeId: 'red', qty: 1 }])], [redBox]), loans: [{ ...loan, cards: [{ ...loan.cards[0], back: 1 }], returnedAt: 5 }] }] })
    const other = { id: 'L2', to: 'Priya', lentAt: 1_790_000_000_001, cards: [{ name: 'x', scryfallId: 'x', qty: 1, collectionId: 'unsorted' }] }
    sim.setLibrary('B', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), loans: [loan, other] }] })
    await sim.settle('A', 'B', 'A')
    for (const d of ['A', 'B']) {
      const loans = sim.library(d).collections[0].loans!
      assert.deepEqual(loans.map((l) => `${l.id} ${l.cards[0].back ?? 0} ${l.returnedAt ?? '-'}`), ['L1 1 5', 'L2 0 -'])
    }
  })

  // Gear rides on the Unsorted pile too (Collection.gear, collection/gear.ts): an older app's save of
  // the pile keeps it, and two devices' gear merges item by item.
  const sleeves = { id: 'G1', kind: 'SLEEVES' as const, name: 'Black matte sleeves', count: 38, usedBy: ['d1'], createdAt: 1 }
  test("an older app's save of the pile doesn't lose the gear", async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), gear: [sleeves] }] })
    await sim.settle('A', 'B')
    sim.setLibrary('B', { decks: [], collections: [unsorted([card('x', 2)], [{ ...redBox, name: 'Red box, top' }])] })
    await sim.pass('B')
    await sim.settle('A')
    const a = sim.library('A').collections[0]
    assert.deepEqual(a.gear, [sleeves])
    assert.equal(a.storagePlaces?.[0].name, 'Red box, top')
    assert.deepEqual((sim.collectionRow('unsorted')!.data as { gear?: unknown }).gear, [sleeves])
  })

  test('gear added on one device and changed on another keeps both', async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), gear: [sleeves] }] })
    await sim.settle('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), gear: [{ ...sleeves, count: 20 }] }] })
    const box = { id: 'G2', kind: 'DECK_BOX' as const, name: 'Red', count: 1, holds: 'd1', createdAt: 2 }
    sim.setLibrary('B', { decks: [], collections: [{ ...unsorted([card('x', 2)], [redBox]), gear: [sleeves, box] }] })
    await sim.settle('A', 'B', 'A')
    for (const d of ['A', 'B']) {
      assert.deepEqual(sim.library(d).collections[0].gear!.map((g) => `${g.id} ${g.count}`), ['G1 20', 'G2 1'])
    }
  })

  test('copies given locations on two devices at once keep both', async () => {
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [unsorted([card('x', 3)], [redBox])] })
    await sim.settle('A', 'B')
    sim.setLibrary('A', { decks: [], collections: [unsorted([card('x', 3, [{ placeId: 'red', qty: 1 }])], [redBox])] })
    await sim.pass('A')
    sim.setLibrary('B', { decks: [], collections: [unsorted([card('x', 3, [{ placeId: 'red', qty: 1, section: 'Red' }])], [redBox])] })
    await sim.settle('B', 'A')
    for (const dev of ['A', 'B']) {
      // Lines added on both sides come in key order, the same on every device.
      assert.deepEqual(sim.library(dev).collections[0].entries[0].places, [{ placeId: 'red', qty: 1, section: 'Red' }, { placeId: 'red', qty: 1 }])
    }
  })

  // Where a deck's copies came from (Deck.cameFrom, collection/pullList.ts) rides in the deck's JSON
  // the same way: an app from before it drops the key when it saves the deck, and this app puts it back.
  test("an older app's save of a deck doesn't lose where its cards came from", async () => {
    const built = (name: string, cameFrom?: object[]) =>
      ({ id: 'd1', name, commander: null, partnerCommander: null, cards: [{ scryfallId: 'a', name: 'Sol Ring', imageUrl: null, quantity: 1, canBeCommander: false, typeLine: null, partnerAbility: null }],
        gameMode: 'COMMANDER', createdAt: 1, tags: [], gameResults: [], ownership: 'PHYSICAL', ...(cameFrom ? { cameFrom } : {}) }) as unknown as cs.Library['decks'][number]
    const line = { name: 'Sol Ring', placeId: 'red', qty: 1 }
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [built('Krenko', [line])], collections: [] })
    await sim.settle('A', 'B')
    // B is an older app: it reads the deck without the key it doesn't know, renames it and saves it so.
    sim.setLibrary('B', { decks: [built('Krenko goblins')], collections: [] })
    await sim.pass('B')
    assert.equal((sim.row('d1')!.data as { cameFrom?: unknown }).cameFrom, undefined)
    await sim.settle('A')
    const a = sim.library('A').decks[0]
    assert.equal(a.name, 'Krenko goblins')
    assert.deepEqual(a.cameFrom, [line])
    assert.deepEqual((sim.row('d1')!.data as { cameFrom?: unknown }).cameFrom, [line])
  })

  // Which binders a deck card's copies are in (DeckCardEntry.binders, decks/binderRefs.ts) rides the
  // same way: an app from before it saves the deck's cards without the key, and this app puts it back.
  test("an older app's save of a deck doesn't lose which binders its cards' copies are in", async () => {
    const built = (name: string, binders?: object[]) =>
      ({ id: 'd1', name, commander: null, partnerCommander: null,
        cards: [{ scryfallId: 'a', name: 'Sol Ring', imageUrl: null, quantity: 2, canBeCommander: false, typeLine: null, partnerAbility: null, ...(binders ? { binders } : {}) }],
        gameMode: 'COMMANDER', createdAt: 1, tags: [], gameResults: [], ownership: 'PHYSICAL' }) as unknown as cs.Library['decks'][number]
    const refs = [{ id: 'b1', qty: 1 }, { id: 'b2', qty: 1 }]
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [built('Krenko', refs)], collections: [] })
    await sim.settle('A', 'B')
    assert.deepEqual(sim.library('B').decks[0].cards[0].binders, refs)
    // B is an older app: it renames the deck and saves its cards without the key it doesn't know.
    sim.setLibrary('B', { decks: [built('Krenko goblins')], collections: [] })
    await sim.pass('B')
    await sim.settle('A')
    const a = sim.library('A').decks[0]
    assert.equal(a.name, 'Krenko goblins')
    assert.deepEqual(a.cards[0].binders, refs)
    assert.deepEqual((sim.row('d1')!.data as { cards: { binders?: unknown }[] }).cards[0].binders, refs)
  })

  // The primer, folder, archive flag, companion and categories (decks/deckExtras.ts) ride the same way.
  test("an older app's save of a deck doesn't lose its primer, folder or categories", async () => {
    const built = (name: string, extras: object = {}, categories?: string[]) =>
      ({ id: 'd1', name, commander: null, partnerCommander: null,
        cards: [{ scryfallId: 'a', name: 'Sol Ring', imageUrl: null, quantity: 1, canBeCommander: false, typeLine: null, partnerAbility: null, ...(categories ? { categories } : {}) }],
        gameMode: 'COMMANDER', createdAt: 1, tags: [], gameResults: [], ownership: 'PHYSICAL', ...extras }) as unknown as cs.Library['decks'][number]
    const extras = { description: '## Plan\n[[Sol Ring]] first', folder: 'Cube', archived: true, companion: 'Yorion, Sky Nomad', categoryTargets: { Ramp: 10 } }
    sim.reset('A', 'B')
    sim.setLibrary('A', { decks: [built('Krenko', extras, ['Ramp'])], collections: [] })
    await sim.settle('A', 'B')
    assert.equal(sim.library('B').decks[0].description, '## Plan\n[[Sol Ring]] first')
    // B is an older app: it saves the deck without the keys it doesn't know.
    sim.setLibrary('B', { decks: [built('Krenko goblins')], collections: [] })
    await sim.pass('B')
    await sim.settle('A')
    const a = sim.library('A').decks[0]
    assert.equal(a.name, 'Krenko goblins')
    assert.equal(a.description, '## Plan\n[[Sol Ring]] first')
    assert.equal(a.folder, 'Cube')
    assert.equal(a.archived, true)
    assert.equal(a.companion, 'Yorion, Sky Nomad')
    assert.deepEqual(a.categoryTargets, { Ramp: 10 })
    assert.deepEqual(a.cards[0].categories, ['Ramp'])
    assert.equal((sim.row('d1')!.data as { folder?: unknown }).folder, 'Cube')
  })

  // The deck history (decks/deckHistory.ts) rides in the deck's JSON too: two devices' entries end up
  // on both, once each, and an older app's save leaves it as it was.
  test("both devices' history entries end up on both, once each; an older app's save keeps them", async () => {
    const card = (name: string) => ({ scryfallId: name, name, imageUrl: null, quantity: 1, canBeCommander: false, typeLine: null, partnerAbility: null })
    const deckOf = (names: string[], extra: object = {}) =>
      ({ id: 'd1', name: 'Meren', commander: null, partnerCommander: null, cards: names.map(card),
        gameMode: 'COMMANDER', createdAt: 1, tags: [], gameResults: [], ownership: 'VIRTUAL', ...extra }) as unknown as cs.Library['decks'][number]
    let id = 0
    const ctx = (now: number, dev: string) => ({ now, from: 'web' as const, dev, newId: () => `h${++id}` })
    sim.reset('A', 'B')
    const start = withHistory(deckOf(['x']), deckOf(['x', 'y']), ctx(1_000, 'a'))
    sim.setLibrary('A', { decks: [start], collections: [] })
    await sim.settle('A', 'B')
    sim.setLibrary('A', { decks: [withHistory(start, { ...start, cards: [...start.cards, card('z')] }, ctx(2_000_000, 'a'))], collections: [] })
    await sim.pass('A')
    sim.setLibrary('B', { decks: [withHistory(start, { ...start, cards: [...start.cards, card('w')] }, ctx(2_100_000, 'b'))], collections: [] })
    await sim.settle('B', 'A')
    const a = sim.library('A').decks[0]
    const b = sim.library('B').decks[0]
    assert.deepEqual(a.history, b.history)
    assert.equal(a.history!.length, 4)
    assert.equal(new Set(a.history!.map((e) => e.id)).size, 4)
    // B is an older app now: it saves the deck without the history.
    const { history: _h, ...older } = { ...b, name: 'Meren of Clan Nel Toth' }
    sim.setLibrary('B', { decks: [older as cs.Library['decks'][number]], collections: [] })
    await sim.pass('B')
    await sim.settle('A')
    assert.equal(sim.library('A').decks[0].name, 'Meren of Clan Nel Toth')
    assert.deepEqual(sim.library('A').decks[0].history, a.history)
    assert.equal((sim.row('d1')!.data as { history?: unknown[] }).history!.length, 4)
  })

  test('whose library is it', () => {
    assert.equal(sim.cs.libraryIsAnotherAccounts(null, 'u'), false) // never synced: the browser's own
    assert.equal(sim.cs.libraryIsAnotherAccounts('u', 'u'), false)
    assert.equal(sim.cs.libraryIsAnotherAccounts('v', 'u'), true)
    assert.equal(sim.cs.libraryIsAnotherAccounts('v', null), true)
    assert.equal(sim.cs.leftoverFromSignOut(false, 'u', false), true) // nobody signed in, yet an account's library
    assert.equal(sim.cs.leftoverFromSignOut(true, 'u', false), false)
    assert.equal(sim.cs.leftoverFromSignOut(false, null, false), false)
    assert.equal(sim.cs.leftoverFromSignOut(false, 'u', true), false) // waiting on "this browser already has a library"
  })
}
