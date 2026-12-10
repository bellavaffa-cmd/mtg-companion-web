// The scanner off the network, the vote and the light (src/scan/onDevice.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alternativesOf, AutoLight, cardVote, isStub, lightOf, readsNeeded, scanAlternatives, scryfallImage, stubCard, type ScanAlternative } from '../../src/scan/onDevice.ts'
import type { IndexMatch } from '../../src/scan/cardIndex.ts'
import { looksLikeSameCard } from '../../src/scan/scanLogic.ts'

const match = (id: string, name: string, score: number, set = 'abc', number = '1'): IndexMatch =>
  ({ row: 0, id, face: 0, name, set, number, group: 0, score })

test('a stand-in card has the name, set, number and picture, and says it is one', () => {
  const card = stubCard({ id: 'abcdef', set: 'fin', number: '306' }, 'Forest')
  assert.equal(card.name, 'Forest')
  assert.equal(card.collector_number, '306')
  assert.equal(card.image_uris?.small, 'https://cards.scryfall.io/small/front/a/b/abcdef.jpg')
  assert.equal(isStub(card), true)
  assert.equal(isStub({ id: 'x', name: 'y' }), false)
  assert.equal(scryfallImage('abcdef', 1, 'normal'), 'https://cards.scryfall.io/normal/back/a/b/abcdef.jpg')
})

test('the strip shows the scan first, then its printings, then a near look-alike', () => {
  const shown: ScanAlternative = { id: 'p1', name: 'Opt', set: 'xln', number: '65', image: '', otherCard: false }
  const strip = scanAlternatives(shown, [match('p1', 'Opt', 0.9), match('p2', 'Opt', 0.8)], [match('q1', 'Ponder', 0.85), match('q2', 'Ponder', 0.84), match('r1', 'Brainstorm', 0.5)])
  assert.deepEqual(strip.map((a) => a.id), ['p1', 'p2', 'q1'])
  assert.equal(strip[2].otherCard, true)
})

test('printings fetched online make a strip too, the scan first', () => {
  const strip = alternativesOf({ id: 'b', name: 'Opt' }, [{ id: 'a', name: 'Opt' }, { id: 'b', name: 'Opt' }])
  assert.deepEqual(strip.map((a) => a.id), ['b', 'a'])
})

test('the look and the small print outvote the title; an exact title stands against the look alone', () => {
  assert.equal(cardVote('Shack', true, 'Shock', 'Shock'), 'Shock')
  assert.equal(cardVote('Opt', false, 'Ponder', 'Opt'), 'Opt')
  assert.equal(cardVote('Opt', true, 'Ponder', null), 'Opt')
  assert.equal(cardVote('Llanowar Elves', false, 'Llanowar Visionary', null), 'Llanowar Visionary')
})

test('an exact name needs one read, a near one two', () => {
  assert.equal(readsNeeded(3, 1), 1)
  assert.equal(readsNeeded(3, 0.9), 2)
  assert.equal(readsNeeded(3, 0.6), 3)
  assert.equal(readsNeeded(3, null), 3)
})

test('two cards whose names start alike are not the same card', () => {
  assert.equal(looksLikeSameCard('Llanowar Visionary', 'Llanowar Elves'), false)
  assert.equal(looksLikeSameCard('Llanowar Elvez', 'Llanowar Elves'), true)
  assert.equal(looksLikeSameCard('Insectile Aberration', 'Delver of Secrets // Insectile Aberration'), true)
})

test('the light: torch on after a second of dark, off again if it glares, and the person decides once they choose', () => {
  const dark = { brightness: 30, glare: 0 }
  const glary = { brightness: 160, glare: 0.1 }
  const light = new AutoLight()
  assert.equal(light.onLook(dark, 0, false, true), 'none')
  assert.equal(light.onLook(dark, 1300, false, true), 'torch-on')
  light.onLook(glary, 1500, true, true)
  assert.equal(light.onLook(glary, 2500, true, true), 'torch-off')
  light.onLook(dark, 3000, false, true)
  assert.equal(light.onLook(dark, 4300, false, true), 'dark-hint')
  const mine = new AutoLight()
  mine.personToggled()
  mine.onLook(dark, 0, false, true)
  assert.equal(mine.onLook(dark, 1300, false, true), 'dark-hint')
})

test('blown white pixels count as glare', () => {
  const px = new Uint8ClampedArray(400)
  for (let i = 0; i < 100; i++) { const v = i < 10 ? 255 : 64; px.set([v, v, v, 255], i * 4) }
  const r = lightOf(px)
  assert.ok(Math.abs(r.glare - 0.1) < 1e-9)
  assert.ok(r.brightness < 100)
})
