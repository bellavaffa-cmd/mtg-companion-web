import { countAction } from '../usage/usage'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { getByExactName, getByFuzzyName, getBySetAndNumber, getCardsByIds, getPrintings, OfflineError } from '../api/scryfall'
import { canBeFoil, deckPlace, doneMessage } from '../collection/addTo'
import { goalHits, goalsOf, hitLine } from '../collection/collectionGoals'
import '../collection/goals.css'
import { AddToSheet, type AddTarget } from '../components/AddToSheet'
import { useAddCheck } from '../components/useAddCheck'
import { useUndoBar } from '../components/useUndoBar'
import { Icon } from '../components/Icon'
import { ArtImage, IconButton, PillChip, SegmentedTabs, toArtCrop, useBack } from '../components/kit'
import { Dialog } from '../components/Dialog'
import { PrintingPicker, printingName } from '../components/PrintingPicker'
import { DifferentCardSearch } from '../components/DifferentCardSearch'
import { useLeaveGuard } from '../components/useLeaveGuard'
import { useKeepAwake } from '../components/useKeepAwake'
import { TopBar } from '../components/TopBar'
import { hasTorch, torchConstraints } from '../scan/torch'
import { cardNameIndex, MIN_MATCH } from '../scan/cardNames'
import { guideInVideo } from '../scan/guide'
import { defaultZoom } from '../scan/scanZoom'
import { useScanZoom } from '../components/useScanZoom'
import { loadAutoCamera, useAutoCamera } from '../components/useAutoCamera'
import { ScanZoomControl } from '../components/ScanZoomControl'
import { cameraSignatures, cardShaped, decideInSet, matchPrinting, measurePrintings, type ArtSignature } from '../scan/printingMatch'
import { readCardName, readSmallPrint, STRIP_STYLES, titleReader, type Box, type StripStyle } from '../scan/ocr'
import { flatCanvas, flatSignatures, flattenCard, wholeCard, type FlatCard } from '../scan/flatCard'
import { loadRecognizer, printingAt, recognize, recognizerReady } from '../scan/cardRecognizer'
import type { IndexEntry, IndexMatch } from '../scan/cardIndex'
import { alternativesOf, AutoLight, cardVote, isStub, lightOf, readsNeeded, scanAlternatives, scryfallImage, stubCard, type LightReading, type ScanAlternative } from '../scan/onDevice'
import { cardBySight, choosePrinting, looksLikeAnotherCard, sameCard, smallPrintAgrees, smallPrintStands } from '../scan/sight'
import { regularInSet } from '../collection/printings'
import { confirmRead, parseSetAndNumber, parseSetCode, plainNumber, sameCardName, SCAN_MODES, scanModeOf, ScanTracker, SmallPrintStreak, type ScanMode } from '../scan/scanLogic'
import { appLinkPath, qrReader } from '../scan/qr'
import { copyNumber, grouped, onlyRepeats, repeatedCards, saveNewest, scannedTwiceOver, withPrinting, type ScanRow } from '../scan/scanLog'
import { useSync } from '../sync/SyncContext'
import { cardRecognised, unlockScanAudio } from '../scan/scanFeedback'
import { rarityLabel } from '../scan/scanSounds'
import { UNSORTED_COLLECTION_ID, type StoragePlace } from '../types/models'
import { isLimited } from '../decks/limited'
import { backImageUrl, cardTags, displayImageUrl, type ScryfallCard } from '../types/scryfall'
import { addedHere, cardFactsOf, placesOf, pocketLabel, putAway, suggestSpot, undoPutAway, type PutAwayResult, type PutAwayStep, type Spot } from '../collection/storagePlaces'
import { PlacePicker } from '../collection/StorageTab'
import { placeIdFromLabel } from '../collection/placeLabel'
import { PlaceLabelSheet } from '../collection/PlaceLabelSheet'
import { bestPlaceByRule, pullList, putBackList, rowToTick } from '../collection/pullList'
import { loadPullProgress, loadPutBackProgress, tickRow } from '../collection/pullProgress'
import { setWalkTicks, walkSession } from '../collection/walkSession'
import { reconcile, type CheckScan } from '../collection/placeCheck'
import { loadCheck, saveCheck, type CheckSession } from '../collection/checkSession'
import { nearlyFull, overflowLine, roomLine, spaceOf, spaceRoom } from '../collection/boxSpace'
import '../collection/inventory.css'
import { looseCopies } from '../collection/binderPages'
import { cardsIn, placePath } from '../collection/storagePlaces'
import { fileEveryPile, nextPile, ownedCounts, wantedByDecks, type FiledPiles, type SortScan, type SortSession } from '../collection/sortPiles'
import { loadPiles, loadSort, saveSort } from '../collection/sortSession'
import { SortPilePanel } from '../collection/SortPilePanel'
import {
  apartOf, checkPileCard, deckNeedsOf, derivePiles, fileRecipe, friendWantsOf, goalNeedsOf, HandsFreeCapture, orderedBinders, ownedOf, pileFor, reasonsFor,
  sortCard as sortRecipeCard, spokenPile, type ApartKind, type RecipeChoice, type RecipeCard, type RecipeScan, type SmartContext,
} from '../collection/sortRecipes'
import { loadLastRecipe, loadRecipeSession, loadVoice, saveRecipeSession, sayOutLoud, setLastRecipeId, startRecipeSession, type RecipeSessionState } from '../collection/recipeSession'
import { intoPlaces, isTemplate, recipeLine, recipesOf, type SortRecipe } from '../collection/sortRecipes'
import { needsCardData, placeFor, placeOrderOf, placeRules, ruleCardOf } from '../collection/storageRules'
import { entryFactsOf } from '../collection/storageRulesView'
import { useCardData } from '../collection/cardData'
import { userTagIndex } from '../collection/userTags'
import {
  canLetAppChoose, carryOver, dismissSortTip, entryOf as scannerEntryOf, loadLastMode, PUT_AWAY_BY_RULE, saveLastMode, SCANNER_MODES, scannerStart, sortStart, sortTipSeen,
  type ScannerMode,
} from '../scan/scannerModes'
import '../scan/scannerModes.css'
import { RecipeScanPanel } from '../collection/RecipeScanPanel'
import { tradeMatches, type TradeMatch } from '../social/more'
import { useOverview } from '../social/SocialContext'
import { onlyFoilFinish } from '../scan/scanSounds'
import { useMoney } from '../money/currency'
import { addedMove, putAwayMove } from '../collection/copyHistory'
import { recordMoves } from '../collection/copyHistoryStore'
import { correctionsOf, forgetCorrection, lookupCorrection, markUsed, recordCorrection, withCorrections, type Applied, type ScanReading } from '../scan/scanCorrections'
import '../collection/storage.css'
import { LastScannedPanel, lastScanned, lastScannedSpoken, loadShowLastScanned, type PanelSession } from '../components/LastScannedPanel'
import type { ScanHow } from '../scan/scanCardPanel'

/** A card's shape: the guide box matches it. */
const CARD_ASPECT = 63 / 88
/** A pause between reads, so the phone isn't reading flat out. */
const BETWEEN_READS_MS = 150
/**
 * How long Accurate scanning keeps reading the small print, on fresh frames, once its first goes
 * haven't made it out — glare or blur on the bottom edge often clears a moment later. The card must
 * still be in the guide; a card whose small print reads straight away isn't held up at all.
 */
const SMALL_PRINT_PATIENCE_MS = 1000

/** Frames in a row the title has to fail to read before the card is looked for by sight instead. */
const SIGHT_AFTER_BLANK = 2
/** How often the camera is checked for a QR code. */
const QR_EVERY_MS = 400

type Camera = 'starting' | 'on' | 'denied' | 'unsupported' | 'failed'

/** A row of the list: the same card as foil and non-foil are separate rows. */
/** Scans counted up, so each row stays its own even when the same card comes round twice. */
let nextScanId = 1

/**
 * Printings looked up this session, by card name. Scanning a pile of lands asks after the same
 * eight hundred Plains printings over and over otherwise, and Scryfall is owed better than that.
 */
const printingsByName = new Map<string, Promise<ScryfallCard[]>>()
/** What the scanner decided, in the console while developing (the scan test rig reads it). */
const devLog = (message: string) => { if (import.meta.env.DEV) console.debug(`[ScanTiming] ${message}`) }

/** Printings fetched by id this session, for a card seen by sight more than once. */
const printingById = new Map<string, ScryfallCard>()


/**
 * The pile is kept for this tab while the app is open: a card scanned isn't lost to a reload, a
 * phone's back gesture, or a wander off to look something up.
 */
const PILE_KEY = 'mtgweb_scan_pile'

/** Fast or Accurate, kept on this device for next time. */
const MODE_KEY = 'mtgweb_scan_mode'

/** The zoom last scanned at, kept on this device for next time (see useScanZoom). */
const ZOOM_KEY = 'mtgweb_scan_zoom'

function loadPile(): ScanRow[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(PILE_KEY) ?? '[]') as ScanRow[]
    if (!Array.isArray(rows)) return []
    nextScanId = Math.max(nextScanId, ...rows.map((r) => r.id + 1))
    return rows
  } catch {
    return []
  }
}

/**
 * Every scan is kept. A tab with too little room keeps the newest that fit, and answers how many,
 * so the page can say the rest won't survive a reload (they're still on screen until then).
 */
function savePile(rows: ScanRow[]): number {
  return saveNewest(rows, (keep) => {
    try {
      sessionStorage.setItem(PILE_KEY, JSON.stringify(keep))
      return true
    } catch {
      return false
    }
  })
}

/** Sort a pile's recipe picker, over the camera: loaded when first opened, as /sort is. */
const RecipeSheet = lazy(() => import('./SortRecipesPage').then((m) => ({ default: m.RecipeSheet })))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * The Last scanned panel's scans (components/LastScannedPanel.tsx): kept while the app is open, like
 * the scan ids, so looking at a card's details and coming back finds the panel where it was.
 */
let panelMemory: PanelSession = { rows: [], how: {} }

/** One card put away this session (put-away mode): what happened to it, and how to take it back. */
interface PutAwayRow {
  id: number
  card: ScryfallCard
  /** Where it goes: "Red › around “L”", "Page 3, slot 6". */
  hint: string | null
  /** The section or pocket, short, for the list. */
  where: string
  spot: Spot
  result: PutAwayResult
  label: string
  step: PutAwayStep | null
}

const priceOf = (s: string | null | undefined): number | null => { const n = s ? Number(s) : NaN; return Number.isFinite(n) ? n : null }

/** What a sorting recipe needs to know of a scanned card (collection/sortRecipes.ts). */
const recipeCardOf = (card: ScryfallCard, was?: RecipeCard): RecipeCard => ({
  name: card.name,
  scryfallId: card.id,
  colors: card.colors ?? card.card_faces?.[0]?.colors ?? [],
  colorIdentity: card.color_identity ?? [],
  typeLine: card.type_line ?? card.card_faces?.[0]?.type_line ?? null,
  set: card.set ?? null,
  collectorNumber: card.collector_number ?? null,
  cmc: card.cmc ?? null,
  rarity: card.rarity ?? null,
  usd: priceOf(card.prices?.usd),
  usdFoil: priceOf(card.prices?.usd_foil),
  // The camera can't see foil; a printing that's only foil is. The rest the card's own switches say.
  foil: was?.foil ?? onlyFoilFinish(card.finishes),
  lang: was?.lang ?? 'en',
  played: was?.played ?? false,
})

/** Nothing for the smart piles to go by (not sorting with a recipe). */
const NO_CONTEXT: SmartContext = { deckNeeds: {}, friendWants: {}, binders: [], owned: {} }

/** A scanned card as a new binder entry, with no copies yet — as the scanner's Add to… makes it. */
const entryOf = (card: ScryfallCard) => ({
  scryfallId: card.id, name: card.name, imageUrl: displayImageUrl(card), quantity: 0, foilQuantity: 0,
  backImageUrl: backImageUrl(card), tags: cardTags(card),
})

/**
 * Scan cards with the camera, like the phone app: hold one in the frame and its name is read and
 * looked up; each card goes into a list, and the list is added to a deck or binder in one go.
 * The app's QR codes are read too — a friend's, a life counter seat's, a share link — and opened.
 */
export function ScanPage() {
  const back = useBack('/search')
  const navigate = useNavigate()
  const { addCardToDeck, addCardsToDeck, addCardToSideboard, addEntryToCollection, importIntoCollection, recordUndo, collections, decks, changeStorage } = useSync()
  // Put-away mode (?putAway=<place>): each card scanned is put away into that place at once, rather
  // than gathered into a pile (see collection/storagePlaces.ts).
  const [params, setParams] = useSearchParams()
  const target = placesOf(collections).find((p) => p.id === params.get('putAway')) ?? null
  // Put away's "Let the app choose" (?putAway=RULE): each card goes to the first place in the rule
  // order whose rules fit it and that has room (collection/storageRules.ts).
  const putAwayAuto = !target && params.get('putAway') === PUT_AWAY_BY_RULE
  // The cards in places sorted by more than name (by number, mana value, price, set), so Put away can
  // say "between Counterspell and Cryptic Command".
  const storageIds = useMemo(() => (target || putAwayAuto
    ? placesOf(collections).filter((p) => needsCardData(placeRules(p).sortBy)).flatMap((p) => cardsIn(collections, p.id).map((c) => c.entry.scryfallId))
    : []), [target, putAwayAuto, collections])
  const storageData = useCardData(storageIds)
  const userTags = useMemo(() => userTagIndex(decks, collections), [decks, collections])
  const [session, setSession] = useState<PutAwayRow[]>([])
  const [choosingPlace, setChoosingPlace] = useState(false)
  /**
   * Puts [card] away into the target (or the box whose rule fits it); read by the camera loop, so it
   * always sees the place chosen now. False when no box's rule fits: the card goes in Add cards instead.
   */
  const putAwayCard = useRef<((card: ScryfallCard, id: number) => boolean) | null>(null)
  const putInto = (target: StoragePlace, card: ScryfallCard, id: number) => {
    const got: { row?: PutAwayRow } = {}
    changeStorage((c) => {
      const { spot, hint } = suggestSpot(target, cardFactsOf(card), c, entryFactsOf(storageData))
      const o = putAway(c, card, spot, entryOf(card))
      const where = spot.section ?? (spot.page && spot.slot ? pocketLabel(spot.page, spot.slot) : target.name)
      got.row = { id, card, hint, where, spot, result: o.result, label: o.label, step: o.step }
      return o.collections
    })
    const row = got.row
    if (!row) return
    // The copy's history (collection/copyHistory.ts): put away from where it was, or added here.
    const placesNow = placesOf(collections)
    const fromPlace = row.step?.from ? placesNow.find((p) => p.id === row.step!.from!.placeId) : undefined
    const here = { id: target.id, name: [target.name, row.spot.section].filter(Boolean).join(' › ') }
    if (row.result === 'new') recordMoves([addedMove(Date.now(), { name: card.name, scryfallId: card.id }, 1, here, 'by scanning')])
    else if (row.result !== 'here') recordMoves([putAwayMove(Date.now(), { name: card.name, scryfallId: card.id }, 1, here, fromPlace ? { id: fromPlace.id, name: fromPlace.name } : row.step?.collectionId === UNSORTED_COLLECTION_ID ? { id: '', name: 'No binder' } : null, 'by scanning')])
    setSession((list) => [row, ...list])
    sayCard(`${card.name} — ${row.label}`, card)
  }
  putAwayCard.current = target
    ? (card, id) => { putInto(target, card, id); return true }
    : putAwayAuto
      ? (card, id) => {
        const best = bestPlaceByRule(placesOf(collections), cardFactsOf(card), collections, ruleCardOf(card, false, undefined, userTags.get(card.id) ?? []), entryFactsOf(storageData), (n) => money.toUsd(n), true)
        if (!best) return false
        putInto(best.place, card, id)
        return true
      }
      : null
  // Check mode (?check=<place>): each card scanned is matched against what's listed in that place (or
  // one section of it), live — "belongs here", "should be in Blue", "listed in Krenko deck" — and
  // Finish check opens the results (collection/placeCheck.ts, CheckResultsPage.tsx). The scans are
  // kept in the tab (checkSession.ts), so the results page and a reload see them.
  const checkPlace = placesOf(collections).find((p) => p.id === params.get('check')) ?? null
  const [check, setCheck] = useState<CheckSession | null>(() => {
    const id = params.get('check')
    return id ? loadCheck(id) ?? { placeId: id, section: null, scans: [] } : null
  })
  const checkResult = useMemo(
    () => (check && checkPlace ? reconcile(collections, decks, { placeId: check.placeId, section: check.section }, check.scans) : null),
    [check, checkPlace, collections, decks],
  )
  // The check as it stands, for the camera loop: two cards read close together both count.
  const checkNow = useRef(check)
  const changeCheck = (next: CheckSession) => { checkNow.current = next; saveCheck(next); setCheck(next) }
  const checkCard = useRef<((card: ScryfallCard, exact: boolean) => void) | null>(null)
  checkCard.current = check && checkPlace && !target
    ? (card, exact) => {
      const now = checkNow.current
      if (!now) return
      // The scanner can't see foil, so a scan matches plain or foil copies.
      const scan: CheckScan = { scryfallId: card.id, name: card.name, imageUrl: displayImageUrl(card), foil: null, exact }
      const next = { ...now, scans: [...now.scans, scan] }
      changeCheck(next)
      const line = reconcile(collections, decks, { placeId: next.placeId, section: next.section }, next.scans).lines.at(-1)
      sayCard(`${card.name} — ${line?.label ?? 'scanned'}`, card)
    }
    : null
  // Scan-to-tick mode (?pull=<deck> or ?putBack=<deck>): each card scanned ticks its row on that deck's
  // pull list or put-back list (collection/pullList.ts), kept where the list keeps its ticks.
  // ?walk=1: the Walk this list of a filtered place or the Storage tab (collection/walkSession.ts).
  const tickDeck = decks.find((d) => d.id === (params.get('pull') ?? params.get('putBack'))) ?? null
  const walk = params.has('walk') && !target && !checkPlace ? walkSession() : null
  const tickKind: 'pull' | 'putBack' | 'walk' | null = walk ? 'walk' : !tickDeck || target || checkPlace ? null : params.get('pull') ? 'pull' : 'putBack'
  const [tickCount, setTickCount] = useState<{ done: number; of: number } | null>(null)
  const tickCard = useRef<((card: ScryfallCard) => void) | null>(null)
  tickCard.current = tickKind === 'walk' || (tickDeck && tickKind)
    ? (card) => {
      const walking = tickKind === 'walk' ? walkSession() : null
      const rows: { key: string; name: string; qty: number; source?: { kind: string }; where?: string }[] = walking
        ? walking.list.groups.flatMap((g) => g.rows)
        : tickKind === 'pull'
        ? pullList(tickDeck!, collections, decks).groups.flatMap((g) => g.rows)
        : putBackList(tickDeck!, collections, loadPutBackProgress(tickDeck!.id).mode === 'RULE' ? 'RULE' : 'ORIGIN').groups.flatMap((g) => g.rows)
      const ticked = new Set(walking ? walking.ticked : (tickKind === 'pull' ? loadPullProgress(tickDeck!.id) : loadPutBackProgress(tickDeck!.id)).ticked)
      const row = rowToTick(rows, ticked, card.name)
      const countable = rows.filter((r) => r.source?.kind !== 'missing')
      const of = countable.reduce((n, r) => n + r.qty, 0)
      if (!row) {
        const onList = rows.some((r) => r.name.toLowerCase() === card.name.toLowerCase())
        sayCard(onList ? `${card.name} — already ticked` : `${card.name} isn't on the list`, card)
        return
      }
      if (row.source?.kind === 'deck') {
        sayCard(`${card.name} is only in another deck — tick it on the list to take it`, card)
        return
      }
      const now = walking ? new Set([...ticked, row.key]) : new Set(tickRow(tickKind === 'pull' ? 'pull' : 'putBack', tickDeck!.id, row.key).ticked)
      if (walking) setWalkTicks(now)
      const done = countable.filter((r) => now.has(r.key)).reduce((n, r) => n + r.qty, 0)
      setTickCount({ done, of })
      sayCard(`${card.name} — ticked${row.where ? ` (${row.where})` : ''}`, card)
    }
    : null
  // Sort mode (?sort): each card scanned goes in the first pile whose rule fits it — shown big, in its
  // pile's colour — and Done files every pile at once (collection/sortPiles.ts, SortPilePanel.tsx).
  // The sort is kept in the tab (sortSession.ts), so a reload doesn't lose it.
  const sortMode = params.has('sort') && !target && !checkPlace && !tickKind
  const [sort, setSortState] = useState<SortSession | null>(() => (params.has('sort') ? loadSort() ?? { source: '', rules: loadPiles(collections), newCards: true, scans: [] } : null))
  const sortNow = useRef(sort)
  const setSort = (next: SortSession | null) => { sortNow.current = next; saveSort(next); setSortState(next) }
  const owned = useMemo(() => (sortMode ? ownedCounts(collections, decks) : new Map<string, number>()), [sortMode, collections, decks])
  const wanted = useMemo(() => (sortMode ? wantedByDecks(collections, decks) : new Map<string, { decks: string[]; qty: number }>()), [sortMode, collections, decks])
  const sortCard = useRef<((card: ScryfallCard, id: number) => void) | null>(null)
  sortCard.current = sortMode
    ? (card, id) => {
      const now = sortNow.current ?? { source: '', rules: loadPiles(collections), newCards: true, scans: [] }
      const usd = Number(card.prices?.usd ?? card.prices?.usd_foil)
      const price = Number.isFinite(usd) && (card.prices?.usd || card.prices?.usd_foil) ? usd : null
      const choice = nextPile(now, { name: card.name, rarity: card.rarity, usd: price }, owned, wanted)
      const scan: SortScan = {
        id, scryfallId: card.id, name: card.name, rarity: card.rarity ?? null, usd: price, facts: cardFactsOf(card), entry: entryOf(card),
        pile: choice?.index ?? -1, why: choice?.why ?? '', ...(choice && choice.decks.length > 0 ? { decks: choice.decks } : {}),
      }
      setSort({ ...now, scans: [...now.scans, scan] })
      sayCard(choice ? `${card.name} — pile ${choice.index + 1}` : `${card.name} — no pile fits`, card)
    }
    : null
  const fileSort = () => {
    const now = sortNow.current
    if (!now || now.scans.length === 0) return
    const at = Date.now()
    let filed: FiledPiles | null = null
    changeStorage((c) => { filed = fileEveryPile(c, now); return filed.collections })
    const done = filed as FiledPiles | null
    if (done) {
      const placeOf = (id: string | undefined) => (id ? placesOf(done.collections).find((p) => p.id === id) ?? null : null)
      recordMoves(done.steps.map(({ scan, step, to }) => {
        const place = placeOf(step?.to.placeId)
        const where = place ? { id: place.id, name: to } : null
        return now.newCards || !step
          ? addedMove(at, scan, 1, where, now.source.trim() || undefined)
          : putAwayMove(at, scan, 1, where ?? { id: '', name: to }, step.from ? placeOf(step.from.placeId) : null, 'sorting a pile')
      }))
    }
    const n = now.scans.length
    setSort({ ...now, scans: [] })
    showUndo({ message: `Filed ${n} ${n === 1 ? 'card' : 'cards'}${now.source.trim() ? ` from ${now.source.trim()}` : ''}` })
  }
  // Recipe mode (?recipe): sorting with a recipe (collection/sortRecipes.ts) — each card goes in its
  // pile, shown big and said out loud, and taken without a tap when the recipe's switch says so
  // (HandsFreeCapture). The sort is kept in this browser (recipeSession.ts), so a restart doesn't lose
  // it; Done opens what went where (SortRecipesPage.tsx's summary). With a pile to check, each card is
  // checked against that pile instead.
  const recipeMode = params.has('recipe') && !target && !checkPlace && !tickKind && !sortMode
  const money = useMoney()
  const [recipe, setRecipeState] = useState<RecipeSessionState | null>(() => (params.has('recipe') ? loadRecipeSession() : null))
  const recipeNow = useRef(recipe)
  const setRecipe = (next: RecipeSessionState | null) => { recipeNow.current = next; saveRecipeSession(next); setRecipeState(next) }
  const voice = useMemo(loadVoice, [])
  /** Read by the camera loop: whether cards are taken without a tap. Null when not sorting with a recipe. */
  const handsFreeOn = useRef<boolean | null>(null)
  handsFreeOn.current = recipeMode && recipe ? voice.auto : null
  const handsFree = useRef(new HandsFreeCapture())
  const sortingWith = recipe?.recipe
  const derived = useMemo(() => (sortingWith ? derivePiles(sortingWith, (n) => money.formatLocal(n, Number.isInteger(n))) : null), [sortingWith, money])
  const [matches, setMatches] = useState<TradeMatch[]>([])
  const { person } = useOverview()
  useEffect(() => {
    if (!recipeMode) return
    let off = false
    tradeMatches().then((m) => { if (!off) setMatches(m) }).catch(() => { /* signed out or offline: no friends' wants */ })
    return () => { off = true }
  }, [recipeMode])
  const binderIds = useMemo(() => (recipeMode
    ? placesOf(collections).filter((p) => p.kind === 'BINDER' && p.sortRule).flatMap((p) => cardsIn(collections, p.id).map((c) => c.entry.scryfallId))
    : []), [recipeMode, collections])
  const binderData = useCardData(binderIds)
  const smart = useMemo<SmartContext>(() => {
    if (!recipeMode) return NO_CONTEXT
    const binders = orderedBinders(collections, (id) => { const c = binderData?.get(id); return c ? cardFactsOf(c) : null })
    return {
      deckNeeds: deckNeedsOf(collections, decks),
      friendWants: friendWantsOf(matches, (id) => { const p = person(id); return p ? p.display_name || p.username : null }),
      binders,
      owned: ownedOf(collections, decks),
      goals: goalNeedsOf(goalsOf(collections), collections, decks, binders),
    }
  }, [recipeMode, collections, decks, matches, binderData, person])
  /** The cards of this sort as Scryfall has them, by scan, for Wrong card? and Put in deck now. */
  const recipeCards = useRef(new Map<number, ScryfallCard>())
  const [wrongCard, setWrongCard] = useState(false)
  const [pickingRecipeArt, setPickingRecipeArt] = useState(false)
  /** The pile in words, said out loud and buzzed: a smart pile buzzes twice. */
  const announce = (pileNumber: number, reason: RecipeScan['reason'], name: string) => {
    const pile = derived?.piles.find((p) => p.number === pileNumber)
    if (!pile) return
    if (voice.speak) sayOutLoud(spokenPile(pile, reason ?? null))
    navigator.vibrate?.(reason ? [40, 60, 40] : 30)
    setStatusRarity(null)
    setStatus(`Pile ${pile.number}, ${pile.name} — ${name}`)
  }
  const recipeCard = useRef<((card: ScryfallCard, id: number) => void) | null>(null)
  recipeCard.current = recipeMode && recipe && derived
    ? (card, id) => {
      const now = recipeNow.current
      if (!now || !derived) return
      handsFree.current.captured(card.name)
      // Checking a pile: does this card belong in it?
      if (now.checking) {
        const c = now.checking
        const verdict = checkPileCard(derived, now.scans, c.pile, c.checked, card.name)
        setRecipe({ ...now, checking: { ...c, checked: verdict.belongs ? [...c.checked, card.name] : c.checked, flagged: verdict.belongs ? c.flagged : [...c.flagged, { name: card.name, line: verdict.line }] } })
        if (voice.speak) sayOutLoud(verdict.belongs ? 'Belongs' : verdict.goes ? `No — pile ${verdict.goes}` : "No — not sorted")
        navigator.vibrate?.(verdict.belongs ? 30 : [80, 60, 80])
        setStatus(`${card.name} — ${verdict.line}`)
        return
      }
      // Into my storage: the place with rules the card goes to (storageRules.ts), when the recipe sorts into places.
      const into = intoPlaces(now.recipe) ? placeFor(placesOf(collections), placeOrderOf(collections), ruleCardOf(card, false, undefined, userTags.get(card.id) ?? []), () => true, (n) => money.toUsd(n)) : null
      const rc: RecipeCard = { ...recipeCardOf(card), ...(into ? { place: into.id } : {}) }
      // A card already put with its deck is in the collection now, so the collection counts it, not the sort.
      const choice = sortRecipeCard(now.recipe, derived, smart, rc, now.scans.filter((x) => !x.filed), money.rate)
      recipeCards.current.set(id, card)
      const scan: RecipeScan = {
        id, scryfallId: card.id, name: card.name, setName: card.set_name ?? null, card: rc, facts: cardFactsOf(card), entry: entryOf(card),
        pile: choice.pile, key: choice.key, reason: choice.reason, also: choice.also, at: Date.now(),
      }
      setRecipe({ ...now, scans: [...now.scans, scan] })
      announce(choice.pile, choice.reason, card.name)
    }
    : null
  /** The newest scan of the sort, replaced (re-sorted, sent elsewhere…). */
  const changeLast = (change: (last: RecipeScan, rest: RecipeScan[]) => RecipeScan | null) => {
    const now = recipeNow.current
    const last = now?.scans.at(-1)
    if (!now || !last) return
    const rest = now.scans.slice(0, -1)
    const next = change(last, rest)
    setRecipe({ ...now, scans: next ? [...rest, next] : rest })
    if (next && (next.pile !== last.pile || next.reason !== last.reason)) announce(next.pile, next.reason, next.name)
  }
  /** The newest card sorted again as [card] (another printing, or now foil…). */
  const resort = (last: RecipeScan, rest: RecipeScan[], rc: RecipeCard, card?: ScryfallCard): RecipeScan => {
    const now = recipeNow.current!
    const choice = pileFor(now.recipe, derived!, rc, reasonsFor(smart, rc, rest.filter((x) => !x.filed)), money.rate)
    return {
      ...last, ...(card ? { scryfallId: card.id, name: card.name, setName: card.set_name ?? null, facts: cardFactsOf(card), entry: entryOf(card) } : {}),
      card: rc, pile: choice.pile, key: choice.key, reason: choice.reason, also: choice.also,
    }
  }
  const toggleApart = (kind: ApartKind) => changeLast((last, rest) => {
    const c = last.card
    const on = apartOf(c).includes(kind)
    const rc: RecipeCard = kind === 'FOIL' ? { ...c, foil: !on } : kind === 'FOREIGN' ? { ...c, lang: on ? 'en' : 'xx' } : { ...c, played: !on }
    return resort(last, rest, rc)
  })
  const sendTo = (choice: RecipeChoice) => changeLast((last) => ({ ...last, pile: choice.pile, key: choice.key, reason: choice.reason, also: choice.also }))
  const putInDeckNow = () => {
    const now = recipeNow.current
    const last = now?.scans.at(-1)
    if (!now || !last || last.reason?.kind !== 'DECKS' || !derived) return
    const deck = decks.find((d) => d.id === (last.reason as { deckId: string }).deckId)
    const card = recipeCards.current.get(last.id)
    // A deck that holds its own copies takes the card into its list; otherwise it's yours now, for the deck's pull list.
    if (deck?.ownership === 'PHYSICAL' && card) addCardToDeck(deck.id, card, 1, false)
    else changeStorage((c) => fileRecipe(c, now.recipe, derived, [last]).collections)
    setRecipe({ ...now, scans: [...now.scans.slice(0, -1), { ...last, filed: true }] })
    setStatus(`${last.name} — put with ${deck?.name ?? 'its deck'}`)
  }
  const recipeMiss = (seen: string) => {
    const now = recipeNow.current
    if (!now || now.checking) return
    const before = now.misses.at(-1)
    if (before && before.seen === seen && Date.now() - before.at < 10_000) return
    setRecipe({ ...now, misses: [...now.misses, { at: Date.now(), seen }] })
  }
  const recipeMissRef = useRef(recipeMiss)
  recipeMissRef.current = recipeMiss
  // ---- The scanner's modes (scan/scannerModes.ts): Add cards · Sort a pile · Put away · Check ----
  // The mode is in the address, so a reload or a link lands in it; ?mode=sort|putAway|check is that mode
  // with its sorter or place not picked yet. Ticking a deck's list is a job of its own, with no switch.
  const modeParam = params.get('mode')
  const scannerMode: ScannerMode | null = tickKind ? null
    : target || putAwayAuto || modeParam === 'putAway' ? 'putAway'
      : checkPlace || modeParam === 'check' ? 'check'
        : sortMode || recipeMode || modeParam === 'sort' ? 'sort'
          : 'add'
  const [start] = useState(() => scannerStart(scannerEntryOf(params), loadLastMode()))
  /** The recipe picker over the camera: at a recipe's Lay out step ({ layout: id }), or the picker itself. */
  const [recipeSheet, setRecipeSheet] = useState<{ layout: string | null } | null>(null)
  const [askCarry, setAskCarry] = useState<number | null>(null)
  const [carryAsked, setCarryAsked] = useState(false)
  const [choosingCheck, setChoosingCheck] = useState(false)
  const [tipSeen, setTipSeen] = useState(sortTipSeen)
  const hideTip = () => { dismissSortTip(); setTipSeen(true) }
  // The place last put away into, or checked, here: coming back to that mode goes back to it.
  const lastPutAway = useRef<string | null>(params.get('putAway'))
  const lastCheck = useRef<string | null>(params.get('check'))
  useEffect(() => { const id = params.get('putAway'); if (id) lastPutAway.current = id }, [params])
  useEffect(() => { const id = params.get('check'); if (id) lastCheck.current = id }, [params])
  const sorting = (sortMode && !!sort) || (recipeMode && !!recipe)
  const waitingLine = scannerMode === 'sort' && !sorting ? 'Start the sort first — or pick a recipe'
    : scannerMode === 'putAway' && !target && !putAwayAuto ? 'Pick where the cards go first'
      : scannerMode === 'check' && !(check && checkPlace) ? 'Pick the location to check first'
        : null
  /** Read by addScanned: cards wait while a mode needs its place or recipe, or the recipe picker is up. */
  const waiting = useRef<string | null>(null)
  waiting.current = recipeSheet ? 'Pick a recipe first' : waitingLine
  /** The recipe last sorted with: your own as it is now in the collection, or a template as it was. */
  const lastRecipe = useMemo<SortRecipe | null>(() => {
    const last = loadLastRecipe()
    return last ? recipesOf(collections).find((r) => r.id === last.id) ?? last : null
  }, [collections, recipe]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (next: Record<string, string>) => setParams(next, { replace: true })
  /** Sort a pile, picked: a sort under way carries on; otherwise Start (the recipe used last) or pick one. */
  const enterSort = () => {
    const withRecipe = loadRecipeSession()
    const classic = loadSort()
    const last = loadLastRecipe()
    switch (sortStart(withRecipe ? withRecipe.scans.length : null, classic ? classic.scans.length : null, last !== null)) {
      case 'resumeRecipe':
        setRecipe(withRecipe)
        go({ recipe: '' })
        setStatus(`Carrying on: ${withRecipe?.scans.length ?? 0} sorted with ${withRecipe?.recipe.name ?? 'the recipe'}`)
        break
      case 'resumeClassic':
        setSort(classic)
        go({ sort: '' })
        setStatus('Carrying on with the sort')
        break
      default:
        go({ mode: 'sort' })
        setStatus('Sort a pile: start, or pick how it splits')
    }
  }
  /** Start: a new sort with [r] (the recipe used last, as it is). */
  const startRecipe = (r: SortRecipe) => {
    if (!isTemplate(r)) setLastRecipeId(r.id)
    setRecipe(startRecipeSession(r))
    go({ recipe: '' })
    setStatus(`Sorting with ${r.name} — show the first card`)
  }
  const startClassic = () => {
    setSort(loadSort() ?? { source: '', rules: loadPiles(collections), newCards: true, scans: [] })
    go({ sort: '' })
    setStatus('Sorting into piles — show the first card')
  }
  const chooseCheck = (id: string) => {
    changeCheck(loadCheck(id) ?? { placeId: id, section: null, scans: [] })
    go({ check: id })
    setStatus('Scan everything in it, one card at a time')
  }
  /**
   * The mode switch: [to] is what the scanner does now, without stopping the camera, remembered in this
   * browser for the nav bar's Scan. The Add cards list is never touched (carryOver); Put away and Check
   * go back to the place they last had here, or ask for one; Sort a pile carries on or offers Start.
   */
  const switchMode = (to: ScannerMode) => {
    saveLastMode(to)
    if (to === scannerMode) return
    const places = placesOf(collections)
    if (to === 'add') {
      go({})
      setStatus(scanned.length > 0 ? `Adding cards — ${scanned.length} in the list` : 'Scan cards to add them to the list')
    } else if (to === 'sort') {
      enterSort()
    } else if (to === 'putAway') {
      const was = lastPutAway.current
      if (was && (was === PUT_AWAY_BY_RULE || places.some((p) => p.id === was))) { go({ putAway: was }); setStatus('Scan cards to put them away') }
      else { go({ mode: 'putAway' }); setStatus('Pick where the cards go') }
    } else {
      const was = lastCheck.current
      if (was && places.some((p) => p.id === was)) chooseCheck(was)
      else { go({ mode: 'check' }); setStatus('Pick the location to check') }
    }
  }
  /** A tap on the switch: asking first about the Add cards list when it's needed. */
  const pickMode = (to: ScannerMode) => {
    if (to === 'sort' && !tipSeen) hideTip()
    if (carryOver(scannerMode, to, scanned.length, carryAsked) === 'ask') setAskCarry(scanned.length)
    else switchMode(to)
  }
  // Opening: the nav bar's Scan in the mode last picked, and Sort a new pile (?mode=sort) with what sortStart says.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    if (modeParam === 'sort' || (scannerEntryOf(params) === 'plain' && start.mode === 'sort')) enterSort()
    else if (scannerEntryOf(params) === 'plain' && start.mode && start.mode !== 'add') switchMode(start.mode)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  // Opened in Sort a pile, the tip has done its job.
  useEffect(() => { if (scannerMode === 'sort' && !tipSeen) hideTip() }, [scannerMode]) // eslint-disable-line react-hooks/exhaustive-deps

  // A box label read by the camera: what it offers, over the camera (PlaceLabelSheet).
  const [labelId, setLabelId] = useState<string | null>(null)
  const labelShown = useRef<string | null>(null)
  const labelDismissedAt = useRef(0)
  const placesNow = useRef(placesOf(collections))
  placesNow.current = placesOf(collections)
  const closeLabel = () => { labelShown.current = null; labelDismissedAt.current = Date.now(); setLabelId(null) }
  /** A card that was already here is another copy after all: it's added, here. */
  const anotherCopy = (row: PutAwayRow) => {
    const got: { step?: PutAwayStep } = {}
    changeStorage((c) => {
      const out = addedHere(c, row.card, row.spot, entryOf(row.card))
      got.step = out.step
      return out.collections
    })
    const step = got.step
    if (step) setSession((list) => [{ ...row, id: nextScanId++, result: 'new', label: 'new to collection', step }, ...list])
  }
  /** Takes back the newest card of the session. */
  const undoLast = () => {
    const [last, ...rest] = session
    if (!last) return
    if (last.step) changeStorage((c) => undoPutAway(c, last.step!))
    setSession(rest)
    setStatus(`${last.card.name} taken back`)
  }
  const confirmAdd = useAddCheck()
  const showUndo = useUndoBar()
  const videoRef = useRef<HTMLVideoElement>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const scanNow = useRef(false)
  const [camera, setCamera] = useState<Camera>('starting')
  /** Set by the camera loop: a zoom change starts the steady reads again (the picture just moved). */
  const settleReads = useRef<() => void>(() => {})
  // Zoomed in so the card fills the frame from where it is comfortable to hold it, which is what
  // decides whether the printing can be read off the card or has to be guessed from its name (see
  // SCAN_ZOOM) — and the − / + chip, a pinch or ctrl + wheel to change it (useScanZoom). With auto
  // zoom and focus (Settings › Scanner) the zoom follows the card and focus is kept on it (useAutoCamera).
  const [autoCamera] = useState(loadAutoCamera)
  const zoom = useScanZoom({ storageKey: ZOOM_KEY, defaultFor: defaultZoom, autoEnabled: autoCamera, onZoomChange: () => settleReads.current() })
  const auto = useAutoCamera(zoom, autoCamera, () => settleReads.current())
  const attachZoom = zoom.attach
  const { attach: attachAuto, onFrame: autoFrame, adjusting: autoAdjusting } = auto
  // The camera's light, when it has one (see scan/torch.ts), and whether it's on.
  const [torch, setTorch] = useState<{ track: MediaStreamTrack; on: boolean } | null>(null)
  const [mode, setMode] = useState<ScanMode>(() => {
    try { return scanModeOf(localStorage.getItem(MODE_KEY)) } catch { return 'accurate' }
  })
  // Read by the camera loop on every frame, so a switch takes effect without restarting it.
  const modeRef = useRef(mode)
  useEffect(() => {
    modeRef.current = mode
    try { localStorage.setItem(MODE_KEY, mode) } catch { /* private mode: it just isn't kept */ }
  }, [mode])
  const [cameraAttempt, setCameraAttempt] = useState(0)
  const [loading, setLoading] = useState<string | null>('Getting the card reader ready…')
  const [status, setStatus] = useState("Hold a card inside the frame, its name in the gold strip — or a friend's QR code.")
  // A screen reader hears a recognised card's rarity with its line ("Added Sol Ring, Uncommon"); the
  // line on screen stays as it was. Kept with the line it goes with, so a later line doesn't get it.
  const [statusRarity, setStatusRarity] = useState<{ status: string; rarity: string } | null>(null)
  // "Goal: Duskmourn uncommons 41/92" under a scanned card's line, when it moves a collection goal on.
  const [goalNote, setGoalNote] = useState<{ status: string; line: string } | null>(null)
  const goalLibrary = useRef({ collections, decks })
  goalLibrary.current = { collections, decks }
  /** The line for a card just recognised, with its rarity for a screen reader. */
  const sayCard = (text: string, card: ScryfallCard) => {
    const rarity = rarityLabel(card.rarity)
    setStatusRarity(rarity ? { status: text, rarity } : null)
    setStatus(text)
  }
  // Browsers only make sound after a tap: the scanner's first one readies the scan sounds.
  useEffect(() => {
    unlockScanAudio()
    const unlock = () => unlockScanAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])
  const [seen, setSeen] = useState('')
  const [scanned, setScanned] = useState<ScanRow[]>(loadPile)
  // "Only the ones I may have scanned twice."
  const [repeatsOnly, setRepeatsOnly] = useState(false)
  // Leaving with cards still in the list would throw them away, so it asks first.
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  // How many scans a reload would bring back: fewer than the pile when this tab ran out of room.
  const [pileKept, setPileKept] = useState(Infinity)
  useEffect(() => { setPileKept(savePile(scanned)) }, [scanned])
  // Scanning a pile is minutes of not touching the screen: don't let it dim and lock.
  useKeepAwake(camera === 'on')
  const [flash, setFlash] = useState(0)
  const [typed, setTyped] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const [picking, setPicking] = useState(false)
  // The row whose art is being chosen, when the printing was guessed from the name.
  const [pickingArt, setPickingArt] = useState<ScanRow | null>(null)
  // The Last scanned panel (Settings › Scanner › Show last scanned card): this session's scans and how
  // each was identified.
  const [showPanel] = useState(loadShowLastScanned)
  const [panel, setPanelState] = useState<PanelSession>(() => panelMemory)
  const setPanel = (change: (p: PanelSession) => PanelSession) => setPanelState((p) => { panelMemory = change(p); return panelMemory })
  const noteHow = (id: number, how: ScanHow) => setPanel((p) => ({ ...p, how: { ...p.how, [id]: how } }))

  // The scanner learns from corrections (scan/scanCorrections.ts): what each scan read, by its id, so a
  // printing picked for it later is remembered against that read; and the scans a learned correction
  // put right, with its key, for their "Learned" tag.
  const correctionsNow = useRef(correctionsOf(collections))
  correctionsNow.current = correctionsOf(collections)
  const readings = useRef(new Map<number, ScanReading>())
  const [learned, setLearned] = useState<Record<number, string>>({})
  /** A learned correction put another scan right (read by the camera loop). */
  const usedCorrection = useRef((key: string) => changeStorage((c) => withCorrections(c, markUsed(correctionsOf(c), key, Date.now()))))
  usedCorrection.current = (key: string) => changeStorage((c) => withCorrections(c, markUsed(correctionsOf(c), key, Date.now())))
  /** "It's a different card": the scan being fixed, then the card searched for, to pick its printing. */
  const [differentFor, setDifferentFor] = useState<{ id: number; recipe: boolean } | null>(null)
  const [differentPick, setDifferentPick] = useState<{ id: number; recipe: boolean; name: string } | null>(null)
  /** The scan the user fixed by hand: the scan list's row, or the sort's newest card, re-sorted. */
  const fixScan = (target: { id: number; recipe: boolean }, card: ScryfallCard) => (target.recipe ? setRecipePrinting(card) : setPrinting(target.id, card))
  /** A card named in "It's a different card": its printing picked, or straight in when it has only one. */
  const differentNamed = async (target: { id: number; recipe: boolean }, name: string) => {
    setDifferentFor(null)
    const printings = await getPrintings(name).catch(() => [])
    if (printings.length > 1) { setDifferentPick({ ...target, name }); return }
    const card = printings[0] ?? await getByExactName(name).catch(() => null)
    if (card) fixScan(target, card)
    else setStatus(`Couldn't load ${name} — check the connection.`)
  }
  /** The scan whose "Learned" tag was tapped. */
  const [learnedOpen, setLearnedOpen] = useState<{ id: number; name: string; recipe: boolean } | null>(null)
  /** Scan [id] changed by hand to [card]: learned against what the scanner read for it. */
  const learnFrom = (id: number, card: ScryfallCard) => {
    const reading = readings.current.get(id)
    if (!reading) return
    const key = learned[id] ?? null
    const ref = { id: card.id, name: card.name, set: card.set ?? '', collectorNumber: card.collector_number ?? '' }
    changeStorage((c) => withCorrections(c, recordCorrection(correctionsOf(c), reading, ref, Date.now(), key)))
    if (key !== null) setLearned(({ [id]: _gone, ...rest }) => rest)
  }
  /** "Forget it": the correction that put scan [id] right is forgotten; the scan stays as it is. */
  const forgetLearned = (id: number) => {
    const key = learned[id]
    if (key === undefined) return
    changeStorage((c) => withCorrections(c, forgetCorrection(correctionsOf(c), key)))
    setLearned((m) => Object.fromEntries(Object.entries(m).filter(([, k]) => k !== key)))
    setStatus('Forgotten — the scanner goes by what it reads again')
  }

  /** Whether a scanned card simply goes on the Add cards list, where a stand-in can wait for its details. */
  const plainAdding = () => !labelShown.current && !waiting.current && !putAwayCard.current && !recipeCard.current && !sortCard.current && !tickCard.current && !checkCard.current

  // Stand-in rows (onDevice.ts stubCard), waiting for their card's details: row id to printing id.
  const toFill = useRef(new Map<number, string>())
  const filling = useRef(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  /** Fills stand-in rows with Scryfall's details, many cards to a request; offline, it tries again until they come. */
  const fillStandIns = async () => {
    if (filling.current) return
    filling.current = true
    try {
      while (toFill.current.size > 0 && alive.current) {
        // A moment for the next few cards to join this request.
        await sleep(250)
        const ids = [...new Set(toFill.current.values())].filter((id) => !printingById.has(id)).slice(0, 75)
        if (ids.length > 0) for (const c of await getCardsByIds(ids).catch(() => [] as ScryfallCard[])) printingById.set(c.id, c)
        const done = [...toFill.current].filter(([, id]) => printingById.has(id))
        if (done.length === 0) { await sleep(5000); continue }
        const byRow = new Map(done)
        setScanned((list) => list.map((s) => {
          const id = byRow.get(s.id)
          const full = id ? printingById.get(id) : undefined
          return full && s.card.id === id ? { ...s, card: full, foil: s.foil && canBeFoil(full) } : s
        }))
        done.forEach(([row]) => toFill.current.delete(row))
      }
    } finally {
      filling.current = false
    }
  }
  const fillLater = (rowId: number, cardId: string) => {
    toFill.current.set(rowId, cardId)
    void fillStandIns()
  }
  // Stand-ins kept from before (the list outlives the page): filled in now.
  useEffect(() => {
    scanned.forEach((s) => { if (isStub(s.card)) fillLater(s.id, s.card.id) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The strip of versions under the last scanned card: scan id to versions, best first.
  const [versions, setVersions] = useState<Record<number, ScanAlternative[]>>({})
  // What the card index made of the card being looked up, for its strip.
  const lastSeen = useRef<{ named: IndexMatch[]; anywhere: IndexMatch[] } | null>(null)

  /** The versions to offer under scan [id]: from the card index's look when there was one, else every printing online. */
  const offerVersions = (id: number, card: ScryfallCard, seen: { named: IndexMatch[]; anywhere: IndexMatch[] } | null) => {
    const shown: ScanAlternative = {
      id: card.id, name: card.name, set: card.set ?? '', number: card.collector_number ?? '',
      image: card.image_uris?.small ?? card.card_faces?.[0]?.image_uris?.small ?? scryfallImage(card.id), otherCard: false,
    }
    if (seen && seen.named.length > 0) {
      setVersions((v) => ({ ...v, [id]: scanAlternatives(shown, seen.named, seen.anywhere) }))
      return
    }
    let asked = printingsByName.get(card.name)
    if (!asked) {
      asked = getPrintings(card.name).catch(() => [])
      printingsByName.set(card.name, asked)
    }
    void asked.then((printings) => {
      if (printings.length === 0) { printingsByName.delete(card.name); return }
      printings.forEach((p) => printingById.set(p.id, p))
      if (printings.length > 1) setVersions((v) => ({ ...v, [id]: alternativesOf(card, printings) }))
    })
  }

  /** A version tapped in the strip: the scan becomes it (offline, a stand-in until its details come). */
  const pickVersion = async (rowId: number, alt: ScanAlternative) => {
    const card = printingById.get(alt.id) ?? (await getCardsByIds([alt.id]).catch(() => [] as ScryfallCard[]))[0] ?? stubCard({ id: alt.id, set: alt.set, number: alt.number }, alt.name)
    if (isStub(card)) fillLater(rowId, card.id)
    else printingById.set(card.id, card)
    setPrinting(rowId, card)
  }

  /**
   * The card looked up in the browser, with no network wait: the printing the small print named if
   * the look bears it out, else the look's pick among [name]'s printings (one model run). The look
   * and the small print can outvote the title (cardVote). In plain adding the card is a stand-in,
   * its details filled in after; the other modes, which go by colour, type or price, wait for them.
   * Null when the browser can't say, and the card is looked up online as before.
   */
  const lookUpOnDevice = async (flat: FlatCard, name: string, exactTitle: boolean, printing: { set: string; number: string } | null, setCode: string | null) => {
    const printedEntry = printing ? printingAt(printing.set, printing.number) ?? printingAt(printing.set, plainNumber(printing.number)) : null
    let entry: IndexEntry | null = printedEntry && sameCard(printedEntry.name, name) ? printedEntry : null
    let bySmallPrint = entry !== null
    let exact = entry !== null
    let voted = false
    const seen = await recognize(flat, name, setCode ?? entry?.set ?? null, entry?.id).catch(() => null)
    let named = seen?.named ?? []
    let inSet = seen?.inSet ?? []
    if (seen) {
      const other = looksLikeAnotherCard(name, seen.named, seen.anywhere)
      if (other) {
        if (cardVote(name, exactTitle, other.name, printedEntry?.name ?? null) !== name) {
          devLog(`read "${name}"; the look${printedEntry && sameCard(printedEntry.name, other.name) ? ' and small print' : ''} say ${other.name}`)
          voted = true
          named = seen.anywhere.filter((m) => sameCard(m.name, other.name))
          inSet = []
          entry = printedEntry && sameCard(printedEntry.name, other.name) ? printedEntry : null
          bySmallPrint = entry !== null
          exact = entry !== null
        } else {
          setStatus(`Read “${name}”, but it looks like ${other.name} — pick it below if so.`)
        }
      }
      if (entry && !voted && !smallPrintAgrees(seen.printing, named)) {
        devLog(`small print said ${entry.set} #${entry.number}; overruled by the look`)
        entry = null
        bySmallPrint = false
      }
      if (!entry) {
        const pick = choosePrinting(named, bySmallPrint || !printing ? inSet : []) ?? (named[0] ? { entry: named[0], certain: false } : null)
        entry = pick?.entry ?? null
        exact = pick?.certain === true
      }
    }
    if (!entry) return null
    const strip = seen ? { named, anywhere: seen.anywhere } : null
    const known = printingById.get(entry.id)
    if (known) return { card: known, exact, bySmallPrint, voted, strip }
    if (plainAdding()) return { card: stubCard(entry, entry.name) as ScryfallCard, exact, bySmallPrint, voted, strip }
    const full = (await getCardsByIds([entry.id]).catch(() => [] as ScryfallCard[]))[0]
    if (!full) return null
    printingById.set(full.id, full)
    return { card: full, exact, bySmallPrint, voted, strip }
  }

  // The light (onDevice.ts AutoLight): the torch on by itself in dim light, off again if it glares.
  const autoLight = useRef(new AutoLight())
  const lightCanvas = useRef<HTMLCanvasElement | null>(null)
  const lastLightAt = useRef(0)

  /** How the card in the guide is lit, on a small copy of it, a few times a second. */
  const measureLight = (video: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }): LightReading | null => {
    const now = performance.now()
    if (now - lastLightAt.current < 400) return null
    lastLightAt.current = now
    const canvas = lightCanvas.current ?? (lightCanvas.current = document.createElement('canvas'))
    canvas.width = 48
    canvas.height = 64
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(video, box.x, box.y, box.width, box.height, 0, 0, 48, 64)
    return lightOf(ctx.getImageData(0, 0, 48, 64).data)
  }

  /** Every scan is its own row, newest first, so a card read twice shows twice. */
  const addScanned = (card: ScryfallCard, exact = false, note = ''): number => {
    const id = nextScanId++
    // While a box label's sheet is up, cards wait; and while a mode needs its place or recipe.
    if (labelShown.current) return id
    if (waiting.current) { setStatusRarity(null); setStatus(waiting.current); return id }
    countAction('card_scanned')
    // Its sound and buzz (Settings › Scanner): by rarity, or a sting for a valuable card.
    cardRecognised(card)
    const putAway = putAwayCard.current
    const modeCard = recipeCard.current
      ? () => recipeCard.current?.(card, id)
      : sortCard.current
      ? () => sortCard.current?.(card, id)
      : tickCard.current
        ? () => tickCard.current?.(card)
        : checkCard.current
          ? () => checkCard.current?.(card, exact)
          : null
    if (modeCard) {
      modeCard()
      setFlash((n) => n + 1)
      return id
    }
    if (putAway) {
      if (putAway(card, id)) {
        setFlash((n) => n + 1)
        return id
      }
      // Let the app choose, and no box's rule fits it: it waits in Add cards.
      note = ' — no location fits it, so it’s in Add cards: choose a location, or make a rule for cards like it'
    }
    setPanel((p) => ({ ...p, rows: [...p.rows, id] }))
    setScanned((list) => {
      const row: ScanRow = { id, card, foil: false, at: Date.now(), exact }
      const next = [row, ...list]
      const copy = copyNumber(next, row)
      const text = (copy > 1
        ? `${card.name} again — copy ${copy}${scannedTwiceOver(next, row) ? ', scanned just now' : ''}`
        : `Added ${card.name}`) + note
      const rarity = rarityLabel(card.rarity)
      setStatusRarity(rarity ? { status: text, rarity } : null)
      setStatus(text)
      // The goals this copy moves on, counting the copies of it already in the list (collectionGoals.ts).
      const { collections: lib, decks: libDecks } = goalLibrary.current
      const hits = goalHits(goalsOf(lib), lib, libDecks, { scryfallId: card.id, name: card.name }, false, copy)
      setGoalNote(hits.length > 0 ? { status: text, line: hitLine(hits[0]) + (hits.length > 1 ? ` · +${hits.length - 1} more` : '') } : null)
      return next
    })
    setFlash((n) => n + 1)
    return id
  }

  /**
   * Works out which printing was really in the frame from what the card looked like, and corrects
   * the row without being asked. This runs behind the scan rather than in front of it: fetching a
   * card's printings and their pictures takes a moment, and nobody should have to hold a card still
   * while it happens. The row is left alone if it's been deleted, or its printing already picked by
   * hand, since the scan.
   */
  const matchArt = async (id: number, scanned: ScryfallCard, camera: ArtSignature[], setCode: string | null) => {
    const correct = (pick: ScryfallCard, only: boolean, how: string) => {
      setScanned((list) => list.map((s) => (
        s.id === id && s.card.id === scanned.id && !s.exact ? withPrinting(s, pick, only) : s
      )))
      if (pick.id !== scanned.id) setStatus(`${scanned.name} — ${how}`)
      // Unless it was put right by hand meanwhile (then the row was left as it was, too).
      setPanel((p) => (p.how[id] === 'PICKED' || p.how[id] === 'LEARNED' ? p : { ...p, how: { ...p.how, [id]: 'SIGHT' } }))
    }
    // When the small print gave the set code but not the number, it narrows things first: the name
    // says which card, the set code which of its printings are in play, and the whole card's look —
    // framed, full art, borderless — which of that set's few it is. If nothing in that set looks
    // like the card, the set code was misread, and every printing is compared as if it hadn't been.
    if (setCode) {
      // Every printing may already be here from an earlier copy; then the set's are among them.
      const every = printingsByName.get(scanned.name)
      const inSet = every
        ? (await every).filter((p) => p.set?.toLowerCase() === setCode)
        : await getPrintings(scanned.name, setCode).catch(() => [])
      const regular = regularInSet(inSet)
      if (regular) {
        const decision = decideInSet(camera, await measurePrintings(inSet).catch(() => []), regular)
        if (decision.kind !== 'misread') {
          const pick = decision.kind === 'found' ? decision.pick : decision.regular
          correct(pick, decision.kind === 'found' && decision.only, `matched the art in ${printingName(pick)}`)
          return
        }
      }
    }
    let asked = printingsByName.get(scanned.name)
    if (!asked) {
      asked = getPrintings(scanned.name).catch(() => [])
      printingsByName.set(scanned.name, asked)
    }
    const printings = await asked
    // Nothing came back — offline, most likely. Don't hold on to that as the answer.
    if (printings.length === 0) printingsByName.delete(scanned.name)
    if (printings.length < 2) return
    const found = await matchPrinting(camera, printings).catch(() => null)
    if (!found) return
    correct(found.pick, found.only, `matched the art to ${printingName(found.pick)}`)
  }

  /**
   * Which printing of [named] the flattened card is, by sight — the card index in the browser, no
   * fetching every printing to compare — and whether that's certain (see printingBySight). The set
   * code narrows it when it was read (see choosePrinting). Null when the look can't tell, and the card
   * stays as it was looked up. If the look plainly says it's another card altogether, that's said,
   * and the row is left as a best guess for a tap to fix.
   *
   * When [named] came from the small print ([printed]), the look checks it instead: a set code and
   * number misread as another real printing of the same card would otherwise go in as certain. It's
   * kept (null) when the look bears it out, and overruled by the look when it doesn't.
   */
  const sightPrinting = async (flat: FlatCard, named: ScryfallCard, setCode: string | null, printed: boolean): Promise<{ card: ScryfallCard; certain: boolean; overruled: boolean } | null> => {
    const started = performance.now()
    // The scan test rig looks at what the recognizer was given.
    if (import.meta.env.DEV) (window as unknown as { lastFlat: FlatCard }).lastFlat = flat
    const seen = await recognize(flat, named.name, setCode, printed ? named.id : undefined).catch(() => null)
    devLog(`by sight ${Math.round(performance.now() - started)} ms: ${seen ? seen.named.slice(0, 3).map((m) => `${m.set} #${m.number} ${m.score.toFixed(3)}`).join(', ') : 'failed'}`)
    if (!seen) return null
    lastSeen.current = { named: seen.named, anywhere: seen.anywhere }
    const other = looksLikeAnotherCard(named.name, seen.named, seen.anywhere)
    if (other) {
      setStatus(`Read “${named.name}”, but it looks like ${other.name} — tap the row to check.`)
      return null
    }
    const overruled = printed && !smallPrintAgrees(seen.printing, seen.named)
    if (printed && !overruled) return null
    if (overruled) devLog(`small print said ${named.set} #${named.collector_number}, but it doesn't look like it — going by sight`)
    // Once the small print is overruled, the look's best is the best there is, sure or not.
    const pick = choosePrinting(seen.named, overruled ? [] : seen.inSet) ?? (overruled && seen.named[0] ? { entry: seen.named[0], certain: false } : null)
    if (!pick) return null
    if (pick.entry.id === named.id) return { card: named, certain: pick.certain, overruled }
    let card = printingById.get(pick.entry.id)
    if (!card) {
      card = (await getCardsByIds([pick.entry.id]).catch(() => []))[0]
      if (!card) return null
      printingById.set(pick.entry.id, card)
    }
    return { card, certain: pick.certain, overruled }
  }

  // The camera: the back one on a phone, as sharp as it offers. It's let go while the page is hidden
  // (another app, a locked phone) and taken again on return — phones often freeze or stop it then
  // anyway — and a camera that stops by itself (unplugged, taken by another app) says so.
  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera('unsupported')
      return
    }
    const release = () => {
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      setTorch(null)
      attachZoom(null)
      attachAuto(null)
    }
    const onVisibility = () => {
      if (!document.hidden) setCameraAttempt((n) => n + 1)
      else if (stream) { release(); setCamera('starting') }
    }
    document.addEventListener('visibilitychange', onVisibility)
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return }
        stream = s
        s.getVideoTracks().forEach((t) => t.addEventListener('ended', () => { if (!cancelled && stream === s) setCamera('failed') }))
        // The zoom, asked for once the stream is running, because only then does the camera say
        // what zoom it has; a camera with none — most laptops — is left alone, with no control.
        attachZoom(s.getVideoTracks()[0] ?? null)
        // Continuous focus and exposure, where it has them and auto focus is on.
        attachAuto(s.getVideoTracks()[0] ?? null)
        // The light, when this camera has one; it starts off, as the camera does.
        const lit = s.getVideoTracks().find((t) => hasTorch(t.getCapabilities?.()))
        setTorch(lit ? { track: lit, on: false } : null)
        const video = videoRef.current
        if (video) {
          video.srcObject = s
          void video.play().catch(() => {})
        }
        setCamera('on')
      })
      .catch((e: unknown) => {
        if (cancelled) return
        const name = e instanceof DOMException ? e.name : ''
        setCamera(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' ? 'unsupported' : 'failed')
      })
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      release()
    }
  }, [cameraAttempt, attachZoom, attachAuto])

  // Reading: one frame at a time, as fast as the reader manages. A card is looked up once its name
  // reads the same twice, and not again while it stays in view (ScanTracker).
  useEffect(() => {
    if (camera !== 'on') return
    let stopped = false
    // How sure this frame's name match is: a card's whole name letter for letter needs one read (readsNeeded).
    let matchScore: number | null = null
    const tracker = new ScanTracker(() => readsNeeded(SCAN_MODES[modeRef.current].steadyReads, matchScore))
    const smallPrintStreak = new SmallPrintStreak()
    settleReads.current = () => { tracker.settle(); handsFree.current.settle() }
    const found = new Map<string, ScryfallCard>()
    void (async () => {
      let names
      try {
        ;[names] = await Promise.all([
          cardNameIndex(),
          titleReader((p) => setLoading(`Downloading the card reader (first time only)… ${Math.round(p * 100)}%`)),
        ])
      } catch {
        if (!stopped) setLoading("The card reader didn't load. Check your connection, then open Scan again.")
        return
      }
      if (stopped) return
      setLoading(null)
      // Knowing cards by sight: the card index and its model (~26 MB), fetched now the first time and
      // kept by the browser. Until they're here, the art is matched the old way, online.
      loadRecognizer().catch(() => undefined)
      let titleless = 0
      while (!stopped) {
        const video = videoRef.current
        const guide = guideRef.current
        const box = video && guide && !document.hidden ? guideInVideo(video, guide) : null
        if (!video || !box) { await sleep(300); continue }
        // Mid-pinch the picture is moving under the card: nothing is read, let alone taken, until
        // the fingers are off (the reads then start again from nothing — see settleReads).
        // The same while the focus is being run again.
        if (zoom.pinching.current || autoAdjusting.current) { await sleep(BETWEEN_READS_MS); continue }
        const read = await readCardName(video, box, names).catch(() => null)
        if (stopped) break
        // Auto zoom and focus look at the same frame: where the card is, and whether it's sharp.
        autoFrame(video, box, !!read?.match)
        // The light on the card (AutoLight).
        const light = measureLight(video, box)
        if (light) lightAction.current(light)
        setSeen(read?.seen ?? '')
        const forced = scanNow.current
        scanNow.current = false
        // A title that won't read — busy borderless art, glare, a foreign-language card, a torn
        // corner — needn't stop the card: once the card index is here, the whole card is looked up by
        // sight, and a clear match counts as the read. It goes through the same steadiness and
        // not-twice checks as a read title.
        let title = read?.match?.name ?? null
        let seenBySight = false
        // The printing, when it was read off the small print with the title unread.
        let printedHint: ReturnType<typeof parseSetAndNumber> = null
        titleless = title ? 0 : titleless + 1
        if (title) smallPrintStreak.reset()
        if (!title && titleless >= SIGHT_AFTER_BLANK && recognizerReady()) {
          const flat = flattenCard(video, box)
          const seen = flat ? await recognize(flat).catch(() => null) : null
          let sight: IndexEntry | null = seen ? cardBySight(seen.anywhere) : null
          // The small print says which printing it is as plainly as the title says which card: set
          // code and number, looked up in the index on the device. Read here only when the look
          // alone can't tell, since it's another read of the card; taken once it's read the same
          // twice running, and only if the look bears it out.
          if (!sight && flat && SCAN_MODES[modeRef.current].readsSmallPrint && !stopped) {
            const strip = flatCanvas(flat)
            const text = strip ? await readSmallPrint(strip, wholeCard(strip), STRIP_STYLES[0]).catch(() => '') : ''
            const printed = smallPrintStreak.see(parseSetAndNumber(text))
            const entry = printed ? printingAt(printed.set, printed.number) : null
            if (printed && entry) {
              const check = await recognize(flat, entry.name, entry.set, entry.id).catch(() => null)
              if (!check || smallPrintStands(entry, check.named, check.printing, check.anywhere)) {
                sight = entry
                printedHint = printed
              } else devLog(`title unread; small print said ${printed.set} #${printed.number} (${entry.name}), but it doesn't look like it`)
            }
          }
          if (stopped) break
          if (sight) {
            title = sight.name
            seenBySight = true
            devLog(`title unread; ${printedHint ? 'by its small print' : 'by sight'}: ${sight.name} ${sight.set} #${sight.number}`)
          }
        }
        // Sorting with a recipe: a card is taken when it's held still and wasn't the card just taken
        // (HandsFreeCapture) — or, with that switched off, only with Scan now.
        matchScore = read?.match?.score ?? null
        const handsFreeNow = handsFreeOn.current
        const step = handsFreeNow === null || forced
          ? tracker.onRead(title, forced)
          : handsFreeNow && !labelShown.current && handsFree.current.onRead(title) && title ? { kind: 'lookup' as const, name: title } : { kind: 'wait' as const }
        if (forced && !read?.match) setStatus("Couldn't read a name there — hold the card flat and still, or type it below.")
        if (step.kind === 'lookup') {
          // What the camera actually read, to hold the card it found up against.
          const seenNow = read?.seen?.trim() || step.name
          devLog(`looking up "${step.name}" (read "${seenNow}"${seenBySight ? ', by sight' : ''})`)
          try {
            // The exact printing, from the small print at the bottom — kept only if it names the same
            // card as the title (a misread number mustn't swap in a different card). Otherwise the
            // card's usual printing, by name.
            let card: ScryfallCard | null = null
            // Which printing it is — the alternate art, the borderless one — is only knowable from
            // the tiny line at the bottom, so it's worth a few goes at reading it.
            let printing: ReturnType<typeof parseSetAndNumber> = printedHint
            // The set code on its own, from the first read that got it, for when the number never reads.
            let setCode: string | null = null
            // The card itself, found by its edges and flattened while it's still in the frame: the
            // small print and the look are then read off exactly the card, however it was held.
            const mode = SCAN_MODES[modeRef.current]
            const flat = mode.readsSmallPrint || mode.matchesArt ? flattenCard(video, box) : null
            const flatStrip = flat && mode.readsSmallPrint ? flatCanvas(flat) : null
            // Fast scanning skips the close read and leaves the card as its usual printing. Should
            // the edges have been found wrong, the guide's strip is read too once the flattened
            // card gives no set code, so finding them never reads less than before.
            // Off the guide, it's the bottom of the card the guide holds (card-shaped), not of the
            // guide itself: the guide's bottom reached past the card, onto the next card of a pile.
            const guideCard = cardShaped(box)
            const reads: [CanvasImageSource, Box, StripStyle][] = !mode.readsSmallPrint || printing ? []
              : flatStrip ? [...STRIP_STYLES.map((s): [CanvasImageSource, Box, StripStyle] => [flatStrip, wholeCard(flatStrip), s]), [video, guideCard, STRIP_STYLES[0]]]
              : STRIP_STYLES.map((s): [CanvasImageSource, Box, StripStyle] => [video, guideCard, s])
            for (const [source, card, style] of reads) {
              if (source === video && flatStrip && setCode) break
              const text = await readSmallPrint(source, card, style).catch(() => '')
              printing = parseSetAndNumber(text)
              setCode ??= parseSetCode(text)
              if (printing || stopped) break
            }
            // Still not read: a few more goes on fresh frames, for as long as the card is in view.
            if (mode.readsSmallPrint && !printing && !stopped) {
              const until = performance.now() + SMALL_PRINT_PATIENCE_MS
              let tries = 0
              while (!printing && !stopped && performance.now() < until) {
                const again = flattenCard(video, box)
                if (!again) break // the card has left the guide
                const strip = flatCanvas(again)
                if (!strip) break
                const text = await readSmallPrint(strip, wholeCard(strip), STRIP_STYLES[tries % STRIP_STYLES.length]).catch(() => '')
                printing = parseSetAndNumber(text)
                setCode ??= parseSetCode(text)
                tries++
              }
              devLog(`small print ${printing ? `read on retry ${tries}` : `still unread after ${tries} more`}`)
            }
            if (stopped) break
            // Kept even when the number read too: should that printing turn out not to be the card (a
            // misread number), the set code still narrows its printings to that set's.
            if (printing) setCode ??= printing.set
            // In the browser first (lookUpOnDevice): no network wait unless the details aren't here.
            const local = mode.matchesArt && flat && recognizerReady()
              ? await lookUpOnDevice(flat, step.name, read?.match?.score === 1, printing, setCode).catch(() => null)
              : null
            if (stopped) break
            if (local) {
              card = local.card
              devLog(`found in the browser: ${card.name} ${card.set} #${card.collector_number}${isStub(card) ? ', details to follow' : ''}`)
            }
            if (!card && printing) {
              // A promo's letter ("123p") may have been read where there is none; tried without it too.
              for (const number of new Set([printing.number, plainNumber(printing.number)])) {
                const key = `${printing.set}:${number}`
                card = found.get(key) ?? await getBySetAndNumber(printing.set, number).catch(() => null)
                if (card && sameCardName(step.name, card.name)) { found.set(key, card); break }
                card = null
              }
            }
            if (!card) {
              const byName = found.get(step.name) ?? await getByExactName(step.name)
                .catch((e: unknown) => { if (e instanceof OfflineError) throw e; return getByFuzzyName(step.name) })
              found.set(step.name, byName)
              card = byName
            }
            if (stopped) break
            // A fuzzy lookup answers half a title with a real card, so the read has to account for
            // the whole name before it's added. Tapping Scan now says "yes, really" and skips this.
            // A card known by sight needs no reading to account for it: its look already did.
            const confirmation = forced || seenBySight || local?.voted ? 'yes' : confirmRead(seenNow, card.name, card.flavor_name)
            if (confirmation !== 'yes') {
              tracker.unconfirmed()
              if (handsFreeOn.current !== null) {
                handsFree.current.missed()
                if (confirmation === 'different') recipeMissRef.current(seenNow)
              }
              setStatus(confirmation === 'partial'
                ? `Only read “${seenNow}” — hold the whole card in the frame, its name in the gold strip.`
                : `Read “${seenNow}”, which looks like ${card.flavor_name ?? card.name} — hold the card still and try again.`)
              continue
            }
            tracker.added(card.name)
            // Which printing it is, when the small print didn't say: by sight, from the card index
            // (see sightPrinting) — or, until that's loaded or when the card's edges weren't found,
            // from what the card looked like compared with every printing online (see matchArt).
            // Fast scanning does neither and leaves the card as its usual printing.
            // With the card index, the look also checks a printing the small print named.
            lastSeen.current = null
            const bySight = !local && mode.matchesArt && flat && recognizerReady() ? await sightPrinting(flat, card, setCode, !!printing) : null
            const seenForStrip = local ? local.strip : lastSeen.current
            if (stopped) break
            // What was read, as read — kept before the look overrules it, as the key a correction is learned by.
            const reading: ScanReading = {
              read: step.name, set: printing?.set ?? setCode, number: printing?.number ?? null,
              recognizedId: (bySight?.card ?? card).id, recognizedName: (bySight?.card ?? card).name,
            }
            if (bySight?.overruled) printing = null
            const matchesArt = !printing && mode.matchesArt
            const look = !matchesArt || (flat && recognizerReady()) ? null : flat ? flatSignatures(flat) : cameraSignatures(video, box)
            let added = bySight?.card ?? card
            // Corrected before: the card it really was, instead (scan/scanCorrections.ts).
            let fix: Applied | null = lookupCorrection(correctionsNow.current, reading)
            if (fix) {
              const fixedId = fix.scryfallId
              const fixed = printingById.get(fixedId) ?? (await getCardsByIds([fixedId]).catch(() => []))[0]
              if (fixed) { printingById.set(fixed.id, fixed); added = fixed } else fix = null
            }
            if (stopped) break
            devLog(`added ${added.name} ${added.set} #${added.collector_number} (${fix ? `learned, ${fix.kind}` : printing ? 'small print' : bySight ? (bySight.certain ? 'by sight, certain' : 'by sight, best guess') : 'usual printing'})`)
            const id = addScanned(added, fix !== null || (local ? local.exact : !!printing || bySight?.certain === true), fix ? ' · learned from your correction' : '')
            readings.current.set(id, reading)
            noteHow(id, fix ? 'LEARNED' : local ? (local.bySmallPrint ? 'SMALL_PRINT' : 'SIGHT') : printing && !bySight ? 'SMALL_PRINT' : seenBySight ? 'SIGHT' : 'NAME')
            if (isStub(added)) fillLater(id, added.id)
            if (plainAdding()) offerVersions(id, added, fix ? null : seenForStrip)
            if (fix) {
              const key = fix.key
              setLearned((m) => ({ ...m, [id]: key }))
              usedCorrection.current(key)
            }
            // Put away already: the printing is matched on the card's name, so it's left as it is.
            if (look && !fix && !putAwayCard.current && !checkCard.current && !sortCard.current) void matchArt(id, card, look, setCode)
          } catch (e) {
            if (stopped) break
            tracker.failed()
            if (handsFreeOn.current !== null) {
              handsFree.current.missed()
              if (!(e instanceof OfflineError)) recipeMissRef.current(step.name)
            }
            setStatus(e instanceof OfflineError
              ? "You're offline — cards can't be looked up until the connection is back."
              : `Didn't find “${step.name}” — keep scanning…`)
          }
        }
        await sleep(BETWEEN_READS_MS)
      }
    })()
    return () => { stopped = true; settleReads.current = () => {} }
  }, [camera, zoom.pinching, autoAdjusting, autoFrame])

  // QR codes, alongside cards and from the start (they don't wait for the card reader): one of the
  // app's opens where it leads — a friend's code asks to add them.
  useEffect(() => {
    if (camera !== 'on') return
    let stopped = false
    let unknown = ''
    void (async () => {
      const read = await qrReader().catch(() => null)
      while (read && !stopped) {
        const video = videoRef.current
        if (video && !document.hidden && video.readyState >= 2) {
          const text = await read(video).catch(() => null)
          if (stopped) break
          // A box label: its sheet, unless one is up or was just closed (the label's still in view).
          const label = text ? placeIdFromLabel(text) : null
          if (label && (!label.bare || placesNow.current.some((p) => p.id === label.id))) {
            if (!labelShown.current && Date.now() - labelDismissedAt.current > 3000) {
              labelShown.current = label.id
              navigator.vibrate?.(30)
              setLabelId(label.id)
            }
            await sleep(QR_EVERY_MS)
            continue
          }
          const path = text ? appLinkPath(text) : null
          if (path) {
            navigator.vibrate?.(30)
            navigate(path)
            return
          }
          if (text && text !== unknown) {
            unknown = text
            setStatus("That QR code isn't a Manabind one.")
          }
        }
        await sleep(QR_EVERY_MS)
      }
    })()
    return () => { stopped = true }
  }, [camera, navigate])

  const addTyped = async () => {
    const name = typed.trim()
    if (!name || lookingUp) return
    setLookingUp(true)
    try {
      // The same matching as scanning, which copes with typos better than Scryfall's fuzzy search
      // ("sol rng" is Sol Ring there, Oathsworn Giant here); that search is the fallback.
      const match = (await cardNameIndex().catch(() => null))?.match(name)
      noteHow(addScanned(match && match.score >= MIN_MATCH ? await getByExactName(match.name) : await getByFuzzyName(name)), 'NAME')
      setTyped('')
    } catch (e) {
      setStatus(e instanceof OfflineError ? "You're offline — cards can't be looked up until the connection is back." : `No card called “${name}”.`)
    } finally {
      setLookingUp(false)
    }
  }

  // Rows are found by their scan, not the row seen at render: a scan may have arrived since.
  /** Switches one scan between foil and not. */
  const toggleFoil = (id: number) => {
    setScanned((list) => list.map((s) => (s.id === id ? { ...s, foil: !s.foil } : s)))
  }
  /** The printing on a row, swapped for the art the user picked. */
  const setPrinting = (id: number, card: ScryfallCard) => {
    const was = scanned.find((s) => s.id === id)
    if (was && was.card.id !== card.id) learnFrom(id, card)
    setScanned((list) => list.map((s) => (s.id === id ? withPrinting(s, card, true) : s)))
    setPickingArt(null)
    noteHow(id, 'PICKED')
  }

  /** Wrong card? The sort's newest card is [card] after all: learned, and sorted again into its pile. */
  const setRecipePrinting = (card: ScryfallCard) => {
    const last = recipeNow.current?.scans.at(-1)
    if (last && last.scryfallId !== card.id) learnFrom(last.id, card)
    changeLast((last, rest) => { recipeCards.current.set(last.id, card); return resort(last, rest, recipeCardOf(card, last.card), card) })
  }

  /** Takes one scan off the pile — a card read twice, or read wrongly. */
  const removeScan = (id: number) => {
    setScanned((list) => list.filter((s) => s.id !== id))
  }

  /** The Last scanned panel's Undo: that scan off the pile; the panel goes back to the scan before it. */
  const undoScan = (row: ScanRow) => {
    removeScan(row.id)
    setPanel((p) => ({ ...p, rows: p.rows.filter((r) => r !== row.id) }))
    setStatus(`${row.card.name} taken off the list`)
  }

  const panelOn = showPanel && scannerMode === 'add'
  const panelRow = panelOn ? lastScanned(panel, scanned) : null

  const total = scanned.length
  // The nav bar and the sidebar are the app's own links: caught here, asked about, then followed.
  // Only on Add cards: in the other modes the list waits untouched (kept in the tab) for Add cards.
  useLeaveGuard(scannerMode === 'add' && scanned.length > 0, useCallback((go: () => void) => setLeaving(() => go), []))
  const repeats = repeatedCards(scanned)
  // With nothing scanned twice the filter has nothing to hide — and its chip is gone, so leaving it
  // on would leave an empty list and no way back.
  const filtered = repeatsOnly && repeats.size > 0
  const shownScans = filtered ? onlyRepeats(scanned) : scanned
  const addAllTo = async (target: AddTarget) => {
    let groups = grouped(scanned)
    let pile = scanned
    let left: typeof scanned = []
    if (target.kind === 'deck' && !target.considering) {
      // Asked first when a card breaks the deck's rules; cards left out stay on the pile.
      const ok = await confirmAdd(target, groups, (g) => ({ scryfallId: g.card.id, name: g.card.name, quantity: g.quantity, card: g.card, toSideboard: !!target.sideboard }))
      if (!ok || ok.length === 0) return
      const going = new Set(ok.map((g) => `${g.card.id}:${g.foil}`))
      groups = ok
      pile = scanned.filter((s) => going.has(`${s.card.id}:${s.foil}`))
      left = scanned.filter((s) => !going.has(`${s.card.id}:${s.foil}`))
    }
    const count = pile.length
    const undo = recordUndo(() => {
      // Copies are added together only here: the list itself stays one row per scan.
      for (const s of groups) {
        // A deck doesn't track foils; a binder counts them separately.
        if (target.kind === 'deck') {
          if (target.considering) {
            addCardsToDeck(target.id, [s.card], true)
            continue
          }
          // A sideboard — a Limited deck's pool, say — takes the copies as they are.
          if (target.sideboard) {
            addCardToSideboard(target.id, s.card, s.quantity)
            continue
          }
          // Scanned cards are new copies in hand, not the loose ones in the Unsorted pile.
          addCardToDeck(target.id, s.card, s.quantity, false)
        } else if (target.id === UNSORTED_COLLECTION_ID) {
          // The pile straight into the collection, making the Unsorted pile if there isn't one.
          importIntoCollection(UNSORTED_COLLECTION_ID, [{ card: s.card, quantity: s.foil ? 0 : s.quantity, foilQuantity: s.foil ? s.quantity : 0 }])
        } else addEntryToCollection(target.id, s.card, s.foil ? 0 : s.quantity, s.foil ? s.quantity : 0)
      }
    })
    const place = target.kind === 'deck' ? deckPlace(target.name, target.considering, target.sideboard, isLimited(target.gameMode ?? '')) : target.name
    const before = scanned
    showUndo({
      message: doneMessage('add', `${count} ${count === 1 ? 'card' : 'cards'}`, place),
      undo,
      // Undo puts the scans back too, ready to go somewhere else.
      onUndone: () => setScanned(before),
    })
    setScanned(left)
    setPicking(false)
  }

  const toggleTorch = () => {
    if (!torch) return
    autoLight.current.personToggled()
    const on = !torch.on
    torch.track.applyConstraints(torchConstraints(on))
      .then(() => setTorch((t) => (t && t.track === torch.track ? { ...t, on } : t)))
      .catch(() => setTorch(null))
  }

  // What AutoLight says, done with the torch as it is now (a ref, as the reading loop outlives renders).
  const lightAction = useRef<(light: LightReading) => void>(() => {})
  useEffect(() => {
    lightAction.current = (light) => {
      const action = autoLight.current.onLook(light, performance.now(), torch?.on === true, torch !== null)
      const turn = (on: boolean) => torch?.track.applyConstraints(torchConstraints(on))
        .then(() => setTorch((t) => (t && t.track === torch.track ? { ...t, on } : t)))
        .catch(() => setTorch(null))
      if (action === 'torch-on') { void turn(true); setStatus('Dim here — the light’s on. Tap the light to turn it off.') }
      else if (action === 'torch-off') { void turn(false); setStatus('The light was glaring on the card — turned it off. Tilt the card a little if it’s still hard to read.') }
      else if (action === 'glare-hint') setStatus('Glare on the card — tilt it a little away from the light.')
      else if (action === 'dark-hint') setStatus(torch ? 'Too dark to read well — find more light, or turn on the light.' : 'Too dark to read well — find more light.')
    }
  }, [torch])

  return (
    <>
      <TopBar
        title={target ? 'Put away' : tickKind ? 'Scan to tick' : checkPlace ? 'Check' : sortMode ? 'Sorting a new pile' : recipeMode && recipe ? `Sorting: ${recipe.recipe.name}` : 'Scan'}
        onBack={() => (scannerMode === 'add' && scanned.length > 0 ? setLeaving(() => back) : back())}
        actions={
          <>
          {torch && (
            <IconButton
              icon={torch.on ? 'flash_on' : 'flash_off'}
              label={torch.on ? 'Turn off the light' : 'Turn on the light'}
              className={torch.on ? 'on' : ''}
              onClick={toggleTorch}
            />
          )}
          <button
            type="button"
            className="chip scan-mode"
            aria-label={mode === 'fast' ? 'Fast scanning — switch to accurate' : 'Accurate scanning — switch to fast'}
            title={mode === 'fast'
              ? 'Fast: takes a card sooner and leaves its printing as a best guess to change later. Tap for Accurate.'
              : 'Accurate: waits for a steady read and works out the exact printing from the small print or the art. Tap for Fast.'}
            onClick={() => setMode(mode === 'fast' ? 'accurate' : 'fast')}
          >
            <Icon name={mode === 'fast' ? 'bolt' : 'verified'} aria-hidden />{SCAN_MODES[mode].label}
          </button>
          </>
        }
      />
      <div className="content-scroll scan-page">
        {start.showSwitch && scannerMode && (
          <>
            <SegmentedTabs
              className="scan-modes"
              idPrefix="scanmode"
              ariaLabel="What the scanner does"
              labels={SCANNER_MODES.map((m) => m.label)}
              selected={SCANNER_MODES.findIndex((m) => m.mode === scannerMode)}
              onSelect={(i) => pickMode(SCANNER_MODES[i].mode)}
              counts={scannerMode !== 'add' && scanned.length > 0 ? { 0: scanned.length } : {}}
              tabAttrs={(i): Record<string, string> => (i === 0 && scanned.length > 0 ? { 'aria-label': `Add cards, ${scanned.length} in the list` } : {})}
            />
            {!tipSeen && scannerMode !== 'sort' && (
              <div className="scan-tip" role="status">
                <span className="scan-tip-text"><b>New: sort a pile while you scan</b>Tap Sort a pile and each card is told its pile as you scan it.</span>
                <IconButton icon="close" label="Dismiss tip" onClick={hideTip} />
              </div>
            )}
          </>
        )}
        <div id="scanmode-panel" role={start.showSwitch && scannerMode ? 'tabpanel' : undefined} aria-labelledby={start.showSwitch && scannerMode ? `scanmode-tab-${SCANNER_MODES.findIndex((m) => m.mode === scannerMode)}` : undefined}>
        {tickKind && (tickKind === 'walk' || tickDeck) && (
          <div className="putaway-target" role="status">
            <span>
              Ticking off: {tickKind === 'walk' ? `walk list · ${walk?.title ?? ''}` : `${tickKind === 'pull' ? 'pull list' : 'put back list'} for ${tickDeck?.name ?? ''}`}
              {tickCount ? ` · ${tickCount.done} of ${tickCount.of}` : ''}
            </span>
          </div>
        )}
        {checkPlace && check && !target && (
          <div className="putaway-target" role="status">
            <span>Checking: {[placePath(placesOf(collections), checkPlace.id), check.section].filter(Boolean).join(' › ')}</span>
            {check.section !== null && (
              <button type="button" className="pull-chip" onClick={() => changeCheck({ ...check, section: null })}>
                Whole {checkPlace.kind === 'BINDER' ? 'binder' : checkPlace.kind === 'BOX' ? 'box' : 'location'}
              </button>
            )}
          </div>
        )}
        {(target || putAwayAuto) && (
          <button type="button" className="putaway-target" onClick={() => setChoosingPlace(true)} aria-label={`Putting away into ${target ? target.name : 'the location whose rules fit'} — change`}>
            <span>Putting away into: {target ? target.name : 'the location whose rules fit'}</span>
            <Icon name="expand_more" aria-hidden />
          </button>
        )}
        <div
          ref={zoom.viewRef}
          className={zoom.range ? 'scan-view zoomable' : 'scan-view'}
          data-no-pull
          {...(zoom.range ? { tabIndex: 0, role: 'group', 'aria-label': 'Camera — pinch, or press + and −, to zoom' } : {})}
        >
          <video ref={videoRef} className="scan-video" playsInline muted autoPlay />
          <div className="scan-guide-wrap">
            <div ref={guideRef} className="scan-guide" style={{ aspectRatio: String(CARD_ASPECT) }} key={flash}>
              <div className="scan-guide-title" />
            </div>
          </div>
          {camera === 'on' && <ScanZoomControl zoom={zoom} />}
          {camera !== 'on' && (
            <div className="scan-camera-note">
              <Icon name={camera === 'starting' ? 'photo_camera' : 'no_photography'} />
              {camera === 'starting' && 'Starting the camera…'}
              {camera === 'denied' && 'The camera is blocked for this site. Allow it in the browser’s site settings, then try again — or type names below.'}
              {camera === 'unsupported' && 'No camera here. Type card names below instead.'}
              {camera === 'failed' && 'The camera stopped or didn’t start. Close other apps using it and try again — or type names below.'}
              {(camera === 'failed' || camera === 'denied') && (
                <button type="button" className="btn line" onClick={() => { setCamera('starting'); setCameraAttempt((n) => n + 1) }}>
                  <Icon name="refresh" aria-hidden />Try again
                </button>
              )}
            </div>
          )}
        </div>

        {panelOn && (
          <div className="sr-only" aria-live="polite" aria-atomic="true">{panelRow ? lastScannedSpoken(panelRow, panel.how[panelRow.id], money) : ''}</div>
        )}
        {panelRow && (
          <LastScannedPanel
            row={panelRow}
            pile={scanned}
            how={panel.how[panelRow.id]}
            collections={collections}
            decks={decks}
            money={money}
            onOpen={() => navigate(`/card/${encodeURIComponent(panelRow.card.name)}?id=${panelRow.card.id}`)}
            onChangePrinting={() => setPickingArt(panelRow)}
            versions={versions[panelRow.id]}
            onPickVersion={(alt) => void pickVersion(panelRow.id, alt)}
            onUndo={() => undoScan(panelRow)}
            onFoil={() => toggleFoil(panelRow.id)}
          />
        )}

        <div className="scan-status">
          <div aria-live="polite" aria-atomic="true">
            {(camera === 'on' && loading) || status}
            {!(camera === 'on' && loading) && statusRarity?.status === status && <span className="sr-only">, {statusRarity.rarity}</span>}
          </div>
          {!(camera === 'on' && loading) && goalNote?.status === status && <div className="scan-goal"><Icon name="flag" aria-hidden />{goalNote.line}</div>}
          {!loading && camera === 'on' && <div className="scan-seen">Reading: {seen || '…'}</div>}
        </div>

        {camera === 'on' && !loading && (
          <button type="button" className="btn line block" onClick={() => { scanNow.current = true; setStatus('Reading…') }}>
            <Icon name="center_focus_strong" aria-hidden />Scan now
          </button>
        )}

        <form className="scan-type" onSubmit={(e) => { e.preventDefault(); void addTyped() }}>
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type a card name" aria-label="Card name" />
          <button type="submit" className="btn gold" disabled={!typed.trim() || lookingUp}>Add</button>
        </form>

        {scannerMode === 'sort' && !sorting && (
          <section className="scan-mode-prompt" aria-labelledby="scan-prompt-h">
            {lastRecipe ? (
              <>
                <h2 id="scan-prompt-h">{lastRecipe.name} · last used</h2>
                <p>{recipeLine(lastRecipe, (n) => money.formatLocal(n, Number.isInteger(n)))}</p>
                <div className="scan-mode-actions">
                  <button type="button" className="btn gold" onClick={() => startRecipe(lastRecipe)}>Start</button>
                  <button type="button" className="btn line" onClick={() => setRecipeSheet({ layout: null })}>Change recipe</button>
                </div>
                <button type="button" className="btn line block" onClick={() => setRecipeSheet({ layout: lastRecipe.id })}>Lay out piles first</button>
              </>
            ) : (
              <>
                <h2 id="scan-prompt-h">Sort a pile</h2>
                <p>Scan a pile and each card is told which pile it goes on — by colour, type, set, value, or what your decks and binders need.</p>
                <button type="button" className="btn gold block" onClick={() => setRecipeSheet({ layout: null })}>Choose a recipe</button>
              </>
            )}
          </section>
        )}
        {scannerMode === 'putAway' && !target && !putAwayAuto && (
          <section className="scan-mode-prompt" aria-labelledby="scan-prompt-h">
            <h2 id="scan-prompt-h">Put cards away</h2>
            <p>
              Pick the box or binder, and each card you scan goes straight in.
              {canLetAppChoose(placesOf(collections)) && ' Or let the app choose: each card goes to the first location whose rules fit it (Storage › Rule order).'}
            </p>
            <div className="scan-mode-actions">
              <button type="button" className="btn gold" onClick={() => setChoosingPlace(true)}>Pick a location</button>
              {canLetAppChoose(placesOf(collections)) && (
                <button type="button" className="btn line" onClick={() => { go({ putAway: PUT_AWAY_BY_RULE }); setStatus('Each card goes to the location whose rules fit it') }}>Let the app choose</button>
              )}
            </div>
          </section>
        )}
        {scannerMode === 'check' && !(check && checkPlace) && (
          <section className="scan-mode-prompt" aria-labelledby="scan-prompt-h">
            <h2 id="scan-prompt-h">Check a location</h2>
            <p>Scan everything in it, one card at a time: you'll see what's missing and what doesn't belong.</p>
            <button type="button" className="btn gold block" onClick={() => setChoosingCheck(true)}>Pick a location</button>
          </section>
        )}
        {sortMode && sort && <SortPilePanel session={sort} onChange={setSort} onDone={fileSort} />}
        {recipeMode && recipe && derived && (
          <RecipeScanPanel
            session={recipe}
            derived={derived}
            ctx={smart}
            voice={voice}
            rate={money.rate}
            onUndo={() => { changeLast(() => null); handsFree.current.rescan(); setStatus('Last card taken back') }}
            onWrong={() => setWrongCard(true)}
            learned={(() => { const last = recipe.scans.at(-1); return !!last && learned[last.id] !== undefined })()}
            onLearned={() => { const last = recipe.scans.at(-1); if (last) setLearnedOpen({ id: last.id, name: last.name, recipe: true }) }}
            onSend={sendTo}
            onPutInDeck={putInDeckNow}
            onApart={toggleApart}
            onDone={() => navigate('/sort?summary')}
            onFinishCheck={() => { const now = recipeNow.current; if (now) setRecipe({ ...now, checking: null }); navigate('/sort?summary') }}
          />
        )}
        {target && (() => {
          // A place with a size that's full, or nearly (collection/boxSpace.ts).
          const space = spaceOf(target, collections)
          if (!space) return null
          const warning = spaceRoom(space) <= 0
            ? overflowLine({ placeId: target.id, name: target.name, adding: 1, room: spaceRoom(space) })
            : nearlyFull(space) ? `${target.name}: ${roomLine(space).charAt(0).toLowerCase()}${roomLine(space).slice(1)}` : null
          return warning ? <div className="space-warn" role="status" style={{ marginTop: 8 }}>{warning}</div> : null
        })()}
        {target && session[0] && (() => {
          const last = session[0]
          return (
            <div className="putaway-last">
              <ArtImage className="thumb" src={toArtCrop(displayImageUrl(last.card))} seed={last.card.name} colors={last.card.color_identity} />
              <div className="storage-text">
                <b>{last.card.name}</b>
                {last.result !== 'here' && last.hint && <span className="file-in">File in: {last.hint}</span>}
                {last.result === 'here' && (
                  <button type="button" className="link" style={{ padding: 0, alignSelf: 'flex-start' }} onClick={() => anotherCopy(last)}>It's another copy — add it</button>
                )}
              </div>
              <span className={`putaway-badge ${last.result}`}>{last.label.charAt(0).toUpperCase() + last.label.slice(1)}</span>
            </div>
          )
        })()}
        {checkPlace && check && checkResult && !target && (() => {
          const last = checkResult.lines.at(-1)
          const off = checkResult.extra.slice().reverse().slice(0, 8)
          return (
            <>
              <div className="check-progress">
                <div className="pull-progress-h">
                  <b>{checkResult.here} of {checkResult.expected} scanned</b>
                  <span>{checkResult.here >= checkResult.expected ? 'All found' : 'Keep going'}</span>
                </div>
                <div className="storage-bar"><div style={{ width: `${checkResult.expected ? Math.min(100, (checkResult.here / checkResult.expected) * 100) : 0}%` }} /></div>
              </div>
              {last && (
                <div className={`check-last ${last.kind === 'HERE' ? 'here' : 'off'}`}>
                  <span>{last.scan.name}</span><span>{last.label}</span>
                </div>
              )}
              {off.length > 0 && (
                <>
                  <div className="check-head">Found something that doesn't belong</div>
                  <div className="putaway-rows">
                    {off.map((l, i) => <div key={i} className="check-off"><span>{l.scan.name}</span><span>{l.label}</span></div>)}
                  </div>
                </>
              )}
              <div className="putaway-head">
                <span>{check.scans.length} {check.scans.length === 1 ? 'card' : 'cards'} scanned</span>
                {check.scans.length > 0 && (
                  <button type="button" className="link" onClick={() => { changeCheck({ ...check, scans: check.scans.slice(0, -1) }); setStatus('Last scan taken back') }}>Undo last</button>
                )}
              </div>
              <button type="button" className="btn gold block" style={{ marginTop: 8 }} onClick={() => navigate(`/collections/place/${checkPlace.id}/check`)}>
                Finish check
              </button>
            </>
          )
        })()}
        {target && target.kind === 'BINDER' && target.sortRule && (() => {
          const waiting = looseCopies(target, cardsIn(collections, target.id)).length
          return waiting > 0 ? (
            <div className="putaway-last">
              <div className="storage-text">
                <b>{waiting} {waiting === 1 ? 'card' : 'cards'} to fit in order</b>
                <span>Keep them beside the binder — the steps say where each goes.</span>
              </div>
              <button type="button" className="btn gold" onClick={() => navigate(`/collections/place/${target.id}/fit`)}>Fit in order</button>
            </div>
          ) : null
        })()}
        {target && session.length > 0 && (
          <>
            <div className="putaway-head">
              <span>This session: {session.length} {session.length === 1 ? 'card' : 'cards'}</span>
              <button type="button" className="link" onClick={undoLast}>Undo last</button>
            </div>
            <div className="putaway-rows">
              {session.map((r) => (
                <div key={r.id} className="putaway-row">
                  <span>{r.card.name}</span>
                  <span className={r.result}>{r.where} · {r.label}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {scannerMode === 'add' && pileKept < scanned.length && (
          <div className="notice warn" style={{ marginTop: 12 }}>
            This browser is out of room to keep the whole pile. If the page reloads, only the newest {pileKept} of
            your {scanned.length} scans come back — add them to a deck or binder soon.
          </div>
        )}

        {scannerMode === 'add' && scanned.length > 0 && (
          <>
            <div className="scan-list-head">
              <span>
                {total} {total === 1 ? 'scan' : 'scans'}
                {repeats.size > 0 && ` · ${repeats.size} ${repeats.size === 1 ? 'card' : 'cards'} scanned more than once`}
              </span>
              <button type="button" className="btn gold" onClick={() => setPicking(true)}>
                <Icon name="add" aria-hidden />Add to…
              </button>
            </div>
            {repeats.size > 0 && (
              <div className="chips" style={{ marginBottom: 10 }}>
                <PillChip
                  label={filtered ? 'Showing repeats only' : 'Show repeats only'}
                  icon="filter_alt"
                  selected={filtered}
                  onClick={() => setRepeatsOnly((v) => !v)}
                />
              </div>
            )}
            <div className="list">
              {shownScans.map((s) => {
                const copy = copyNumber(scanned, s)
                const justNow = copy > 1 && scannedTwiceOver(scanned, s)
                return (
                <div key={s.id} className={`crow no-qty scan-row${justNow ? ' scan-double' : ''}`}>
                  <ArtImage className="thumb" src={toArtCrop(displayImageUrl(s.card))} seed={s.card.name} colors={s.card.color_identity} />
                  <div className="cmain">
                    <div className="cname">{s.card.name}</div>
                    <div className="cmeta">
                      {learned[s.id] !== undefined && (
                        <button type="button" className="chip scan-art" onClick={() => setLearnedOpen({ id: s.id, name: s.card.name, recipe: false })} aria-label={`Learned from your correction: ${s.card.name}`}>
                          <Icon name="school" aria-hidden />Learned
                        </button>
                      )}
                      {!s.exact && (
                        <button type="button" className="chip scan-art" onClick={() => setPickingArt(s)}>
                          <Icon name="image_search" aria-hidden />Best guess · pick art
                        </button>
                      )}
                      {copy > 1 && (
                        <span className={`badge ${justNow ? 'warn' : 'soft'}`}>
                          {justNow ? `copy ${copy} · scanned just now` : `copy ${copy}`}
                        </span>
                      )}
                      {s.exact
                        ? <button type="button" className="link" style={{ padding: 0 }} aria-label={`${printingName(s.card)} — change printing`} onClick={() => setPickingArt(s)}>{printingName(s.card)}</button>
                        : <span>{printingName(s.card)}</span>}
                    </div>
                    {canBeFoil(s.card) && (
                      <button type="button" className="chip scan-foil" aria-pressed={s.foil} aria-label={`Foil: ${s.card.name}`} onClick={() => toggleFoil(s.id)}>
                        <Icon name="auto_awesome" aria-hidden />Foil
                      </button>
                    )}
                  </div>
                  <div className="scan-qty">
                    <button type="button" className="ib" aria-label={`Take off this scan of ${s.card.name}`} onClick={() => removeScan(s.id)}>
                      <Icon name="delete" aria-hidden />
                    </button>
                  </div>
                </div>
                )
              })}
              {filtered && shownScans.length === 0 && <div className="empty-state">Nothing scanned twice.</div>}
            </div>
          </>
        )}
        </div>
      </div>

      {recipeSheet && (
        <Suspense fallback={null}>
        <RecipeSheet
          layout={recipeSheet.layout}
          onClose={() => setRecipeSheet(null)}
          onScan={() => {
            setRecipeSheet(null)
            const next = loadRecipeSession()
            if (next) { setRecipe(next); go({ recipe: '' }); setStatus(`Sorting with ${next.recipe.name} — show the first card`) }
            else enterSort()
          }}
          onClassic={() => { setRecipeSheet(null); startClassic() }}
        />
        </Suspense>
      )}

      {choosingCheck && (
        <PlacePicker
          title="Check which place?"
          onPick={(id) => { setChoosingCheck(false); chooseCheck(id) }}
          onClose={() => setChoosingCheck(false)}
        />
      )}

      {askCarry !== null && (
        <Dialog
          title={`Keep the ${askCarry} scanned ${askCarry === 1 ? 'card' : 'cards'} in the list?`}
          onDismiss={() => setAskCarry(null)}
          actions={
            <>
              <button type="button" className="btn danger" onClick={() => { setAskCarry(null); setCarryAsked(true); setScanned([]); switchMode('sort') }}>Clear the list</button>
              <button type="button" className="btn gold" onClick={() => { setAskCarry(null); setCarryAsked(true); switchMode('sort') }}>Keep them</button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>
            {askCarry === 1 ? "It hasn't" : "They haven't"} been added anywhere yet. The pile you sort now is filed on its own — the list waits in Add cards until you come back to it.
          </p>
        </Dialog>
      )}

      {leaving && (
        <Dialog
          title={`Leave ${total} ${total === 1 ? 'scan' : 'scans'} behind?`}
          onDismiss={() => setLeaving(null)}
          actions={
            <>
              <button type="button" className="btn line" onClick={() => { setLeaving(null); setPicking(true) }}>Put them away</button>
              <button type="button" className="btn danger" onClick={() => { const go = leaving; setScanned([]); setLeaving(null); go?.() }}>Leave</button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>They haven't been put into a deck or binder yet, and leaving throws them away.</p>
        </Dialog>
      )}

      {labelId && (
        <PlaceLabelSheet
          placeId={labelId}
          onPutAway={(id) => { closeLabel(); setParams({ putAway: id }, { replace: true }) }}
          onOpen={(id) => { closeLabel(); navigate(`/collections/place/${id}`) }}
          onPull={(deckId, id) => { closeLabel(); navigate(`/decks/${deckId}/pull?place=${encodeURIComponent(id)}`) }}
          onClose={closeLabel}
        />
      )}

      {choosingPlace && (
        <PlacePicker
          title="Put cards away into…"
          onPick={(id) => setParams({ putAway: id }, { replace: true })}
          onClose={() => setChoosingPlace(false)}
        />
      )}

      {wrongCard && recipe?.scans.at(-1) && (
        <Dialog
          title={`Not ${recipe.scans.at(-1)!.name}?`}
          onDismiss={() => setWrongCard(false)}
          actions={<>
            <button type="button" className="btn line" onClick={() => { setWrongCard(false); setPickingRecipeArt(true) }}>Pick the printing</button>
            <button type="button" className="btn line" onClick={() => { const last = recipe.scans.at(-1); setWrongCard(false); if (last) setDifferentFor({ id: last.id, recipe: true }) }}>It's a different card</button>
            <button type="button" className="btn gold" onClick={() => { changeLast(() => null); handsFree.current.rescan(); setWrongCard(false); setStatus('Show the card again') }}>Rescan it</button>
          </>}
        >
          <p className="muted" style={{ margin: 0 }}>Right card, wrong printing: pick the one you're holding. A different card: rescan it — it's taken off its pile first — or say which card it is, and the scanner learns it.</p>
        </Dialog>
      )}
      {learnedOpen && (
        <Dialog
          title="Learned"
          onDismiss={() => setLearnedOpen(null)}
          actions={<>
            <button type="button" className="btn line" onClick={() => { const open = learnedOpen; setLearnedOpen(null); forgetLearned(open.id) }}>Forget it</button>
            <button
              type="button"
              className="btn gold"
              onClick={() => {
                const open = learnedOpen
                setLearnedOpen(null)
                if (open.recipe) setPickingRecipeArt(true)
                else { const row = scanned.find((s) => s.id === open.id); if (row) setPickingArt(row) }
              }}
            >Pick another printing</button>
          </>}
        >
          <p className="muted" style={{ margin: 0 }}>You corrected this before, so it went in as {learnedOpen.name}. Forget it, and the scanner goes by what it reads again.</p>
        </Dialog>
      )}
      {pickingRecipeArt && recipe?.scans.at(-1) && (
        <PrintingPicker
          name={recipe.scans.at(-1)!.name}
          currentId={recipe.scans.at(-1)!.scryfallId}
          onPick={(card) => { setPickingRecipeArt(false); setRecipePrinting(card) }}
          onClose={() => setPickingRecipeArt(false)}
          onDifferent={() => { const last = recipe.scans.at(-1); setPickingRecipeArt(false); if (last) setDifferentFor({ id: last.id, recipe: true }) }}
        />
      )}
      {pickingArt && (
        <PrintingPicker
          name={pickingArt.card.name}
          currentId={pickingArt.card.id}
          onPick={(card) => setPrinting(pickingArt.id, card)}
          onClose={() => setPickingArt(null)}
          onDifferent={() => { setDifferentFor({ id: pickingArt.id, recipe: false }); setPickingArt(null) }}
        />
      )}
      {differentFor && <DifferentCardSearch onPick={(name) => void differentNamed(differentFor, name)} onClose={() => setDifferentFor(null)} />}
      {differentPick && (
        <PrintingPicker
          name={differentPick.name}
          currentId=""
          onPick={(card) => { const target = differentPick; setDifferentPick(null); fixScan(target, card) }}
          onClose={() => setDifferentPick(null)}
        />
      )}

      {picking && (
        <AddToSheet
          verb="add"
          what={`${total} ${total === 1 ? 'card' : 'cards'}`}
          unsorted
          create
          // Each scan is a copy and says whether it's foil, so there's nothing to count or switch here.
          quantity={null}
          // A deck's sideboard too: a draft or sealed pool is scanned straight in.
          sideboard
          onPick={addAllTo}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
