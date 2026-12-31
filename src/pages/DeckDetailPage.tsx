import { useEffect, useMemo, useState } from 'react'
import { allIntoBinder, assignedCopies, cardBindersLine, sortingBinderIds, sortingBinders, withCardBinders } from '../collection/binderViews'
import { BinderPickDialog } from '../collection/BinderViewsUi'
import { countsAsOwned, ownedCopies } from '../collection/ownedCopies'
import { SamplesBar } from '../onboarding/GetStarted'
import { allUserTags, userTagsOf } from '../collection/userTags'
import { PrintingPicker, printingName } from '../components/PrintingPicker'
import { useMoney } from '../money/currency'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useSync } from '../sync/SyncContext'
import { TopBar } from '../components/TopBar'
import { Icon } from '../components/Icon'
import { CardZoomModal, zoomSteps } from '../components/CardZoomModal'
import { ActionSheet } from '../components/ActionSheet'
import type { SheetAction } from '../components/ActionSheet'
import { AddToDeckSection, DeckCardRow, DeckCardTile } from '../components/DeckCardViews'
import { lentCopies, lentFromDeck } from '../collection/storagePlaces'
import { useAddSearch, useComboPieces, useDeckCombos } from '../components/useDeckCardSearch'
import { ComboPieceWarningDialog, DeckImportDialog, SwapPickerDialog } from '../components/DeckBuildingDialogs'
import { combosWithCard } from '../decks/considering'
import { hasSideboard, MAX_SIDEBOARD, sideboardCount, sideboardLimit, sideboardName } from '../decks/sideboard'
import { BASIC_LAND_FOR, isLimited, poolCopies, poolGroups } from '../decks/limited'
import { BasicLandsDialog, PoolPairsHint } from '../components/LimitedPanels'
import { AddToSheet, type AddTarget } from '../components/AddToSheet'
import { getByExactName, getCardsByIds } from '../api/scryfall'
import { deckPlace } from '../collection/addTo'
import { addableCards } from '../decks/addSearch'
import { CARD_FILTERS, CARD_FILTER_LABELS, filterCounts, noMatchMessage, passesFilter, type CardFilter } from '../decks/comboPieces'
import { ExportDeckDialog } from '../components/ExportDeckDialog'
import { ShareDialog } from '../social/ShareDialog'
import { MakeDeckGoalDialog } from '../collection/GoalsUi'
import { WhoHasItSheet } from '../social/WhoHasIt'
import { missingCards } from '../decks/missing'
import { canPair, secondCommanderKind, SECOND_COMMANDER_NOUN, type SecondCommanderKind } from '../decks/pairing'
import { buyCardUrl, buyListUrl } from '../api/buy'
import { deckProxyCopies, proxiesHeldElsewhere, proxyCopies, proxySwaps } from '../decks/proxies'
import { heldCopies } from '../collection/binderFlows'
import { holdsCards, pullNeeds } from '../collection/pullList'
import { matchedTags, matchesNameOrTag, tagLabel, tagsOf, useRoleTags } from '../tags/roleTags'
import { useAddCardTo } from '../components/useAddCardTo'
import { useAddCheck } from '../components/useAddCheck'
import { useUndoBar } from '../components/useUndoBar'
import { doneMessage } from '../collection/addTo'
import { backImageUrl, cardTags, displayImageUrl, displayManaCost, displayOracleText, entryCanBeCommander, type ScryfallCard } from '../types/scryfall'
import { DeckSuggestions } from '../components/DeckSuggestions'
import { ShareSwitch } from '../social/ShareDialog'
import { ownedNameKeys } from '../collection/owned'
import { DeckSwaps } from '../components/DeckSwaps'
import { DeckUpgrade } from '../components/DeckUpgrade'
import { DeckStats, deckFigures, useDeckCardData } from '../components/DeckStats'
import { PlaytestDialog } from '../components/PlaytestDialog'
import { ProxyPrintDialog } from '../components/ProxyPrintDialog'
import { markPrintedAsProxies, picksForDeck } from '../decks/proxySheet'
import { CompareScreen, ComparePickerDialog, type CompareTarget } from '../components/CompareDialogs'
import { Dialog } from '../components/Dialog'
import { LegalityDialog, LegalityPill, type LegalityActions } from '../components/DeckLegality'
import { deckLegality, type Issue } from '../decks/deckLegality'
import {
  ArtImage, CountUp, IconButton, ManaPips, PillChip, SearchPill, SegmentedTabs, TYPE_GROUPS, TYPE_PLURALS,
  primaryTypeOf, rise, toArtCrop, useBack, useLayoutSize, useScrollProgress,
} from '../components/kit'
import { useDeckColors } from '../components/useDeckColors'
import { LAST_DECK_KEY } from '../components/Layout'
import {
  GAME_MODES, GAME_MODES_USING_COMMANDER, GAME_MODE_LABELS,
  DECK_OWNERSHIP_OPTIONS, DECK_OWNERSHIP_LABELS, DECK_OWNERSHIP_DESCRIPTIONS,
} from '../types/models'
import type { Deck, DeckCardEntry, DeckOwnership, GameMode } from '../types/models'
import { AboutPanel, CardCategoriesDialog, CategoryDialog, CompanionPanel, DeckValuePanel, FolderDialog, useDeckChange } from '../components/DeckExtras'
import { DECK_GROUPINGS, DECK_GROUPING_LABELS, categoryCounts, groupCards, withSuggestedCategories, type CardFacts, type DeckGrouping } from '../decks/categories'
import { companionEntry, companionNamed, withCompanion } from '../decks/companion'
import { folderOf, isArchived, withArchived } from '../decks/deckFolders'
import { deckValueOf, recordDeckValue } from '../decks/deckValueHistory'

/** Whether the deck's Cards tab shows a list or a grid of card images, remembered in this browser. */
const DECK_VIEW_KEY = 'mtgweb_deck_cards_view'
/** How the Cards tab groups the deck (decks/categories.ts), remembered in this browser for every deck. */
const DECK_GROUPING_KEY = 'mtgweb_deck_grouping'

/** The deck menu's groups, in order; the two longest start folded. The Android app's DECK_MENU_GROUPS. */
const DECK_MENU_GROUPS = ['Play', 'Cards', 'Your cards', 'Deck']

export function DeckDetailPage() {
  const money = useMoney()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const back = useBack('/decks')
  const size = useLayoutSize()
  const {
    decks, collections, setCardQuantity, removeCardFromDeck, setCommander, setPartnerCommander, deleteDeck, addToWishlist,
    setDeckOwnership, swapInProxy, changeDeckPrinting, stopConsidering, considerIntoDeck, setCardTags, setReplaceable, recordUndo,
    moveToConsidering, swapConsidered, importIntoDeck, setSideboardQuantity, moveToSideboard, moveToMain,
    addCardToDeck, importIntoCollection, changeDeckBinders,
  } = useSync()
  const addCardTo = useAddCardTo()
  const confirmAdd = useAddCheck()
  const showUndo = useUndoBar()
  // Tags the user has written on their own copies: shown in the zoom, and searchable with the rest.
  const knownTags = useMemo(() => allUserTags(decks, collections), [decks, collections])
  const deck = decks.find((d) => d.id === id)
  const deckColors = useDeckColors(deck ? [deck] : [])
  const cardData = useDeckCardData(deck)
  // What each card does (mana ramp, removal…): searched with the name, shown in the zoom and Stats.
  const { tags: roleTags, loading: tagging } = useRoleTags(deck ? [...deck.cards, ...(deck.sideboard ?? []), ...(deck.considering ?? [])].map((c) => c.name) : [])
  // A deck just made from scratch opens where its next step is (see landingTab in decks/newDeck.ts);
  // a comment's "Consider a swap" opens Considering (social/DeckComments.tsx).
  const opening = (useLocation().state as { tab?: 'Cards' | 'Suggestions' | 'Considering' } | null)?.tab
  const [tabName, setTabName] = useState<'Cards' | 'Considering' | 'Stats' | 'Suggestions' | 'Details'>(opening ?? 'Cards')
  const [filter, setFilter] = useState('')
  // The chips under the search: every card, only the cut candidates, or only the combo pieces.
  const [cardFilter, setCardFilter] = useState<CardFilter>('ALL')
  const [view, setView] = useState<'list' | 'grid'>(() => {
    try { return localStorage.getItem(DECK_VIEW_KEY) === 'grid' ? 'grid' : 'list' } catch { return 'list' }
  })
  const [grouping, setGrouping] = useState<DeckGrouping>(() => {
    try {
      const saved = localStorage.getItem(DECK_GROUPING_KEY)
      return (DECK_GROUPINGS as readonly string[]).includes(saved ?? '') ? saved as DeckGrouping : 'TYPE'
    } catch { return 'TYPE' }
  })
  const chooseGrouping = (next: DeckGrouping) => {
    setGrouping(next)
    try { localStorage.setItem(DECK_GROUPING_KEY, next) } catch { /* this visit only */ }
  }
  // A card whose categories are being picked, a category being set up, and the folder picker.
  const [categoriesFor, setCategoriesFor] = useState<DeckCardEntry | null>(null)
  const [categoryOpen, setCategoryOpen] = useState<string | null>(null)
  const [filing, setFiling] = useState(false)
  const { one: changeDeck } = useDeckChange()
  const switchView = () => {
    const next = view === 'list' ? 'grid' : 'list'
    setView(next)
    try { localStorage.setItem(DECK_VIEW_KEY, next) } catch { /* this visit only */ }
  }
  // Cards from all of Magic for what's typed in the search, offered under the deck's own matches.
  const addResults = useAddSearch(filter)
  const combo = useComboPieces(deck)
  // The deck's combos, for the warning before a combo piece is marked as a cut candidate.
  const deckCombos = useDeckCombos(deck)
  // Swaps: a deck card choosing what replaces it, or a considered card choosing what it replaces.
  const [swapOut, setSwapOut] = useState<DeckCardEntry | null>(null)
  const [swapIn, setSwapIn] = useState<DeckCardEntry | null>(null)
  // A combo piece the user asked to mark as a cut candidate, waiting for a yes.
  const [comboWarningFor, setComboWarningFor] = useState<DeckCardEntry | null>(null)
  const [importing, setImporting] = useState(false)
  const [zoomId, setZoomId] = useState<string | null>(null)
  // A suggestion opened to read: it belongs to neither list, so it zooms on its own.
  const [zoomSuggestion, setZoomSuggestion] = useState<ScryfallCard | null>(null)
  const [cardSheet, setCardSheet] = useState<DeckCardEntry | null>(null)
  // The sideboard has its own card sheet and zoom: the same printing can be in both lists.
  const [sideSheet, setSideSheet] = useState<DeckCardEntry | null>(null)
  const [sideZoomId, setSideZoomId] = useState<string | null>(null)
  // A sideboard card whose remove-confirmation is up.
  const [removingSide, setRemovingSide] = useState<DeckCardEntry | null>(null)
  const [deckSheet, setDeckSheet] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [whoHas, setWhoHas] = useState(false)
  const [makingGoal, setMakingGoal] = useState(false)
  const [goldfish, setGoldfish] = useState(false)
  const [printingProxies, setPrintingProxies] = useState(false)
  // "Compare with…": first the picker (a deck or a saved version), then the comparison itself.
  const [comparePicking, setComparePicking] = useState(false)
  const [compareWith, setCompareWith] = useState<CompareTarget | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Draft and sealed: the basic lands being chosen, and the binder the pool is being copied to.
  const [addingBasics, setAddingBasics] = useState(false)
  const [poolToBinder, setPoolToBinder] = useState(false)
  // A commander (or partner) about to come out of the deck, waiting for a yes.
  const [removingCommander, setRemovingCommander] = useState<DeckCardEntry | null>(null)
  // Taking the last copy out removes the card, which is easy to do by accident on a small − button:
  // it's asked about first. The card being asked about, while the question is up.
  const [removingLast, setRemovingLast] = useState<DeckCardEntry | null>(null)
  // The header's legality pill tapped: every problem, in a dialog (DeckLegality.tsx).
  const [legalityOpen, setLegalityOpen] = useState(false)
  // What the deck asks for that your binders and the decks you hold don't cover — for
  // "Who has it?", buying, and the Wishlist. Copies in another deck of yours count.
  const missing = useMemo(() => (deck ? missingCards(deck, collections, decks) : []), [deck, collections, decks])
  const [notice, setNotice] = useState<string | null>(null)
  // Which binder a card's real copies are kept in (collection/binderViews.ts): the card whose binder is
  // being picked, and "Put all cards in a binder…". Physical and Proxy decks only.
  const sorting = useMemo(() => sortingBinders(collections), [collections])
  const binderNames = useMemo(() => new Map(sorting.map((b) => [b.id, b.name])), [sorting])
  const [binderFor, setBinderFor] = useState<DeckCardEntry | null>(null)
  const [puttingAllInBinder, setPuttingAllInBinder] = useState(false)
  /** Every real copy of [entry] this deck owns into binder [binderId]; null: into none (it shows in No binder). */
  const setCardBinder = (entry: DeckCardEntry, binderId: string | null) => {
    if (!deck) return
    changeDeckBinders((d) => {
      if (d.id !== deck.id) return d
      const e = d.cards.find((c) => c.scryfallId === entry.scryfallId)
      if (!e) return d
      const owned = ownedCopies(d, e)
      return withCardBinders(d, e.scryfallId, binderId === null || owned <= 0 ? [] : [{ id: binderId, qty: owned }])
    })
  }
  // "Only cards I own" on the Suggestions tab: suggestions and budget swaps limited to cards in the
  // user's binders (the Unsorted pile too, not the Wishlist, and not copies in decks).
  const [ownedOnly, setOwnedOnly] = useState(false)
  const ownedKeys = useMemo(() => ownedNameKeys(collections), [collections])
  // A card whose printing is being changed: another art, another set.
  const [changingPrinting, setChangingPrinting] = useState<DeckCardEntry | null>(null)
  // Its copies out on loan (collection/loans.ts): the deck still lists them, marked lent out.
  const lentHere = useMemo(() => (deck ? lentCopies(collections, [deck]).filter((l) => l.card.deckId === deck.id) : []), [collections, deck])
  const lentOutOf = (entry: DeckCardEntry) => (lentHere.length === 0 ? 0 : lentFromDeck(lentHere, deck!.id, entry.name))
  // A deck built with proxies: how many are left, and which you already own a real copy of.
  const proxiesLeft = deck ? deckProxyCopies(deck) : 0
  const swaps = useMemo(
    () => (deck ? proxySwaps(collections, [deck]) : []),
    [collections, deck],
  )
  // Proxies you own a real copy of, but only in another deck: pointed out, never moved for you.
  const elsewhere = useMemo(
    () => (deck ? proxiesHeldElsewhere(collections, decks, deck) : []),
    [collections, decks, deck],
  )
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 3500)
    return () => window.clearTimeout(t)
  }, [notice])
  const progress = useScrollProgress(200)

  useEffect(() => {
    if (deck) localStorage.setItem(LAST_DECK_KEY, deck.id)
  }, [deck?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Today's value, for the deck's value over time (decks/deckValueHistory.ts).
  useEffect(() => {
    if (!deck || !cardData) return
    const value = deckValueOf(deck, new Map([...cardData.values()].map((c) => [c.id, c.prices?.usd ? Number(c.prices.usd) : null])))
    if (value) recordDeckValue(deck.id, value.usd, value.cards)
  }, [cardData]) // eslint-disable-line react-hooks/exhaustive-deps

  // Desktop shows stats beside the cards, so its tabs have no Stats tab.
  const tabs: ('Cards' | 'Considering' | 'Stats' | 'Suggestions' | 'Details')[] =
    size === 'desktop' ? ['Cards', 'Considering', 'Suggestions', 'Details'] : ['Cards', 'Considering', 'Stats', 'Suggestions', 'Details']
  const tab = tabs.includes(tabName) ? tabName : 'Cards'

  if (!deck) {
    return (
      <>
        <TopBar title="Deck" onBack={back} />
        <div className="content-scroll">
          <div className="empty-state"><Icon name="style" />Deck not found. It may have been deleted.</div>
        </div>
      </>
    )
  }

  const colors = deckColors[deck.id] ?? []
  const usesCommander = GAME_MODES_USING_COMMANDER.has(deck.gameMode as GameMode)
  const commanderIds = new Set([deck.commander?.scryfallId, deck.partnerCommander?.scryfallId].filter(Boolean))
  const totalCards = deck.cards.reduce((s, c) => s + c.quantity, 0)
  const considering = deck.considering ?? []
  const side = deck.sideboard ?? []
  // Shown for a format with a sideboard, and for any deck that still has cards there (one switched to Commander).
  const showSideboard = hasSideboard(deck.gameMode) || side.length > 0
  // A draft or sealed deck: its sideboard is the pool it's built from (decks/limited.ts).
  const limited = isLimited(deck.gameMode)
  const sideName = sideboardName(deck.gameMode)
  const sideLimit = sideboardLimit(deck.gameMode)
  const zoomEntry = deck.cards.find((c) => c.scryfallId === zoomId) ?? considering.find((c) => c.scryfallId === zoomId) ?? null
  // A card that's only being thought about: the zoom offers to add it rather than counting copies.
  const zoomConsidered = !!zoomEntry && !deck.cards.some((c) => c.scryfallId === zoomEntry.scryfallId)
  const commanders = [deck.commander, deck.partnerCommander].filter((c): c is DeckCardEntry => !!c)
  const figures = deckFigures(deck, cardData)
  // Null while the cards' data loads: the pill says "Checking…". Offline, the cards it couldn't read count as unchecked.
  const legality = cardData === undefined ? null : deckLegality(deck, cardData ?? new Map())
  const legalityEntry = (issue: Issue) => (issue.sideboard ? side : deck.cards).find((c) => c.scryfallId === issue.scryfallId)
  const legalityActions: LegalityActions = {
    onOpen: (issue) => {
      if (!issue.scryfallId) return
      setLegalityOpen(false)
      if (issue.sideboard) setSideZoomId(issue.scryfallId)
      else setZoomId(issue.scryfallId)
    },
    onReduce: (issue) => {
      const { scryfallId, fixQuantity: quantity } = issue
      if (!scryfallId || quantity == null) return
      const undo = recordUndo(() => setCardQuantity(deck.id, scryfallId, quantity))
      showUndo({ message: `Reduced ${issue.card ?? ''} to ${quantity} ${quantity === 1 ? 'copy' : 'copies'}.`, undo })
    },
    onMoveToConsidering: (issue) => {
      const entry = legalityEntry(issue)
      if (entry) toConsidering(entry)
    },
    onRemove: (issue) => {
      const entry = legalityEntry(issue)
      if (!entry) return
      if (issue.sideboard) { setLegalityOpen(false); setRemovingSide(entry) } else if (commanderIds.has(entry.scryfallId)) { setLegalityOpen(false); setRemovingCommander(entry) } else {
        const undo = recordUndo(() => removeCardFromDeck(deck.id, entry.scryfallId))
        showUndo({ message: `Removed ${entry.name} from ${deck.name}.`, undo })
      }
    },
    onSizeFix: (adding) => { setLegalityOpen(false); setTabName(adding ? 'Suggestions' : 'Cards') },
    canConsider: (issue) => !issue.sideboard && !commanderIds.has(issue.scryfallId),
  }
  const q = filter.trim().toLowerCase()
  const matches = (c: DeckCardEntry) =>
    passesFilter(c, cardFilter, combo) &&
    (!q || matchesNameOrTag(c.name, [...tagsOf(roleTags, c.name), ...(c.userTags ?? [])], q) || (c.typeLine ?? '').toLowerCase().includes(q))
  const counts = filterCounts(deck.cards, combo)
  // Scryfall's matches the deck doesn't have yet, by name.
  const addable = addableCards(addResults, deck.cards.map((c) => c.name))
  // A search that found cards by their tag says which, since tags only show in the zoom.
  const tagHits = q ? [...new Set(deck.cards.filter((c) => matches(c) && !c.name.toLowerCase().includes(q)).flatMap((c) => matchedTags(tagsOf(roleTags, c.name), q)))] : []
  const shownCount = q ? deck.cards.filter(matches).length : 0

  // What grouping needs of each card: what Scryfall says of it, and its role tags.
  const factsOf = (e: DeckCardEntry): CardFacts | undefined => {
    const roles = tagsOf(roleTags, e.name).map(tagLabel)
    const card = cardData?.get(e.scryfallId)
    if (!card) return grouping === 'ROLE' ? { cmc: null, colors: null, land: false, roles } : undefined
    return { cmc: card.cmc ?? null, colors: card.colors ?? card.card_faces?.[0]?.colors ?? null, land: primaryTypeOf(card.type_line ?? e.typeLine) === 'Land', roles }
  }
  const groups: { type: string; label: string; cards: DeckCardEntry[]; count: number; target: number | null; category?: string }[] = grouping === 'TYPE'
    ? TYPE_GROUPS.map((type) => {
      const cards = deck.cards
        .filter((c) => !commanderIds.has(c.scryfallId) && primaryTypeOf(c.typeLine) === type && matches(c))
        .sort((a, b) => a.name.localeCompare(b.name))
      return { type, label: TYPE_PLURALS[type], cards, count: cards.reduce((s, c) => s + c.quantity, 0), target: null }
    }).filter((g) => g.cards.length > 0)
    : groupCards(deck.cards.filter((c) => !commanderIds.has(c.scryfallId) && matches(c)), grouping, factsOf, q || cardFilter !== 'ALL' ? {} : deck.categoryTargets ?? {})
      .map((g) => ({ type: g.key, label: g.label, cards: g.cards, count: g.count, target: g.target, category: grouping === 'CATEGORY' && g.key !== 'cat:' ? g.label : undefined }))
  // A category's count is the whole deck's, commanders included, against its target.
  const catCounts = grouping === 'CATEGORY' ? categoryCounts(deck) : {}
  const shownCommanders = commanders.filter(matches)
  // The cards as the list shows them, which the zoom swipes along.
  const listed = [...shownCommanders, ...groups.flatMap((g) => g.cards)].filter((c, i, all) => all.indexOf(c) === i)
  // The sideboard's cards, after the main deck's groups. The chips are about the main deck, so only
  // "All" shows them.
  const sideShown = side.filter((c) => cardFilter === 'ALL' && matches(c)).sort((a, b) => a.name.localeCompare(b.name))
  // A pool is shown by colour once its cards are known, and the zoom swipes along it in that order.
  const pool = limited && cardData ? poolGroups(sideShown, cardData) : null
  const sideListed = pool ? pool.flatMap((g) => g.cards) : sideShown
  const sideZoomEntry = side.find((c) => c.scryfallId === sideZoomId) ?? null

  // The second commander this card could be next to the main one (decks/pairing.ts): a partner, a
  // Background, a Doctor… Null when the two can't lead together.
  function pairsAs(entry: DeckCardEntry): SecondCommanderKind | null {
    const main = deck!.commander
    if (!main || entry.scryfallId === main.scryfallId || !canPair(main, entry)) return null
    return secondCommanderKind(main) ?? 'PARTNER'
  }

  /**
   * A deck card's ⋮, grouped as on the phone: who leads the deck, the card within this deck, then
   * elsewhere — and Remove last, in the danger style.
   */
  function cardActions(entry: DeckCardEntry): SheetAction[] {
    const isCommander = commanderIds.has(entry.scryfallId)
    const actions: SheetAction[] = []
    // Commander: who leads the deck.
    const commander = 'Commander'
    if (usesCommander && !isCommander && entryCanBeCommander(entry, deck!.gameMode)) {
      actions.push({ label: 'Set as commander', icon: 'star', tone: 'gold', section: commander, detail: deck!.commander ? `Replaces ${deck!.commander.name}` : undefined, onClick: () => setCommander(deck!.id, entry) })
    }
    const pairKind = usesCommander && !isCommander ? pairsAs(entry) : null
    if (pairKind) {
      actions.push({ label: `Set as ${SECOND_COMMANDER_NOUN[pairKind]}`, icon: 'star_half', tone: 'gold', section: commander, onClick: () => setPartnerCommander(deck!.id, entry) })
    }
    if (isCommander) {
      actions.push({
        label: 'Remove as commander',
        icon: 'star_outline',
        detail: 'Stays in the deck',
        section: commander,
        onClick: () => (deck!.partnerCommander?.scryfallId === entry.scryfallId ? setPartnerCommander(deck!.id, null) : setCommander(deck!.id, null)),
      })
    }
    // In this deck: cutting, swapping and moving it within the deck's own lists, and its printing.
    const inDeck = 'In this deck'
    // A cut candidate stays in the deck, flagged as the first thing to take out for something better.
    if (!isCommander) {
      actions.push(entry.replaceable
        ? { label: 'Not a cut candidate', icon: 'swap_horiz', section: inDeck, onClick: () => setReplaceable(deck!.id, entry.scryfallId, false) }
        : { label: 'Mark as cut candidate', icon: 'swap_horiz', detail: 'Stays in, flagged as first to go', section: inDeck, onClick: () => markCut(entry) })
      // Swapping and moving keep the card on Considering, so either can be taken back.
      if (considering.length > 0) {
        actions.push({ label: 'Swap with a considered card', icon: 'swap_horiz', section: inDeck, onClick: () => setSwapOut(entry) })
      }
      actions.push({ label: 'Move to Considering', icon: 'drive_file_move', detail: 'Out of the deck, still on your list', section: inDeck, onClick: () => toConsidering(entry) })
      if (hasSideboard(deck!.gameMode)) {
        actions.push({ label: `Move to ${sideName.toLowerCase()}`, icon: 'drive_file_move', section: inDeck, onClick: () => toSideboard(entry) })
      }
    }
    actions.push({
      label: 'Categories…', icon: 'label', section: inDeck,
      detail: entry.categories?.length ? entry.categories.join(', ') : 'Your own groups: Ramp, Removal, Win cons…',
      onClick: () => setCategoriesFor(entry),
    })
    actions.push({ label: 'Change printing', icon: 'swap_horiz', detail: 'Another art or set — the copies stay', section: inDeck, onClick: () => setChangingPrinting(entry) })
    // Which binder its real copies are kept in; they stay in the deck (collection/binderViews.ts).
    if (countsAsOwned(deck!) && ownedCopies(deck!, entry) > 0) {
      const line = cardBindersLine(assignedCopies(deck!, entry), binderNames)
      actions.push({ label: line ? `${line} · change` : 'Add to binder…', icon: 'collections', detail: "Where it's kept when it's out of the deck — it stays in the deck", section: inDeck, onClick: () => setBinderFor(entry) })
    }
    // Elsewhere: the card itself, away from the deck.
    actions.push({ label: 'View card', icon: 'visibility', section: 'Elsewhere', onClick: () => setZoomId(entry.scryfallId) })
    // Last, set apart, in the danger style.
    actions.push({
      label: 'Remove from deck',
      icon: 'delete',
      tone: 'danger',
      onClick: () => (isCommander ? setRemovingCommander(entry) : removeCardFromDeck(deck!.id, entry.scryfallId)),
    })
    return actions
  }

  /** Flags a cut candidate — asking first when it's a piece of one of the deck's combos. */
  const markCut = (entry: DeckCardEntry) => {
    if (deckCombos && combosWithCard(deckCombos.included, entry.name).length > 0) setComboWarningFor(entry)
    else setReplaceable(deck.id, entry.scryfallId, true)
  }
  const toConsidering = (entry: DeckCardEntry) => {
    const undo = recordUndo(() => moveToConsidering(deck.id, entry.scryfallId))
    showUndo({ message: doneMessage('move', entry.name, deckPlace(deck.name, true)), undo })
  }
  const copiesOf = (entry: DeckCardEntry) => (entry.quantity > 1 ? `${entry.quantity} × ${entry.name}` : entry.name)
  const toSideboard = async (entry: DeckCardEntry) => {
    // Asked first when the sideboard would go past its 15 cards.
    const ok = await confirmAdd(deck, [entry], (e) => ({ scryfallId: e.scryfallId, name: e.name, quantity: e.quantity, toSideboard: true }), { moving: true })
    if (!ok) return
    // The sideboard only lists a card: the real copies go back to their binders (or No binder).
    const back = countsAsOwned(deck) ? ownedCopies(deck, entry) : 0
    const undo = recordUndo(() => moveToSideboard(deck.id, entry.scryfallId))
    const note = back > 0 ? ` · ${back === 1 ? 'Your copy is' : `Your ${back} copies are`} back in ${assignedCopies(deck, entry).length === 0 ? 'No binder' : back === 1 ? 'its binder' : 'their binders'}` : ''
    showUndo({ message: doneMessage('move', copiesOf(entry), deckPlace(deck.name, false, true, limited)) + note, undo })
  }
  const toMain = (entry: DeckCardEntry) => {
    const undo = recordUndo(() => moveToMain(deck.id, entry.scryfallId))
    showUndo({ message: doneMessage('move', copiesOf(entry), deck.name), undo })
  }
  /** What a sideboard card's ⋮ offers: back into the main deck, off the sideboard, a look at it. */
  const sideActions = (entry: DeckCardEntry): SheetAction[] => {
    const isCompanion = companionEntry(deck)?.scryfallId === entry.scryfallId
    return [
      { label: 'View card', icon: 'visibility', onClick: () => setSideZoomId(entry.scryfallId) },
      // One of the ten companions can be marked as the deck's (decks/companion.ts).
      ...(isCompanion
        ? [{ label: 'Not the companion', icon: 'pets', detail: 'Stays in the sideboard', onClick: () => changeDeck(deck.id, (d) => withCompanion(d, null)) }]
        : companionNamed(entry.name)
          ? [{ label: 'Make it the companion', icon: 'pets', detail: companionNamed(entry.name)!.rule, onClick: () => changeDeck(deck.id, (d) => withCompanion(d, entry.name)) }]
          : []),
      { label: 'Move to main deck', icon: 'drive_file_move', onClick: () => toMain(entry) },
      { label: `Remove from ${sideName.toLowerCase()}`, icon: 'close', tone: 'danger', onClick: () => setRemovingSide(entry) },
    ]
  }
  /** One sideboard copy fewer; the last copy is asked about first, as in the main deck. */
  const sideFewer = (entry: DeckCardEntry) => {
    if (entry.quantity > 1) setSideboardQuantity(deck.id, entry.scryfallId, entry.quantity - 1)
    else setRemovingSide(entry)
  }
  const swap = async (outgoing: DeckCardEntry, incoming: DeckCardEntry) => {
    // Asked first when the card coming in breaks the deck's rules, as any add is.
    if (!await confirmAdd(deck, [incoming], (e) => ({ scryfallId: e.scryfallId, name: e.name, quantity: 1 }))) return
    const undo = recordUndo(() => swapConsidered(deck.id, outgoing.scryfallId, incoming.scryfallId))
    showUndo({ message: `Swapped in ${incoming.name} for ${outgoing.name}.`, undo })
  }
  const cutCount = deck.cards.filter((c) => c.replaceable).length

  /**
   * One copy more, in the main deck or the sideboard. Only the copy limit is checked (the card's
   * format and colours were when it went in); past it — a second copy in a singleton deck — the
   * user is asked first, and Cancel leaves the quantity as it was.
   */
  const oneMore = async (entry: DeckCardEntry, sideboard: boolean) => {
    const ok = await confirmAdd(deck, [entry], (e) => ({ scryfallId: e.scryfallId, name: e.name, quantity: 1, toSideboard: sideboard }), { copiesOnly: true })
    if (!ok) return
    if (sideboard) setSideboardQuantity(deck.id, entry.scryfallId, entry.quantity + 1)
    else setCardQuantity(deck.id, entry.scryfallId, entry.quantity + 1)
  }

  /** One copy fewer; the last copy is asked about first (a commander, with the commander's question). */
  const fewer = (entry: DeckCardEntry) => {
    if (entry.quantity > 1) setCardQuantity(deck.id, entry.scryfallId, entry.quantity - 1)
    else if (commanderIds.has(entry.scryfallId)) setRemovingCommander(entry)
    else setRemovingLast(entry)
  }

  /** A card from anywhere on the page into the deck, or onto its Considering list — said on the Undo bar. */
  const addToDeck = (card: ScryfallCard, considering = false) =>
    addCardTo(card, { kind: 'deck', id: deck.id, name: deck.name, quantity: 1, considering })
  // A Limited deck's search fills its pool: the main deck is built from there.
  const addFromSearch = (card: ScryfallCard) =>
    limited ? addCardTo(card, { kind: 'deck', id: deck.id, name: deck.name, gameMode: deck.gameMode, quantity: 1, considering: false, sideboard: true }) : addToDeck(card)

  /** Draft and sealed: the basic lands chosen, into the main deck — new copies, not ones from the Unsorted pile. */
  const addBasics = async (counts: Record<string, number>) => {
    setAddingBasics(false)
    const wanted = Object.entries(counts).filter(([, n]) => n > 0)
    let cards: ScryfallCard[]
    try {
      cards = await Promise.all(wanted.map(([c]) => getByExactName(BASIC_LAND_FOR[c])))
    } catch {
      setNotice("Couldn't reach Scryfall — try again when you're online.")
      return
    }
    const total = wanted.reduce((n, [, q]) => n + q, 0)
    const undo = recordUndo(() => cards.forEach((card, i) => addCardToDeck(deck.id, card, wanted[i][1], false)))
    showUndo({ message: doneMessage('add', `${total} basic ${total === 1 ? 'land' : 'lands'}`, deck.name), undo })
  }

  /** Draft and sealed, once it's over: every card in the deck and its pool copied into a binder. */
  const copyPoolTo = async (target: AddTarget) => {
    if (target.kind !== 'binder') return
    const rows = poolCopies(deck)
    const known = new Map(cardData ?? [])
    const unknown = rows.filter((r) => !known.has(r.scryfallId)).map((r) => r.scryfallId)
    if (unknown.length > 0) {
      try {
        for (const card of await getCardsByIds(unknown)) known.set(card.id, card)
      } catch {
        setNotice("Couldn't reach Scryfall — try again when you're online.")
        return
      }
    }
    const going = rows.flatMap((r) => {
      const card = known.get(r.scryfallId)
      return card ? [{ card, quantity: r.quantity, foilQuantity: 0 }] : []
    })
    const copies = going.reduce((n, g) => n + g.quantity, 0)
    const undo = recordUndo(() => importIntoCollection(target.id, going))
    showUndo({ message: doneMessage('copy', `${copies} ${copies === 1 ? 'card' : 'cards'}`, target.name), undo })
  }
  /** A card on Considering, into the deck after all. */
  const intoDeck = async (entry: DeckCardEntry) => {
    if (!await confirmAdd(deck, [entry], (e) => ({ scryfallId: e.scryfallId, name: e.name, quantity: 1 }))) return
    const undo = recordUndo(() => considerIntoDeck(deck.id, entry.scryfallId))
    showUndo({ message: doneMessage('add', entry.name, deck.name), undo })
  }
  const notConsidering = (entry: DeckCardEntry) => {
    const undo = recordUndo(() => stopConsidering(deck.id, entry.scryfallId))
    showUndo({ message: `Stopped considering ${entry.name}`, undo })
  }

  // One box finds the deck's cards and, under them, cards to add; list or grid beside it.
  const cardSearch = (
    <div className="deck-search">
      <SearchPill value={filter} onChange={setFilter} placeholder="Find or add a card" />
      <IconButton icon={view === 'list' ? 'grid_view' : 'view_list'} label={view === 'list' ? 'Show as a grid' : 'Show as a list'} onClick={switchView} />
    </div>
  )

  const filterChips = (counts.cut > 0 || counts.combo > 0 || cardFilter !== 'ALL') && (
    <div className="chips" style={{ marginTop: 10 }}>
      {CARD_FILTERS.map((f) => (
        <PillChip
          key={f} label={CARD_FILTER_LABELS[f]} selected={cardFilter === f} onClick={() => setCardFilter(f)}
          count={f === 'CUT' ? counts.cut : f === 'COMBO' ? counts.combo : undefined}
        />
      ))}
    </div>
  )

  const suggestCategories = () => {
    const { deck: next, filled } = withSuggestedCategories(deck, (name) => tagsOf(roleTags, name))
    if (filled === 0) { setNotice(tagging ? 'Still finding what the cards do — try again in a moment.' : 'No role tags to suggest from.'); return }
    const undo = recordUndo(() => changeDeck(deck.id, () => next))
    showUndo({ message: `Filled in categories for ${filled} ${filled === 1 ? 'card' : 'cards'}.`, undo })
  }
  const groupBy = deck.cards.length > 0 && (
    <div className="group-by">
      <span className="lbl">Group by</span>
      {DECK_GROUPINGS.map((g) => <PillChip key={g} label={DECK_GROUPING_LABELS[g]} selected={grouping === g} onClick={() => chooseGrouping(g)} />)}
      {grouping === 'CATEGORY' && deck.cards.some((c) => !c.categories?.length) && (
        <button type="button" className="link" onClick={suggestCategories}><Icon name="auto_awesome" aria-hidden /> Suggest categories</button>
      )}
    </div>
  )

  const searchNote = q && deck.cards.length > 0 && (
    <div className="dim search-note">
      {shownCount} {shownCount === 1 ? 'card' : 'cards'}
      {tagHits.length > 0 && ` · tag: ${tagHits.slice(0, 2).map(tagLabel).join(', ')}${tagHits.length > 2 ? '…' : ''}`}
      {tagging && ' · finding tags…'}
    </div>
  )

  const cardViews = (entries: DeckCardEntry[], commander?: boolean, sideboard?: boolean) => {
    const zoom = (entry: DeckCardEntry) => (sideboard ? setSideZoomId(entry.scryfallId) : setZoomId(entry.scryfallId))
    const more = (entry: DeckCardEntry) => (sideboard ? setSideSheet(entry) : setCardSheet(entry))
    return view === 'grid' ? (
      <div className="card-grid">
        {entries.map((entry) => (
          <DeckCardTile
            key={entry.scryfallId} entry={entry} combo={combo} commander={commander} lent={sideboard ? 0 : lentOutOf(entry)}
            onZoom={() => zoom(entry)} onMore={() => more(entry)}
          />
        ))}
      </div>
    ) : (
      <div className="list">
        {entries.map((entry) => (
          <DeckCardRow
            key={entry.scryfallId} entry={entry} combo={combo} commander={commander} lent={sideboard ? 0 : lentOutOf(entry)}
            onZoom={() => zoom(entry)} onMore={() => more(entry)}
            onIncrement={commander ? undefined : () => { void oneMore(entry, !!sideboard) }}
            onDecrement={commander ? undefined : () => (sideboard ? sideFewer(entry) : fewer(entry))}
          />
        ))}
      </div>
    )
  }

  const sideboardGroup = showSideboard && (sideShown.length > 0 || (!q && cardFilter === 'ALL')) && (
    <div className="sideboard-group">
      <div className="grp">
        {!hasSideboard(deck.gameMode) && companionEntry(deck) && side.length === 1 ? 'Companion' : sideName} ({sideboardCount(deck)})
        {hasSideboard(deck.gameMode) && sideLimit !== null && <span>up to {sideLimit}</span>}
      </div>
      {sideShown.length === 0
        ? (
          <div className="dim">
            {limited
              ? "No cards in the pool yet. Type a card's name above to add it, or scan the pool in."
              : "No sideboard cards yet. Open a card's ⋮ menu and choose Move to sideboard, or pick Sideboard when adding one."}
          </div>
        )
        : pool && cardData
          ? (
            // The pool by colour, with the pairs it supports best.
            <>
              <PoolPairsHint pool={side} cardsById={cardData} />
              {pool.map((g) => (
                <div key={g.key}>
                  <div className="grp">{g.label}<span>{g.count}</span></div>
                  {cardViews(g.cards, false, true)}
                </div>
              ))}
            </>
          )
          : cardViews(sideShown, false, true)}
    </div>
  )

  const cardList = (
    <>
      {groupBy}
      {filterChips}
      {searchNote}
      {deck.cards.length === 0 ? (
        <div className="empty-state"><Icon name="playing_cards" />No cards yet. Type a card's name above to add it.</div>
      ) : groups.length === 0 && shownCommanders.length === 0 ? (
        sideShown.length === 0 && <div className="empty-state">{noMatchMessage(filter.trim(), cardFilter)}</div>
      ) : (
        <div className={size === 'phone' || view === 'grid' ? '' : 'card-groups'}>
          {shownCommanders.length > 0 && (
            <div>
              <div className="grp">{shownCommanders.length > 1 ? 'Commanders' : 'Commander'}<span>{shownCommanders.length}</span></div>
              {cardViews(shownCommanders, true)}
            </div>
          )}
          {groups.map((g) => {
            const count = g.category && !q && cardFilter === 'ALL' ? catCounts[g.category] ?? g.count : g.count
            const status = g.target == null ? '' : count < g.target ? ' short' : count > g.target ? ' over' : ' ok'
            return (
              <div key={g.type}>
                {g.category ? (
                  <button type="button" className="grp grp-button" onClick={() => setCategoryOpen(g.category!)} aria-label={`${g.label}: target and name`}>
                    {g.label}<span className={`cat-target${status}`}>{g.target != null ? `${count}/${g.target}` : count}</span>
                  </button>
                ) : (
                  <div className="grp">{g.label}<span>{g.count}</span></div>
                )}
                {g.cards.length > 0 ? cardViews(g.cards) : <div className="dim">None yet — open a card's ⋮ and choose Categories.</div>}
              </div>
            )
          })}
        </div>
      )}
      {sideboardGroup}
      <AddToDeckSection cards={addable} onAdd={addFromSearch} onZoom={setZoomSuggestion} title={limited ? 'Add to the pool' : undefined} />
    </>
  )

  const consideringList = (
    <div style={{ marginTop: 12 }}>
      <div className="dim" style={{ marginBottom: 10 }}>
        Cards you think might work but haven't committed to. They don't count towards this deck's size, curve, price or legality — and a card here that you don't own shows up on your Wishlist.
      </div>
      {cutCount > 0 && considering.length > 0 && (
        <div className="dim" style={{ marginBottom: 10, color: 'var(--cut)' }}>
          {cutCount} cut {cutCount === 1 ? 'candidate' : 'candidates'} in the deck — Swap in trades one out for a card here.
        </div>
      )}
      {considering.length === 0 ? (
        <div className="empty-state">
          <Icon name="lightbulb" />
          Nothing here yet. Add cards from a card's page (Add to… → Considering), from the Suggestions tab, or move a card out of the deck from its ⋮ menu.
        </div>
      ) : (
        <div className="list">
          {considering.map((entry) => (
            <div key={entry.scryfallId} className="crow no-qty" style={{ gridTemplateColumns: '56px minmax(0, 1fr) auto auto auto' }}>
              <button type="button" className="thumb-wrap" onClick={() => setZoomId(entry.scryfallId)} aria-label={`Look at ${entry.name}`}>
                <ArtImage className="thumb" src={toArtCrop(entry.imageUrl)} seed={entry.name} />
              </button>
              <button type="button" className="cmain" style={{ textAlign: 'left' }} onClick={() => setZoomId(entry.scryfallId)}>
                <div className="cname">{entry.name}</div>
                <div className="cmeta">
                  {entry.typeLine && <span>{entry.typeLine}</span>}
                  {cardData?.get(entry.scryfallId)?.prices?.usd && <span>{money.format(Number(cardData.get(entry.scryfallId)!.prices!.usd))}</span>}
                </div>
              </button>
              <button
                type="button" className="btn gold sm"
                onClick={() => intoDeck(entry)}
              >
                {size === 'phone' ? 'Add' : 'Add to deck'}
              </button>
              <button
                type="button" className="btn line sm" disabled={deck.cards.length === 0}
                onClick={() => setSwapIn(entry)}
                style={{ color: deck.cards.length > 0 ? 'var(--cut)' : undefined }}
              >
                {size === 'phone' ? 'Swap' : 'Swap in'}
              </button>
              <IconButton
                icon="close" label={`Stop considering ${entry.name}`}
                onClick={() => notConsidering(entry)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )

  /** Suggestions, scrolled to "Upgrade with my cards" once it's drawn. */
  const openUpgrade = () => {
    let tries = 0
    const look = () => {
      const el = document.getElementById('deck-upgrade')
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      else if (tries++ < 20) setTimeout(look, 50)
    }
    setTimeout(look, 0)
  }
  /** A suggestion the user likes goes into Considering, not into the deck. */
  const consider = (card: ScryfallCard) => addToDeck(card, true)
  const owned = ownedOnly ? ownedKeys : null
  const suggestions = (
    <>
      <DeckUpgrade deck={deck} cardsById={cardData} onExpand={setZoomSuggestion} />
      <div style={{ marginTop: 16 }} />
      <ShareSwitch label="Only cards I own" detail="Suggestions and budget swaps you have in your binders" on={ownedOnly} onChange={setOwnedOnly} />
      <DeckSwaps deck={deck} cardsById={cardData} roleTags={roleTags} owned={owned} onExpand={setZoomSuggestion} onMarkCut={markCut} />
      <div className="p-h" style={{ marginTop: 18 }}><h3>EDHREC suggestions</h3></div>
      <DeckSuggestions deck={deck} owned={owned} onExpand={setZoomSuggestion} onConsider={consider} />
    </>
  )
  const details = <DeckDetails deck={deck} onDelete={() => setConfirmDelete(true)} />

  return (
    <>
      <TopBar
        title={deck.name}
        onBack={back}
        progress={progress}
        actions={
          <IconButton icon="more_horiz" label="Deck actions" variant={progress < 0.6 ? 'glass' : ''} onClick={() => setDeckSheet(true)} />
        }
      />

      <div className="hero" style={{ ['--p' as string]: progress }}>
        <ArtImage src={toArtCrop(deck.commander?.imageUrl)} seed={deck.name} colors={colors} />
        <div className="hero-fade" />
        <div className="hero-body rise" style={rise(0)}>
          <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6 }}>
            <div className="h-cmd">
              {colors.length > 0 && <ManaPips colors={colors} />}
              <span>{commanders.length > 0 ? commanders.map((c) => c.name).join(' & ') : GAME_MODE_LABELS[deck.gameMode as GameMode] ?? deck.gameMode}</span>
            </div>
            <h1 className="deckname">{deck.name}</h1>
            <div className="h-stats">
              <span><b>{totalCards}</b>cards</span>
              {usesCommander && commanders.length > 0 && <span>{GAME_MODE_LABELS[deck.gameMode as GameMode]}</span>}
              <span className="bchip">{deck.sample ? 'Sample' : DECK_OWNERSHIP_LABELS[deck.ownership]}</span>
              {/* Whether the deck is legal, and the main reason it isn't; tapping it opens every problem. */}
              {deck.cards.length > 0 && <LegalityPill report={legality} loading={cardData === undefined} onClick={() => setLegalityOpen(true)} />}
              {size === 'tablet' && figures && figures.value > 0 && <span><b>{money.format(figures.value, true)}</b>value</span>}
            </div>
          </div>
          {size === 'desktop' && (
            <div className="hero-figures">
              <div className="stat">
                <span className="lbl">Deck value</span>
                <span className="num">{figures ? <CountUp value={figures.value} format={(v) => money.format(v, true)} /> : '—'}</span>
              </div>
              <div className="stat">
                <span className="lbl">Avg. mana value</span>
                <span className="num">{figures ? <CountUp value={figures.avgMv} format={(v) => v.toFixed(2)} /> : '—'}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="content-scroll">
        {deck.sample && <SamplesBar style={{ marginTop: 10 }} />}
        {size === 'desktop' ? (
          <div className="deck-columns">
            <div style={{ minWidth: 0 }}>
              <div className="deck-toolbar" style={{ position: 'sticky', top: 64, zIndex: 15, background: 'var(--g0)', padding: '10px 0 8px' }}>
                <SegmentedTabs
                  labels={tabs} selected={tabs.indexOf(tab)} onSelect={(i) => setTabName(tabs[i])}
                  counts={{ [tabs.indexOf('Considering')]: considering.length }}
                />
                {tab === 'Cards' && cardSearch}
              </div>
              {tab === 'Cards' ? cardList : tab === 'Considering' ? consideringList : tab === 'Suggestions' ? suggestions : details}
            </div>
            <aside className="deck-aside">
              <div style={{ marginBottom: 12 }}><AboutPanel deck={deck} /></div>
              <div style={{ marginBottom: 12 }}><DeckValuePanel deckId={deck.id} /></div>
              <DeckStats deck={deck} cardsById={cardData} roleTags={roleTags} tagging={!!tagging} onTag={(label) => { setTabName('Cards'); setFilter(label) }} />
            </aside>
          </div>
        ) : (
          <>
            <div className={size === 'tablet' ? 'sticky-tabs deck-toolbar' : 'sticky-tabs'}>
              <SegmentedTabs
                labels={tabs} selected={tabs.indexOf(tab)} onSelect={(i) => setTabName(tabs[i])}
                counts={{ [tabs.indexOf('Considering')]: considering.length }}
              />
              {size === 'tablet' && tab === 'Cards' && cardSearch}
            </div>
            {tab === 'Cards' && (
              <>
                {size === 'phone' && <div style={{ marginTop: 12 }}>{cardSearch}</div>}
                {cardList}
              </>
            )}
            {tab === 'Considering' && consideringList}
            {tab === 'Stats' && (
              <div style={{ marginTop: 12 }}>
                <div style={{ marginBottom: 12 }}><AboutPanel deck={deck} /></div>
                <div style={{ marginBottom: 12 }}><DeckValuePanel deckId={deck.id} /></div>
                <DeckStats deck={deck} cardsById={cardData} roleTags={roleTags} tagging={!!tagging} onTag={(label) => { setTabName('Cards'); setFilter(label) }} />
              </div>
            )}
            {tab === 'Suggestions' && <div style={{ marginTop: 12 }}>{suggestions}</div>}
            {tab === 'Details' && details}
          </>
        )}
      </div>

      {cardSheet && (
        <ActionSheet
          title={cardSheet.name}
          subtitle={[cardSheet.typeLine, commanderIds.has(cardSheet.scryfallId) ? 'Commander' : `${cardSheet.quantity} in deck`].filter(Boolean).join(' · ')}
          imageUrl={cardSheet.imageUrl}
          actions={cardActions(cardSheet)}
          onClose={() => setCardSheet(null)}
        />
      )}

      {sideSheet && (
        <ActionSheet
          title={sideSheet.name}
          subtitle={[sideSheet.typeLine, `${sideSheet.quantity} in ${sideName.toLowerCase()}`].filter(Boolean).join(' · ')}
          imageUrl={sideSheet.imageUrl}
          actions={sideActions(sideSheet)}
          onClose={() => setSideSheet(null)}
        />
      )}

      {(proxiesLeft > 0 || (deck.ownership === 'PROXY' && swaps.length === 0)) && (
        <div className="panel rise" style={{ ...rise(1), marginBottom: 12 }}>
          <div className="p-h">
            <h3>Proxies</h3>
            <span className="p-sub">Left<b>{proxiesLeft}</b></span>
          </div>
          {proxiesLeft === 0 ? (
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span className="dim" style={{ flex: 1, minWidth: 180 }}>Every card in here is the real thing now.</span>
              <button type="button" className="btn gold sm" onClick={() => { setDeckOwnership(deck.id, 'PHYSICAL'); setNotice('Marked as a physical deck.') }}>
                Mark it Physical
              </button>
            </div>
          ) : swaps.length === 0 ? (
            <div className="dim">None of these are sitting spare in your binders yet — the Wishlist is where to note the ones to buy.</div>
          ) : (
            <>
              <div className="dim" style={{ marginBottom: 8 }}>
                You already own {swaps.length === 1 ? 'one of these' : `${swaps.length} of these`} for real. Swapping one in takes the copy out of your binder and stops counting it as a proxy.
              </div>
              <div className="list">
                {swaps.map((s) => (
                  <div key={s.entry.scryfallId} className="crow no-qty" style={{ gridTemplateColumns: '56px minmax(0, 1fr) auto' }}>
                    <div className="thumb-wrap">
                      <ArtImage className="thumb" src={toArtCrop(s.entry.imageUrl)} seed={s.entry.name} />
                    </div>
                    <div className="cmain">
                      <div className="cname">{s.entry.name}</div>
                      <div className="cmeta"><span>{s.spare} spare in your binders</span></div>
                    </div>
                    <button type="button" className="btn gold sm" onClick={() => { swapInProxy(deck.id, s.entry.scryfallId); setNotice(`Swapped in ${s.entry.name}.`) }}>
                      Swap in
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {proxiesLeft > 0 && elsewhere.length > 0 && (
            <>
              <div className="dim" style={{ margin: '12px 0 8px' }}>
                In your other decks. Nothing here moves on its own — taking one out leaves that deck a card short, so it's your call which deck gets it.
              </div>
              <div className="list">
                {elsewhere.map((h) => (
                  <div key={h.entry.scryfallId} className="crow no-qty" style={{ gridTemplateColumns: '56px minmax(0, 1fr)' }}>
                    <div className="thumb-wrap">
                      <ArtImage className="thumb" src={toArtCrop(h.entry.imageUrl)} seed={h.entry.name} />
                    </div>
                    <div className="cmain">
                      <div className="cname">{h.entry.name}</div>
                      <div className="cmeta">
                        <span>Real copy in{' '}
                          {h.decks.map((d, i) => (
                            <span key={d.deck.id}>
                              {i > 0 && ', '}
                              <button type="button" className="link" style={{ padding: 0, fontSize: 'inherit' }} onClick={() => navigate(`/decks/${d.deck.id}`)}>{d.deck.name}</button>
                              {d.copies > 1 && ` (${d.copies})`}
                            </span>
                          ))}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {binderFor && (() => {
        const owned = ownedCopies(deck, binderFor)
        const current = assignedCopies(deck, binderFor).filter((r) => binderNames.has(r.id))
        const one = owned === 1
        return (
          <BinderPickDialog
            title={current.length === 0 ? `Add ${binderFor.name} to a binder` : `Change ${binderFor.name}'s binder`}
            binders={sorting}
            note={`Its ${one ? 'copy stays' : `${owned} copies stay`} in this deck; the binder shows ${one ? 'it' : 'them'}, and it's where ${one ? "it goes when it's" : "they go when they're"} out.`}
            onNone={current.length === 0 ? undefined : () => { setCardBinder(binderFor, null); setBinderFor(null) }}
            onPick={(b) => { setCardBinder(binderFor, b.id); setNotice(`${binderFor.name} · Binder: ${b.name}`); setBinderFor(null) }}
            onDismiss={() => setBinderFor(null)}
          />
        )
      })()}
      {puttingAllInBinder && (
        <BinderPickDialog
          title="Put all cards in a binder"
          binders={sorting}
          note="Every real card here that isn't in a binder yet. They stay in the deck; the binder shows them. Proxies never go in a binder."
          onPick={(b) => {
            setPuttingAllInBinder(false)
            const valid = sortingBinderIds(collections)
            const [, n] = allIntoBinder(deck, b.id, valid)
            changeDeckBinders((d) => (d.id === deck.id ? allIntoBinder(d, b.id, valid)[0] : d))
            setNotice(n === 0 ? 'Every card is already in a binder' : `${n} ${n === 1 ? 'card' : 'cards'} put in ${b.name}`)
          }}
          onDismiss={() => setPuttingAllInBinder(false)}
        />
      )}

      {changingPrinting && (
        <PrintingPicker
          name={changingPrinting.name}
          currentId={changingPrinting.scryfallId}
          prompt="Pick the printing this card should be — its copies stay as they are."
          onPick={(card) => {
            changeDeckPrinting(deck.id, changingPrinting.scryfallId, card)
            setNotice(`${card.name} is now ${printingName(card)}.`)
            setChangingPrinting(null)
          }}
          onClose={() => setChangingPrinting(null)}
        />
      )}

      {notice && (
        <div className="notice" style={{ margin: '0 0 12px' }}>
          <Icon name="check_circle" style={{ color: 'var(--ok)', fontSize: 18, marginRight: 6 }} />{notice}
        </div>
      )}

      {deckSheet && (
        <ActionSheet
          title={deck.name}
          subtitle={`${totalCards} cards · ${DECK_OWNERSHIP_LABELS[deck.ownership]}`}
          imageUrl={deck.commander?.imageUrl ?? null}
          actions={([
            { label: 'Share with friends', section: 'Deck', icon: 'group', detail: 'View only — friends, pods or a link', onClick: () => setSharing(true) },
            ...(deck.cards.length > 0 && !limited
              ? [{ label: 'Upgrade with my cards', section: 'Play', icon: 'upgrade', detail: 'Swaps from cards you already own', onClick: () => { setTabName('Suggestions'); setDeckSheet(false); openUpgrade() } }]
              : []),
            { label: 'Playtest', section: 'Play', icon: 'playing_cards', detail: 'Mulligan, play or draw, then turns', onClick: () => setGoldfish(true) },
            { label: 'Compare with…', section: 'Play', icon: 'compare_arrows', detail: 'Another deck or a saved version', onClick: () => setComparePicking(true) },
            { label: 'History', section: 'Play', icon: 'history', detail: 'Every change to the list, and versions saved by name', onClick: () => navigate(`/decks/${deck.id}/history`) },
            // Building it from storage, and taking it apart again (collection/pullList.ts).
            ...(!holdsCards(deck)
              ? [{ label: 'Build this deck', section: 'Your cards', icon: 'inventory_2', detail: 'A pull list: its cards, location by location', onClick: () => navigate(`/decks/${deck.id}/pull`) }]
              : pullNeeds(deck).length > 0
                ? [{ label: 'Pull list', section: 'Your cards', icon: 'inventory_2', detail: 'Fetch the cards it still needs from storage', onClick: () => navigate(`/decks/${deck.id}/pull`) }]
                : []),
            ...(holdsCards(deck) && deck.cards.some((c) => c.quantity - proxyCopies(deck, c) > 0)
              ? [{ label: 'Take apart', section: 'Your cards', icon: 'move_down', detail: 'A list to put its cards back where they go', onClick: () => navigate(`/decks/${deck.id}/put-back`) }]
              : []),
            // Where its real copies are kept when they're out (collection/binderViews.ts): Physical and Proxy decks.
            ...(countsAsOwned(deck) && deck.cards.some((c) => ownedCopies(deck, c) > 0)
              ? [{ label: 'Put all cards in a binder…', section: 'Your cards', icon: 'collections', detail: 'Every card not in one yet — they stay in the deck', onClick: () => setPuttingAllInBinder(true) }]
              : []),
            { label: 'Print proxies…', section: 'Cards', icon: 'print', detail: 'Nine to a page at real size, to cut out', onClick: () => setPrintingProxies(true) },
            { label: 'Who has it?', section: 'Cards', icon: 'person_search', detail: "Friends who own the cards you're missing", onClick: () => setWhoHas(true) },
            { label: 'Make this a goal', section: 'Cards', icon: 'flag', detail: 'Foil every card, or own every card — with its progress', onClick: () => setMakingGoal(true) },
            ...(missing.length > 0
              ? [{
                  label: 'Buy missing cards', section: 'Cards',
                  icon: 'shopping_cart',
                  detail: `${missing.length} ${missing.length === 1 ? 'card' : 'cards'} at TCGplayer`,
                  onClick: () => {
                    const url = buyListUrl(missing.map((c) => ({ name: c.name, quantity: c.quantity })))
                    if (url) window.open(url, '_blank', 'noopener,noreferrer')
                    setDeckSheet(false)
                  },
                }, {
                  label: 'Add missing to Wishlist', section: 'Cards',
                  icon: 'star',
                  tone: 'gold' as const,
                  detail: `${missing.length} ${missing.length === 1 ? 'card' : 'cards'} you don't own`,
                  onClick: () => {
                    addToWishlist(missing.map((c) => ({
                      scryfallId: c.scryfallId, name: c.name, imageUrl: c.imageUrl, backImageUrl: c.backImageUrl, tags: c.tags, quantity: c.quantity,
                    })))
                    setDeckSheet(false)
                    setNotice(`Added ${missing.length} ${missing.length === 1 ? 'card' : 'cards'} to your Wishlist.`)
                  },
                }]
              : []),
            ...(limited
              ? [
                  { label: 'Add basic lands', section: 'Cards', icon: 'landscape', detail: '17 for 40 cards, by the colours you play', onClick: () => setAddingBasics(true) },
                  { label: 'Add pool to a binder', section: 'Your cards', icon: 'collections', detail: 'Every card here, deck and pool, copied into a binder', onClick: () => setPoolToBinder(true) },
                ]
              : []),
            { label: 'Import list', section: 'Cards', icon: 'upload_file', detail: 'Paste a decklist or choose a file', onClick: () => setImporting(true) },
            { label: 'Export list', section: 'Cards', icon: 'ios_share', detail: 'Simple, exact printing, Arena or MTGO', onClick: () => setShowExport(true) },
            { label: 'Deck details', section: 'Deck', icon: 'tune', detail: 'Format, ownership, commander, companion and tags', onClick: () => setTabName('Details') },
            { label: 'Move to folder…', section: 'Deck', icon: 'folder', detail: folderOf(deck) ? `In ${folderOf(deck)}` : 'File it on your decks list', onClick: () => setFiling(true) },
            isArchived(deck)
              ? { label: 'Back on the decks list', section: 'Deck', icon: 'unarchive', detail: 'Out of Archived, and offered in pickers again', onClick: () => { changeDeck(deck.id, (d) => withArchived(d, false)); setNotice('Back on your decks list.') } }
              : { label: 'Archive', section: 'Deck', icon: 'archive', detail: 'Kept, but hidden from the list and from pickers', onClick: () => { changeDeck(deck.id, (d) => withArchived(d, true)); setNotice('Archived. Find it under Archived on your decks list.') } },
            { label: 'Delete deck', section: 'Deck', icon: 'delete', tone: 'danger', detail: 'Asks first — it goes from your other devices too', onClick: () => setConfirmDelete(true) },
          ] satisfies SheetAction[]).sort((x, y) => DECK_MENU_GROUPS.indexOf(x.section ?? '') - DECK_MENU_GROUPS.indexOf(y.section ?? ''))}
          foldedSections={['Cards', 'Your cards']}
          onClose={() => setDeckSheet(false)}
        />
      )}

      {confirmDelete && (() => {
        // A deck that holds real cards: they can go back to their binders (or No binder) rather than out
        // of the collection with the deck. Proxies, and decks that hold no real cards, have nothing to keep.
        const real = heldCopies(deck)
        const remove = (keepCards: boolean) => { deleteDeck(deck.id, keepCards); navigate('/decks', { replace: true }) }
        return (
          <Dialog
            title="Delete deck?"
            onDismiss={() => setConfirmDelete(false)}
            actions={real > 0
              ? (
                <>
                  <button type="button" className="btn line" onClick={() => setConfirmDelete(false)}>Cancel</button>
                  <button type="button" className="btn danger" onClick={() => remove(false)}>Delete deck and cards</button>
                  <button type="button" className="btn gold" onClick={() => remove(true)}>Delete deck, keep cards</button>
                </>
              )
              : (
                <>
                  <button type="button" className="btn line" onClick={() => setConfirmDelete(false)}>Cancel</button>
                  <button type="button" className="btn danger" onClick={() => remove(false)}>Delete deck</button>
                </>
              )}
          >
            {real > 0 && (
              <p style={{ margin: '0 0 8px' }}>
                “{deck.name}” holds {real} of your cards. <b>Delete deck, keep cards</b> puts them back in the binders they're listed in, the rest in No binder; <b>Delete deck and cards</b> takes them out of your collection with the deck.
              </p>
            )}
            <p className="muted" style={{ margin: 0 }}>{real > 0 ? 'The deck' : `“${deck.name}”`} will be removed here and, if you're signed in, from your other devices too.</p>
          </Dialog>
        )
      })()}

      {removingCommander && (() => {
        const partner = deck.partnerCommander?.scryfallId === removingCommander.scryfallId
        return (
          <Dialog
            title={`Remove ${removingCommander.name}?`}
            onDismiss={() => setRemovingCommander(null)}
            actions={
              <>
                <button type="button" className="btn line" onClick={() => setRemovingCommander(null)}>Cancel</button>
                <button type="button" className="btn danger" onClick={() => { removeCardFromDeck(deck.id, removingCommander.scryfallId); setRemovingCommander(null) }}>Remove from deck</button>
              </>
            }
          >
            <p className="muted" style={{ margin: 0 }}>
              It's this deck's {partner ? 'partner commander' : 'commander'}, so the deck will be left without one. To keep the card but choose another commander, use “Remove as commander” instead.
            </p>
          </Dialog>
        )
      })()}

      {removingLast && (
        <Dialog
          title={`Remove ${removingLast.name}?`}
          onDismiss={() => setRemovingLast(null)}
          actions={
            <>
              <button type="button" className="btn line" onClick={() => setRemovingLast(null)}>Cancel</button>
              <button type="button" className="btn danger" onClick={() => { setCardQuantity(deck.id, removingLast.scryfallId, 0); setRemovingLast(null) }}>Remove</button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>That was the last copy in this deck. Removing it takes the card out of the deck.</p>
        </Dialog>
      )}

      {removingSide && (
        <Dialog
          title={`Remove from ${sideName.toLowerCase()}?`}
          onDismiss={() => setRemovingSide(null)}
          actions={
            <>
              <button type="button" className="btn line" onClick={() => setRemovingSide(null)}>Cancel</button>
              <button type="button" className="btn danger" onClick={() => { setSideboardQuantity(deck.id, removingSide.scryfallId, 0); setRemovingSide(null) }}>Remove from {sideName.toLowerCase()}</button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>
            Take {removingSide.name} ({removingSide.quantity} {removingSide.quantity === 1 ? 'copy' : 'copies'}) out of this deck's {sideName.toLowerCase()}?
          </p>
        </Dialog>
      )}

      {swapOut && (considering.length === 0 ? (
        <SwapPickerDialog
          title="Nothing to swap in yet"
          message="Add cards to this deck's Considering list first — from a card's page, the Suggestions tab, or budget swaps."
          options={[]} onPick={() => {}} onDismiss={() => setSwapOut(null)}
        />
      ) : (
        <SwapPickerDialog
          title={`Replace ${swapOut.name} with…`}
          message={`${swapOut.name} moves to Considering, so you can swap it back later.`}
          options={considering}
          onPick={(incoming) => { swap(swapOut, incoming); setSwapOut(null) }}
          onDismiss={() => setSwapOut(null)}
        />
      ))}
      {swapIn && (
        <SwapPickerDialog
          title={`Swap ${swapIn.name} in for…`}
          message="The card you pick moves to Considering. Cut candidates are listed first."
          options={deck.cards.filter((c) => !commanderIds.has(c.scryfallId))}
          onPick={(outgoing) => { swap(outgoing, swapIn); setSwapIn(null) }}
          onDismiss={() => setSwapIn(null)}
        />
      )}
      {comboWarningFor && (
        <ComboPieceWarningDialog
          name={comboWarningFor.name}
          combos={combosWithCard(deckCombos?.included ?? [], comboWarningFor.name)}
          onConfirm={() => { setReplaceable(deck.id, comboWarningFor.scryfallId, true); setComboWarningFor(null) }}
          onDismiss={() => setComboWarningFor(null)}
        />
      )}
      {importing && (
        <DeckImportDialog
          mode={deck.gameMode}
          onImport={async (allCards, toConsider, allBoard) => {
            // Asked first when cards break the deck's rules; "Add only allowed" leaves those out of the deck and sideboard.
            const lines = [...allCards.map((c) => ({ ...c, side: false })), ...allBoard.map((c) => ({ ...c, side: true }))]
            const ok = await confirmAdd(deck, lines, (l) => ({ scryfallId: l.card.id, name: l.card.name, quantity: l.quantity, card: l.card, toSideboard: l.side }))
            if (!ok) return null
            const cards = ok.filter((l) => !l.side)
            const board = ok.filter((l) => l.side)
            const undo = recordUndo(() => importIntoDeck(deck.id, cards, toConsider, board))
            const copies = cards.reduce((n, c) => n + c.quantity, 0)
            showUndo({ message: `Imported ${copies} ${copies === 1 ? 'card' : 'cards'} into ${deck.name}`, undo })
            return { cards, sideboard: board }
          }}
          onDismiss={() => setImporting(false)}
        />
      )}
      {addingBasics && (
        <BasicLandsDialog deck={deck} cardsById={cardData ?? new Map()} onAdd={(counts) => { void addBasics(counts) }} onDismiss={() => setAddingBasics(false)} />
      )}
      {poolToBinder && (
        <AddToSheet
          verb="copy"
          what={`${poolCopies(deck).reduce((n, c) => n + c.quantity, 0)} cards`}
          subtitle="The main deck and the pool"
          decks={false}
          create
          quantity={null}
          onPick={(target) => { void copyPoolTo(target) }}
          onClose={() => setPoolToBinder(false)}
        />
      )}
      {showExport && <ExportDeckDialog deck={deck} onDismiss={() => setShowExport(false)} />}
      {categoriesFor && <CardCategoriesDialog deck={deck} entry={categoriesFor} onClose={() => setCategoriesFor(null)} />}
      {categoryOpen && <CategoryDialog deck={deck} name={categoryOpen} onClose={() => setCategoryOpen(null)} />}
      {filing && <FolderDialog deck={deck} onClose={() => setFiling(false)} />}
      {sharing && <ShareDialog kind="deck" itemId={deck.id} name={deck.name} onClose={() => setSharing(false)} />}
      {whoHas && <WhoHasItSheet deck={deck} onClose={() => setWhoHas(false)} />}
      {makingGoal && <MakeDeckGoalDialog deck={deck} onClose={() => setMakingGoal(false)} />}
      {comparePicking && (
        <ComparePickerDialog
          deck={deck} decks={decks}
          onPick={(target) => { setComparePicking(false); setCompareWith(target) }}
          onDismiss={() => setComparePicking(false)}
        />
      )}
      {compareWith && <CompareScreen deck={deck} target={compareWith} onClose={() => setCompareWith(null)} />}
      {legalityOpen && legality && (
        <LegalityDialog
          report={legality}
          actions={legalityActions}
          // On a desktop-width window Stats is already beside the cards.
          onSeeStats={tabs.includes('Stats') ? () => { setLegalityOpen(false); setTabName('Stats') } : undefined}
          onClose={() => setLegalityOpen(false)}
        />
      )}
      {goldfish && <PlaytestDialog deck={deck} cardsById={cardData} onClose={() => setGoldfish(false)} />}
      {printingProxies && (
        <ProxyPrintDialog
          title={deck.name}
          initial={picksForDeck(deck, collections, decks)}
          markLabel={holdsCards(deck) ? undefined : `Mark as proxies in ${deck.name}`}
          onMark={(printed) => changeDeck(deck.id, (d) => markPrintedAsProxies(d, printed))}
          onClose={() => setPrintingProxies(false)}
        />
      )}

      {zoomSuggestion && (
        <CardZoomModal
          imageUrl={displayImageUrl(zoomSuggestion)}
          name={zoomSuggestion.name}
          typeLine={zoomSuggestion.type_line}
          priceUsd={zoomSuggestion.prices?.usd}
          priceUsdFoil={zoomSuggestion.prices?.usd_foil}
          scryfallId={zoomSuggestion.id}
          currentDeckId={deck.id}
          backImageUrl={backImageUrl(zoomSuggestion)}
          tags={cardTags(zoomSuggestion)}
          oracleText={displayOracleText(zoomSuggestion)}
          manaCost={displayManaCost(zoomSuggestion)}
          buyUrl={buyCardUrl(zoomSuggestion)}
          onSelectSimilar={setZoomSuggestion}
          similarActionLabel="Tap a card to read it"
          onClose={() => setZoomSuggestion(null)}
        >
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button" className="btn line block"
              onClick={() => { addToDeck(zoomSuggestion); setZoomSuggestion(null) }}
            >
              <Icon name="playing_cards" />Add to deck
            </button>
            <button
              type="button" className="btn gold block"
              onClick={() => { consider(zoomSuggestion); setZoomSuggestion(null) }}
            >
              <Icon name="add" />Consider it
            </button>
          </div>
        </CardZoomModal>
      )}

      {sideZoomEntry && (
        <CardZoomModal
          imageUrl={sideZoomEntry.imageUrl}
          name={sideZoomEntry.name}
          typeLine={sideZoomEntry.typeLine}
          buyUrl={buyCardUrl(cardData?.get(sideZoomEntry.scryfallId), sideZoomEntry.name)}
          priceUsd={cardData?.get(sideZoomEntry.scryfallId)?.prices?.usd}
          priceUsdFoil={cardData?.get(sideZoomEntry.scryfallId)?.prices?.usd_foil}
          oracleText={cardData?.get(sideZoomEntry.scryfallId)?.oracle_text}
          manaCost={cardData?.get(sideZoomEntry.scryfallId)?.mana_cost}
          scryfallId={sideZoomEntry.scryfallId}
          currentDeckId={deck.id}
          backImageUrl={sideZoomEntry.backImageUrl}
          tags={tagsOf(roleTags, sideZoomEntry.name).map(tagLabel)}
          userTags={userTagsOf(decks, collections, sideZoomEntry.scryfallId)}
          knownUserTags={knownTags}
          onUserTags={(next) => setCardTags(sideZoomEntry.scryfallId, next)}
          onTagClick={(label) => { setSideZoomId(null); setTabName('Cards'); setFilter(label) }}
          onClose={() => setSideZoomId(null)}
          {...zoomSteps(sideListed.length > 0 ? sideListed : side, sideZoomEntry, (card) => setSideZoomId(card.scryfallId))}
        >
          <div className="row-between panel" style={{ padding: '14px 16px' }}>
            <div>
              <div className="p-h" style={{ margin: 0 }}><h3>In the {sideName.toLowerCase()}</h3></div>
              <div className="dim">{limited ? 'Opened, not in the main deck' : `Beside the main deck, up to ${MAX_SIDEBOARD} cards`}</div>
            </div>
            <div className="stepper-big">
              <button type="button" onClick={() => setSideboardQuantity(deck.id, sideZoomEntry.scryfallId, Math.max(1, sideZoomEntry.quantity - 1))} aria-label="One fewer">−</button>
              <span className="qn">{sideZoomEntry.quantity}</span>
              <button type="button" onClick={() => { void oneMore(sideZoomEntry, true) }} aria-label="One more">+</button>
            </div>
          </div>
        </CardZoomModal>
      )}

      {zoomEntry && (
        <CardZoomModal
          imageUrl={zoomEntry.imageUrl}
          name={zoomEntry.name}
          typeLine={zoomEntry.typeLine}
          buyUrl={buyCardUrl(cardData?.get(zoomEntry.scryfallId), zoomEntry.name)}
          priceUsd={cardData?.get(zoomEntry.scryfallId)?.prices?.usd}
          priceUsdFoil={cardData?.get(zoomEntry.scryfallId)?.prices?.usd_foil}
          oracleText={cardData?.get(zoomEntry.scryfallId)?.oracle_text}
          manaCost={cardData?.get(zoomEntry.scryfallId)?.mana_cost}
          scryfallId={zoomEntry.scryfallId}
          currentDeckId={deck.id}
          backImageUrl={zoomEntry.backImageUrl}
          tags={tagsOf(roleTags, zoomEntry.name).map(tagLabel)}
          tagsLoading={!!tagging && !roleTags.has(zoomEntry.name.trim().toLowerCase())}
          userTags={userTagsOf(decks, collections, zoomEntry.scryfallId)}
          knownUserTags={knownTags}
          onUserTags={(next) => setCardTags(zoomEntry.scryfallId, next)}
          onTagClick={(label) => { setZoomId(null); setTabName('Cards'); setFilter(label) }}
          onSelectSimilar={(similar) => addToDeck(similar)}
          similarActionLabel="Tap a card to add it to this deck"
          onClose={() => setZoomId(null)}
          {...zoomSteps(zoomConsidered ? considering : listed, zoomEntry, (card) => setZoomId(card.scryfallId))}
        >
          {zoomConsidered && (
            <div className="row-between panel" style={{ padding: '14px 16px' }}>
              <div>
                <div className="p-h" style={{ margin: 0 }}><h3>Considering</h3></div>
                <div className="dim">Not in the deck yet.</div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button" className="btn line sm"
                  onClick={() => { notConsidering(zoomEntry); setZoomId(null) }}
                >
                  Not this one
                </button>
                <button
                  type="button" className="btn gold sm"
                  onClick={() => { intoDeck(zoomEntry); setZoomId(null) }}
                >
                  Add to deck
                </button>
              </div>
            </div>
          )}
          {!zoomConsidered && !commanderIds.has(zoomEntry.scryfallId) && (
            <div className="row-between panel" style={{ padding: '14px 16px' }}>
              <div>
                <div className="p-h" style={{ margin: 0 }}><h3>In this deck</h3></div>
                <div className="dim">{GAME_MODE_LABELS[deck.gameMode as GameMode] ?? deck.gameMode}</div>
              </div>
              <div className="stepper-big">
                <button type="button" onClick={() => fewer(zoomEntry)} aria-label="One fewer">−</button>
                <span className="qn">{zoomEntry.quantity}</span>
                <button type="button" onClick={() => { void oneMore(zoomEntry, false) }} aria-label="One more">+</button>
              </div>
            </div>
          )}
        </CardZoomModal>
      )}
    </>
  )
}

function DeckDetails({ deck, onDelete }: { deck: Deck; onDelete: () => void }) {
  const { setGameMode, setDeckOwnership, setDeckTags, setCommander, setPartnerCommander } = useSync()
  const [tagInput, setTagInput] = useState('')
  // A physical deck becoming one that holds no real cards: asked what happens to the cards it has.
  const [leaving, setLeaving] = useState<DeckOwnership | null>(null)
  const leavingCards = (o: DeckOwnership) => heldCopies(deck) - heldCopies({ ...deck, ownership: o })
  const realCards = leaving ? leavingCards(leaving) : 0
  const chooseOwnership = (o: DeckOwnership) => {
    if (o === deck.ownership) return
    if (leavingCards(o) > 0) setLeaving(o)
    else setDeckOwnership(deck.id, o)
  }
  const usesCommander = GAME_MODES_USING_COMMANDER.has(deck.gameMode as GameMode)
  const addTag = () => {
    const tag = tagInput.trim()
    if (tag && !deck.tags.includes(tag)) setDeckTags(deck.id, [...deck.tags, tag])
    setTagInput('')
  }

  return (
    <div className="detail-grid" style={{ marginTop: 12 }}>
      <div className="panel rise" style={rise(0)}>
        <div className="p-h"><h3>Format</h3></div>
        <div className="chips wrap">
          {GAME_MODES.map((m) => (
            <PillChip key={m} label={GAME_MODE_LABELS[m]} selected={deck.gameMode === m} onClick={() => setGameMode(deck.id, m)} className="on-g2" />
          ))}
        </div>
      </div>

      <div className="panel rise" style={rise(1)}>
        <div className="p-h"><h3>Ownership</h3></div>
        <div className="chips wrap">
          {DECK_OWNERSHIP_OPTIONS.map((o) => (
            <PillChip key={o} label={DECK_OWNERSHIP_LABELS[o]} selected={deck.ownership === o} onClick={() => chooseOwnership(o)} className="on-g2" />
          ))}
        </div>
        <div className="dim" style={{ marginTop: 10 }}>{DECK_OWNERSHIP_DESCRIPTIONS[deck.ownership]}</div>
        {leaving && (
          <Dialog
            title={`Make it ${DECK_OWNERSHIP_LABELS[leaving].toLowerCase()}?`}
            onDismiss={() => setLeaving(null)}
            actions={
              <>
                <button type="button" className="btn line" onClick={() => setLeaving(null)}>Cancel</button>
                <button type="button" className="btn danger" onClick={() => { setDeckOwnership(deck.id, leaving, false); setLeaving(null) }}>Remove the cards</button>
                <button type="button" className="btn gold" onClick={() => { setDeckOwnership(deck.id, leaving, true); setLeaving(null) }}>Keep cards</button>
              </>
            }
          >
            <p style={{ margin: 0 }}>
              “{deck.name}” holds {realCards} of your cards, and a {DECK_OWNERSHIP_LABELS[leaving].toLowerCase()} deck doesn't count its cards as yours. <b>Keep cards</b> puts them back in the binders they're listed in (the rest in No binder); <b>Remove the cards</b> takes them out of your collection.
            </p>
          </Dialog>
        )}
      </div>

      {usesCommander && (
        <div className="panel rise" style={rise(2)}>
          <div className="p-h"><h3>Commander</h3></div>
          {deck.commander ? (
            <div className="chips wrap">
              <PillChip label={deck.commander.name} icon="star" className="on-g2" onClick={() => setCommander(deck.id, null)} />
              {deck.partnerCommander && (
                <PillChip label={deck.partnerCommander.name} icon="star_half" className="on-g2" onClick={() => setPartnerCommander(deck.id, null)} />
              )}
            </div>
          ) : (
            <div className="dim">None yet. Open a card's ⋮ menu in the Cards tab and choose “Set as commander”.</div>
          )}
          {deck.commander && <div className="dim" style={{ marginTop: 10 }}>Tap a commander to unset it. It stays in the deck.</div>}
        </div>
      )}

      {!isLimited(deck.gameMode) && <CompanionPanel deck={deck} index={3} />}

      <div className="panel rise" style={rise(3)}>
        <div className="p-h"><h3>Tags</h3></div>
        {deck.tags.length > 0 && (
          <div className="chips wrap" style={{ marginBottom: 12 }}>
            {deck.tags.map((tag) => (
              <PillChip key={tag} label={tag} icon="close" className="on-g2" onClick={() => setDeckTags(deck.id, deck.tags.filter((t) => t !== tag))} />
            ))}
          </div>
        )}
        <div className="row">
          <input
            className="input"
            placeholder="Add a tag, e.g. Tokens"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addTag()}
          />
          <button type="button" className="btn" onClick={addTag} disabled={!tagInput.trim()}>Add</button>
        </div>
      </div>

      <div className="row rise" style={{ ...rise(4), marginTop: 4 }}>
        <button type="button" className="btn danger" style={{ flex: 1 }} onClick={onDelete}><Icon name="delete" />Delete deck</button>
      </div>
    </div>
  )
}
