import { useEffect, useMemo, useState } from 'react'
import { useProgressiveList } from '../components/useProgressiveList'
import { allUserTags, userTagsOf } from '../collection/userTags'
import { PrintingPicker } from '../components/PrintingPicker'
import { useNavigate, useParams } from 'react-router-dom'
import { entryChips, type LocationChip } from '../collection/collectionLayout'
import { LocationChips, PutAwayCard, type ChipActions } from '../collection/LocationChips'
import { lentByEntry, lentCopies, placesOf } from '../collection/storagePlaces'
import { EmptyState } from '../components/EmptyState'
import { SamplesBar } from '../onboarding/GetStarted'
import { useSync } from '../sync/SyncContext'
import { TopBar } from '../components/TopBar'
import { Icon } from '../components/Icon'
import { CardZoomModal, zoomSteps } from '../components/CardZoomModal'
import { ActionSheet } from '../components/ActionSheet'
import { AddToSheet, type AddTarget } from '../components/AddToSheet'
import { useAddCardTo } from '../components/useAddCardTo'
import { useAddCheck } from '../components/useAddCheck'
import { useUndoBar } from '../components/useUndoBar'
import { deckPlace, doneMessage, takeCopies } from '../collection/addTo'
import { getCardsByIds } from '../api/scryfall'
import type { ScryfallCard } from '../types/scryfall'
import { useLongPress } from '../components/useLongPress'
import { CardSearchResults } from '../components/CardSearchResults'
import { ShareDialog } from '../social/ShareDialog'
import { ExportCollectionDialog, ImportCardsDialog } from '../collection/CardListDialogs'
import { ArtImage, IconButton, PillChip, SearchPill, SectionHeader, StatFigure, rise, toArtCrop, useBack, useLayoutSize, useScrollProgress } from '../components/kit'
import { Dialog } from '../components/Dialog'
import { isUnsorted, type CollectionEntry } from '../types/models'
import { decksConsidering, isWishlist } from '../collection/wishlist'
import { preReleaseLabel } from '../collection/spoilers'
import { today } from '../collection/valueHistory'
import { buyCardUrl, buyListUrl } from '../api/buy'
import { askForNotifications, readGotIt, usePriceAlertHits, usePricePairs, writeGotIt } from '../collection/priceAlerts'
import { alertPrice, alertWatches, priceKey } from '../collection/priceAlertRules'
import { gotItKept, targetCount, targetsForAll, underYourPrice, wishlistTotal, withGotIt } from '../collection/wishlistTargets'
import { SetTargetsForAllDialog, TargetLineText, TargetSheet, UnderYourPriceBox } from '../collection/WishlistTargetsUi'
import { useMoney } from '../money/currency'
import { matchedTags, matchesNameOrTag, tagLabel, tagsOf, useRoleTags } from '../tags/roleTags'
import { useCardViewMode } from '../settings/settings'
import { biggerImageUrl } from '../types/scryfall'
import { CopyDetailsButton } from '../collection/CopyDetails'
import { CopyBadge } from '../components/CopyBadge'
import { conditionName, copyBadges, languageName } from '../collection/copyDetails'
import { copiesMoveInto } from '../collection/binderFlows'
import { deckTitle } from '../collection/upkeep'
import { assignedCopies, binderView, deckCopyRows, inDecksBadge, inDecksOf, movedRefs, shownName, sortingBinderIds, sortingBinders, withCardBinders, type DeckCopyRow } from '../collection/binderViews'
import { BinderPickDialog, DeckCopyCardRow } from '../collection/BinderViewsUi'

// The same order as localeCompare, one collator reused.
const byName = new Intl.Collator()

/**
 * A binder's page. [embeddedId]: shown as the Collection's Wishlist tab — no header of its own (the
 * Collection's is above) and searched by the Collection's search, [externalQuery].
 */
export function CollectionDetailPage({ embeddedId, externalQuery }: { embeddedId?: string; externalQuery?: string } = {}) {
  const params = useParams<{ id: string }>()
  const id = embeddedId ?? params.id
  const embedded = embeddedId !== undefined
  const navigate = useNavigate()
  const back = useBack('/collections?tab=binders')
  const {
    collections, decks, setEntryQuantities, setEntryPriceAlert, setEntryPriceAlerts, setEntryPriceAlertAbove, setEntryCopyDetails, removeEntryFromCollection, removeEntriesFromCollection, moveEntries,
    notInterested, wantAgain, changeEntryPrinting, setCardTags, sendFromBinder, addCardsToDeck, recordUndo, changeDeckBinders,
  } = useSync()
  const addCardTo = useAddCardTo()
  const confirmAdd = useAddCheck()
  const showUndo = useUndoBar()
  // Tags the user has written on their own copies, offered again on the next card.
  const knownTags = useMemo(() => allUserTags(decks, collections), [decks, collections])
  const collection = collections.find((c) => c.id === id)
  // A wishlist shows what each card costs now, and can watch for it to drop.
  const wishlist = collection?.type === 'WISHLIST'
  const pricePairs = usePricePairs(collection?.entries ?? [], wishlist)
  // The alerts as checked — a target any printing of which counts is checked against the cheapest.
  const alerts = usePriceAlertHits(collections)
  const prices = useMemo(() => {
    if (!pricePairs) return undefined
    const out = new Map([...pricePairs].map(([id, [plain]]) => [id, plain]))
    // A card with a target shows the price its target is checked against.
    if (wishlist && collection && alerts.prices) {
      for (const w of alertWatches([collection])) {
        const p = alerts.prices.get(priceKey(w))
        if (p) out.set(w.entry.scryfallId, alertPrice(w, p[0], p[1]))
      }
    }
    return out
  }, [pricePairs, alerts.prices, wishlist, collection])
  // "Got it" on the Under your price box, kept in this browser: card → its price then.
  const [gotIt, setGotIt] = useState<Record<string, number>>(readGotIt)
  const underHere = wishlist && alerts.allHits ? alerts.allHits.filter((h) => h.watch.collectionId === collection?.id) : undefined
  useEffect(() => {
    if (!underHere) return
    const kept = gotItKept(gotIt, underHere)
    if (kept !== gotIt) { setGotIt(kept); writeGotIt(kept) }
  }, [underHere, gotIt])
  const [settingAll, setSettingAll] = useState(false)
  // Prices show — and alerts are typed — in the chosen currency; they're kept in US dollars.
  const money = useMoney()
  const formatUsd = (v: number) => money.format(v)
  // What each card does: found by the search, shown in the zoom.
  const entryNames = useMemo(() => collection?.entries.map((e) => e.name) ?? [], [collection])
  const { tags: roleTags, loading: tagging } = useRoleTags(entryNames)
  const [alerting, setAlerting] = useState<CollectionEntry | null>(null)
  const [zoomId, setZoomId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<CollectionEntry | null>(null)
  const [ownFilter, setFilter] = useState('')
  const filter = externalQuery ?? ownFilter
  // List or grid: opens as Settings → Card Display says; the toggle changes that default.
  const [view, setView] = useCardViewMode('binder')
  const [sharing, setSharing] = useState(false)
  const [listDialog, setListDialog] = useState<'import' | 'export' | null>(null)
  // The cards whose "Move to…" or "Copy to…" sheet is open.
  const [moving, setMoving] = useState<{ cards: CollectionEntry[]; verb: 'move' | 'copy' } | null>(null)
  // A card whose printing is being changed: another art, another set.
  const [changing, setChanging] = useState<CollectionEntry | null>(null)
  // Cards picked by pressing and holding (scryfall ids), and whether their remove / export is open.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<'remove' | 'export' | null>(null)
  // One card's "Remove from binder", asked first like removing several.
  const [removing, setRemoving] = useState<CollectionEntry | null>(null)
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(new Set()) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])
  // The Wishlist: cards said no to, shown on request so they can be asked for again.
  const [showNotWanted, setShowNotWanted] = useState(false)
  // The big title scrolls away; the bar's title fades in to replace it.
  const titleProgress = useScrollProgress(90)
  const size = useLayoutSize()
  const q = filter.trim().toLowerCase()
  const shown = useMemo(
    () => (collection?.entries ?? [])
      .filter((e) => matchesNameOrTag(e.name, [...tagsOf(roleTags, e.name), ...(e.userTags ?? [])], q))
      .map((e) => ({ e, k: e.name }))
      .sort((a, b) => byName.compare(a.k, b.k))
      .map((x) => x.e),
    [collection, roleTags, q],
  )
  // A screenful at a time: the Unsorted pile of a big collection has thousands of cards.
  const list = useProgressiveList(shown.length, shown)
  // Where each row's copies are (collectionLayout.ts): its places, and copies with no place yet.
  const placeMap = useMemo(() => new Map(placesOf(collections).map((p) => [p.id, p])), [collections])
  const lentMap = useMemo(() => lentByEntry(lentCopies(collections, decks)), [collections, decks])
  const [puttingAway, setPuttingAway] = useState<CollectionEntry | null>(null)
  // The deck copies this binder shows (collection/binderViews.ts), one row a printing; a wishlist shows none.
  const binderShows = useMemo(() => (collection && collection.type !== 'WISHLIST' ? binderView(collection.id, collections, decks) : null), [collection, collections, decks])
  const allDeckRows = useMemo(() => deckCopyRows(binderShows?.deckCopies ?? []), [binderShows])
  const deckRows = useMemo(() => allDeckRows.filter((r) => matchesNameOrTag(r.name, tagsOf(roleTags, r.name), q)), [allDeckRows, roleTags, q])
  const [movingDeckRow, setMovingDeckRow] = useState<DeckCopyRow | null>(null)
  /**
   * [row]'s deck copies shown here moved into binder [to] — or, with [to] null, taken out of this binder
   * (they then show in No binder). Only where the copies show changes: they stay in their decks.
   */
  const moveDeckCopies = (row: DeckCopyRow, to: string | null) => {
    const valid = sortingBinderIds(collections)
    const from = collection && isUnsorted(collection) ? null : collection?.id ?? null
    changeDeckBinders((d) => row.copies.filter((c) => c.deckId === d.id).reduce((acc, c) => {
      const e = acc.cards.find((x) => x.scryfallId === c.entry.scryfallId)
      return e ? withCardBinders(acc, e.scryfallId, movedRefs(assignedCopies(acc, e), from, to, c.qty, valid)) : acc
    }, d))
  }

  if (!collection) {
    if (embedded) return <div className="dim">Your wishlist is loading…</div>
    return (
      <>
        <TopBar title="Binder" onBack={back} />
        <div className="content-scroll">
          <div className="empty-state"><Icon name="collections" />Binder not found. It may have been deleted.</div>
        </div>
      </>
    )
  }

  const zoomEntry = collection.entries.find((e) => e.scryfallId === zoomId) ?? null
  // The Wishlist: what it all costs, and the cards under their target — less any "Got it" said to.
  const total = wishlist && prices ? wishlistTotal(collection.entries, prices) : null
  const under = underHere ? underYourPrice(underHere, gotIt) : []
  const cards = collection.entries.reduce((s, e) => s + e.quantity, 0)
  const foils = collection.entries.reduce((s, e) => s + e.foilQuantity, 0)
  const tagHits = q ? [...new Set(shown.filter((e) => !e.name.toLowerCase().includes(q)).flatMap((e) => matchedTags(tagsOf(roleTags, e.name), q)))] : []
  const setQty = (e: CollectionEntry, quantity: number, foilQuantity: number) =>
    setEntryQuantities(collection.id, e.scryfallId, Math.max(0, quantity), Math.max(0, foilQuantity))
  /**
   * Takes cards off. On the Wishlist, ones the app added by itself mean "not interested": they stay
   * off while decks consider them, instead of coming straight back.
   */
  const takeOff = (cards: CollectionEntry[]) => {
    if (isWishlist(collection)) cards.filter((e) => e.auto).forEach((e) => notInterested(e.name))
    const rest = cards.filter((e) => !isWishlist(collection) || !e.auto).map((e) => e.scryfallId)
    if (rest.length > 0) removeEntriesFromCollection(collection.id, rest)
  }

  const inDecks = binderShows ? inDecksOf(binderShows) : 0
  const summary = (
    <div className="stats rise" style={{ ...rise(1), maxWidth: size === 'phone' ? undefined : 720 }}>
      <StatFigure value={cards} label="Cards" />
      {inDecks > 0 && <StatFigure value={inDecks} label="In decks" />}
      <StatFigure value={foils} label="Foils" />
      <StatFigure value={collection.entries.length} label="Unique" />
    </div>
  )

  const unsorted = isUnsorted(collection)
  // Cards removed or moved out drop from the pick.
  const picked = collection.entries.filter((e) => selected.has(e.scryfallId))
  const selecting = picked.length > 0
  const toggle = (e: CollectionEntry) => {
    const next = new Set(picked.map((p) => p.scryfallId))
    if (next.has(e.scryfallId)) next.delete(e.scryfallId)
    else next.add(e.scryfallId)
    setSelected(next)
  }
  const label = (cards: CollectionEntry[]) => (cards.length === 1 ? cards[0].name : `${cards.length} cards`)
  const copies = (cards: CollectionEntry[]) => cards.reduce((n, e) => n + e.quantity + e.foilQuantity, 0)
  /**
   * Moves or copies cards where the sheet said: into another binder, or into a deck (a move takes the
   * copies out of this binder; Considering never does — the card isn't in the deck yet). One card goes
   * as many copies as the stepper says; several go with all their copies.
   */
  const moveTo = async (cards: CollectionEntry[], verb: 'move' | 'copy', target: AddTarget) => {
    setSelected(new Set())
    const ids = cards.map((e) => e.scryfallId)
    const count = cards.length === 1 ? target.quantity : undefined
    if (target.kind === 'binder') {
      const undo = recordUndo(() => moveEntries(collection.id, ids, target.id, { copy: verb === 'copy', count }))
      showUndo({ message: doneMessage(verb, label(cards), target.name), undo })
      return
    }
    let full: ScryfallCard[]
    try {
      // A deck entry needs the full card (type, commander-ness…), which a binder entry doesn't keep.
      full = await getCardsByIds(ids, true)
    } catch (e) {
      showUndo({ message: e instanceof Error ? e.message : "Couldn't reach Scryfall — try again when you're online." })
      return
    }
    const takenOf = (entry: CollectionEntry) => (count === undefined ? entry : { ...entry, ...takeCopies(entry, count) })
    if (!target.considering) {
      // Asked first when a card breaks the deck's rules: all of them, only the allowed ones, or none.
      const ok = await confirmAdd(target, full, (card) => {
        const entry = cards.find((e) => e.scryfallId === card.id)
        const taken = entry ? takenOf(entry) : null
        return { scryfallId: card.id, name: card.name, quantity: taken ? taken.quantity + taken.foilQuantity : 1, card }
      })
      if (!ok || ok.length === 0) return
      full = ok
    }
    const going = cards.filter((e) => full.some((c) => c.id === e.scryfallId))
    // Into a deck that holds its cards, the copies always move — copied or not, a copy can't be in two
    // places — and the deck's card is sorted into this binder, so it's still listed here; any other
    // deck (Virtual, Prototype) only lists the card (collection/binderFlows.ts).
    const deck = decks.find((d) => d.id === target.id)
    const moves = !target.considering && copiesMoveInto(deck)
    const undo = recordUndo(() => {
      if (target.considering) {
        addCardsToDeck(target.id, full, true)
        return
      }
      sendFromBinder(target.id, collection.id, full.flatMap((card) => {
        const entry = cards.find((e) => e.scryfallId === card.id)
        if (!entry) return []
        const taken = takenOf(entry)
        return [{ card, quantity: taken.quantity + taken.foilQuantity }]
      }))
    })
    const said = target.considering || (verb === 'move' && moves) ? verb : 'add'
    const note = target.considering ? undefined
      : !moves ? `A ${(deck?.ownership ?? 'virtual').toLowerCase()} deck: your copies stay in ${shownName(collection)}`
      : unsorted ? undefined
      : `Still listed in ${shownName(collection)}: In ${deckTitle(deck?.name ?? target.name)}`
    showUndo(undo
      ? { message: doneMessage(said, label(going.length > 0 ? going : cards), deckPlace(target.name, target.considering)) + (note ? ` · ${note}` : ''), undo }
      : { message: `${target.name} already has ${cards.length === 1 ? 'it' : 'them'}` })
  }
  const entryList = collection.entries.length === 0 && allDeckRows.length === 0 ? (
    unsorted
      ? <EmptyState icon="inbox" art="sorted" text="All sorted — every card is in a binder." />
      : wishlist
        ? <EmptyState icon="star" art="wishlist" text="Your wishlist is empty. Add cards you want from any card’s page; cards your decks are considering show up here too." actions={[{ label: 'Search cards', icon: 'search', to: '/search' }]} />
        : <EmptyState icon="playing_cards" art="binder" text={`No cards yet. Search ${size === 'desktop' ? 'on the right' : 'below'} to add some.`} actions={[{ label: 'Scan cards', icon: 'photo_camera', to: '/scan' }]} />
  ) : (
    <>
      {unsorted && (
        <p className="muted rise" style={{ ...rise(2), margin: '14px 0 0' }}>
          Cards you own that aren't in a binder yet, loose or in your decks. Use <Icon name="more_vert" style={{ fontSize: 16, verticalAlign: -3 }} /> → <b>Move to…</b> on a loose card to sort it — into a binder or deck you have, or a new one; a deck's card goes in a binder from its <Icon name="more_vert" style={{ fontSize: 16, verticalAlign: -3 }} />.
        </p>
      )}
      <div className="rise" style={{ ...rise(2), marginTop: 14, maxWidth: size === 'phone' ? undefined : 480 }}>
        <div className="row" style={{ gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {!embedded && (collection.entries.length > 8 || filter) && <SearchPill value={filter} onChange={setFilter} placeholder="Name or tag, e.g. ramp" />}
          </div>
          <IconButton icon={view === 'list' ? 'grid_view' : 'view_list'} label={view === 'list' ? 'Show as a grid' : 'Show as a list'} onClick={() => setView(view === 'list' ? 'grid' : 'list')} />
        </div>
        {q && (
            <div className="dim search-note">
              {shown.length} {shown.length === 1 ? 'card' : 'cards'}
              {tagHits.length > 0 && ` · tag: ${tagHits.slice(0, 2).map(tagLabel).join(', ')}${tagHits.length > 2 ? '…' : ''}`}
              {tagging && ' · finding tags…'}
            </div>
        )}
      </div>
      {wishlist && <div className="eyebrow target-count">{targetCount(collection.entries).toUpperCase()}</div>}
      {view === 'grid' ? (
        <div className="card-grid" style={{ marginTop: 14 }}>
          {shown.slice(0, list.count).map((entry) => (
            <EntryTile
              key={entry.scryfallId}
              entry={entry}
              selecting={selecting}
              selected={selected.has(entry.scryfallId)}
              onToggle={() => toggle(entry)}
              onZoom={() => setZoomId(entry.scryfallId)}
              onMore={() => setSheet(entry)}
            />
          ))}
          {shown.length === 0 && deckRows.length === 0 && <div className="empty-state">Nothing in this binder matches “{filter}”.</div>}
        </div>
      ) : (
      <div className="list wide-list" style={{ marginTop: 14 }}>
        {shown.slice(0, list.count).map((entry) => (
          <EntryRow
            key={entry.scryfallId}
            entry={entry}
            selecting={selecting}
            selected={selected.has(entry.scryfallId)}
            onToggle={() => toggle(entry)}
            onZoom={() => setZoomId(entry.scryfallId)}
            onMore={() => setSheet(entry)}
            price={wishlist ? prices?.get(entry.scryfallId) : undefined}
            onTarget={wishlist ? () => setAlerting(entry) : undefined}
            considering={entry.auto ? decksConsidering(decks, entry.name).join(', ') || undefined : undefined}
            onIncrement={() => setQty(entry, entry.quantity + 1, entry.foilQuantity)}
            onDecrement={() => setQty(entry, entry.quantity - 1, entry.foilQuantity)}
            chips={wishlist ? [] : entryChips(collection.id, entry, placeMap, lentMap)}
            chipActions={{
              onPlace: (placeId, section, page) => {
                const qs = new URLSearchParams()
                if (section) qs.set('section', section)
                if (page) qs.set('page', String(page))
                navigate(`/collections/place/${placeId}${qs.toString() ? `?${qs}` : ''}`)
              },
              onLent: () => navigate('/loans'),
              onPutAway: () => setPuttingAway(entry),
              onMore: () => navigate(`/card/${encodeURIComponent(entry.name)}?id=${entry.scryfallId}`),
            }}
          />
        ))}
        {shown.length === 0 && deckRows.length === 0 && <div className="empty-state">Nothing in this binder matches “{filter}”.</div>}
      </div>
      )}
      {list.more && <div ref={list.ref} className="list-more dim">Showing {list.count} of {shown.length}…</div>}
      {/* The deck copies shown here: in their decks, sorted into this binder. */}
      {deckRows.length > 0 && (
        <>
          <div className="eyebrow" style={{ marginTop: 18 }}>IN DECKS · {deckRows.reduce((n, r) => n + r.qty, 0)}</div>
          <p className="dim" style={{ margin: '4px 0 0' }}>
            {selecting ? "Cards in decks aren't picked — change them from their row's menu."
              : unsorted ? 'In your decks and in no binder. Each stays in its deck; put it in a binder to see it there.'
              : "In your decks, and kept in this binder when they're out. Counts, selling and lending here are for the loose cards."}
          </p>
          <div className="list wide-list" style={{ marginTop: 10 }}>
            {deckRows.map((row) => (
              <DeckCopyCardRow
                key={row.scryfallId}
                row={row}
                inNoBinder={unsorted}
                onOpenDeck={(deckId) => navigate(`/decks/${deckId}`)}
                onMove={() => setMovingDeckRow(row)}
                onTakeOut={() => moveDeckCopies(row, null)}
              />
            ))}
          </div>
        </>
      )}
      {wishlist && (
        <div className="wishlist-foot">
          <button type="button" className="btn line" onClick={() => setSettingAll(true)}>Set targets for all…</button>
          <button
            type="button"
            className="btn gold"
            onClick={() => {
              const url = buyListUrl(collection.entries.map((e) => ({ name: e.name, quantity: e.quantity })))
              if (url) window.open(url, '_blank', 'noopener,noreferrer')
            }}
          >
            Buy these cards
          </button>
        </div>
      )}
    </>
  )

  const addHere = (card: ScryfallCard) => addCardTo(card, { kind: 'binder', id: collection.id, name: collection.name, quantity: 1, foil: false })
  const addCards = <CardSearchResults onAdd={addHere} placeholder="Search Scryfall to add cards" />

  const headerActions = (
    <>
      <IconButton icon="playlist_add" label="Import list" variant={embedded || titleProgress >= 0.6 ? '' : 'glass'} onClick={() => setListDialog('import')} />
      <IconButton icon="ios_share" label="Export list" variant={embedded || titleProgress >= 0.6 ? '' : 'glass'} onClick={() => setListDialog('export')} />
      {isWishlist(collection) && collection.entries.length > 0 && (
        <IconButton
          icon="shopping_cart"
          label="Buy these cards at TCGplayer"
          variant={embedded || titleProgress >= 0.6 ? '' : 'glass'}
          onClick={() => {
            const url = buyListUrl(collection.entries.map((e) => ({ name: e.name, quantity: e.quantity })))
            if (url) window.open(url, '_blank', 'noopener,noreferrer')
          }}
        />
      )}
      <IconButton icon="group_add" label="Share with friends" variant={embedded || titleProgress >= 0.6 ? '' : 'glass'} onClick={() => setSharing(true)} />
    </>
  )
  return (
    <>
      {!embedded && <TopBar title={shownName(collection)} onBack={back} progress={titleProgress} actions={headerActions} />}
      <div className={embedded ? undefined : 'content-scroll'}>
        {embedded ? (
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              {/* What the Wishlist would cost today. */}
              {wishlist && total != null && <span className="wishlist-total" aria-label={`All of it: ${formatUsd(total)}`}>{money.format(total, true)} <span className="dim">to buy it all</span></span>}
            </div>
            {headerActions}
          </div>
        ) : (
          <div className="binder-head rise" style={rise(0)}>
            <div className="eyebrow">{unsorted ? 'Not in a binder yet' : collection.type === 'WISHLIST' ? 'Wishlist' : 'Binder'}</div>
            <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
              <h1 style={{ flex: 1, minWidth: 0 }}>{shownName(collection)}</h1>
              {/* What the Wishlist would cost today. */}
              {wishlist && total != null && <span className="wishlist-total" aria-label={`All of it: ${formatUsd(total)}`}>{money.format(total, true)}</span>}
            </div>
          </div>
        )}
        {collection.sample && <SamplesBar style={{ marginTop: 10 }} />}
        {isWishlist(collection) && (collection.notWanted ?? []).length > 0 && (
          <div className="rise" style={{ ...rise(1), margin: '10px 0 0', maxWidth: 720 }}>
            <button type="button" className="btn line sm" onClick={() => setShowNotWanted((v) => !v)}>
              <Icon name={showNotWanted ? 'expand_less' : 'expand_more'} aria-hidden />
              {(collection.notWanted ?? []).length} {(collection.notWanted ?? []).length === 1 ? 'card' : 'cards'} you said no to
            </button>
            {showNotWanted && (
              <div className="chips wrap" style={{ marginTop: 8 }}>
                {(collection.notWanted ?? []).map((cardName) => (
                  <PillChip
                    key={cardName}
                    label={`${cardName} · want it`}
                    icon="undo"
                    onClick={() => wantAgain(cardName)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        {wishlist && under.length > 0 && (
          <div style={{ marginTop: 12, maxWidth: 720 }}>
            <UnderYourPriceBox hits={under} onGotIt={() => { const next = withGotIt(gotIt, under); setGotIt(next); writeGotIt(next) }} />
          </div>
        )}
        {isWishlist(collection) && (
          <p className="muted rise" style={{ ...rise(1), margin: '6px 0 0', maxWidth: 720 }}>
            Cards you want. They don't count as owned. Cards your decks are considering that you don't own are added here by themselves, until you own them — take one off and it stays off.
          </p>
        )}
        {size === 'desktop' ? (
          <div className="binder-columns" style={{ marginTop: 12 }}>
            <div style={{ minWidth: 0 }}>{summary}{entryList}</div>
            <aside className="deck-aside">
              <div className="panel">
                <div className="p-h"><h3>Add cards</h3></div>
                {addCards}
              </div>
            </aside>
          </div>
        ) : (
          <>
            <div style={{ marginTop: 12 }}>{summary}</div>
            {entryList}
            <SectionHeader title="Add cards" />
            {addCards}
          </>
        )}
      </div>

      {sheet && (
        <ActionSheet
          title={sheet.name}
          subtitle={`${sheet.quantity} regular · ${sheet.foilQuantity} foil`}
          imageUrl={sheet.imageUrl}
          actions={[
            { label: 'View card', icon: 'visibility', onClick: () => setZoomId(sheet.scryfallId) },
            ...(wishlist
              ? [{
                  label: 'Price target',
                  icon: sheet.priceAlert ? 'notifications_active' : 'notifications',
                  detail: sheet.priceAlert ? `Alert me under ${formatUsd(sheet.priceAlert)}` : "Tell me when it's cheaper",
                  onClick: () => setAlerting(sheet),
                }]
              : []),
            { label: 'Add a foil copy', icon: 'auto_awesome', tone: 'gold', onClick: () => setQty(sheet, sheet.quantity, sheet.foilQuantity + 1) },
            ...(sheet.foilQuantity > 0
              ? [{ label: 'Remove a foil copy', icon: 'remove_circle_outline', onClick: () => setQty(sheet, sheet.quantity, sheet.foilQuantity - 1) }]
              : []),
            { label: 'Move to…', icon: 'drive_file_move', detail: 'Out of this binder, into another or a deck', onClick: () => setMoving({ cards: [sheet], verb: 'move' }) },
            { label: 'Copy to…', icon: 'content_copy', detail: 'Stays here, and goes there too', onClick: () => setMoving({ cards: [sheet], verb: 'copy' }) },
            { label: 'Change printing', icon: 'swap_horiz', detail: 'Another art or set — the copies stay', onClick: () => setChanging(sheet) },
            { label: 'Select', icon: 'check_circle', detail: 'Pick several cards to move, copy, export or remove', onClick: () => toggle(sheet) },
            sheet.auto && isWishlist(collection)
              ? { label: 'Not interested', icon: 'delete', tone: 'danger' as const, detail: "It won't come back while a deck considers it", onClick: () => takeOff([sheet]) }
              : { label: 'Remove from binder', icon: 'delete', tone: 'danger' as const, onClick: () => setRemoving(sheet) },
          ]}
          onClose={() => setSheet(null)}
        />
      )}

      {movingDeckRow && (
        <BinderPickDialog
          title={unsorted ? `Put ${movingDeckRow.name} in a binder` : `Move ${movingDeckRow.name} to another binder`}
          binders={sortingBinders(collections).filter((b) => b.id !== collection.id)}
          note={`It stays in ${inDecksBadge(movingDeckRow.decks.map((d) => d[1])).replace(/^In /, '')}; the binder shows it.`}
          onPick={(b) => { const row = movingDeckRow; setMovingDeckRow(null); moveDeckCopies(row, b.id) }}
          onDismiss={() => setMovingDeckRow(null)}
        />
      )}

      {changing && (
        <PrintingPicker
          name={changing.name}
          currentId={changing.scryfallId}
          prompt="Pick the printing this card should be — its copies stay as they are."
          onPick={(card) => { changeEntryPrinting(collection.id, changing.scryfallId, card); setChanging(null) }}
          onClose={() => setChanging(null)}
        />
      )}

      {selecting && (
        <div className="select-bar" role="toolbar" aria-label="Selected cards">
          <button type="button" className="icon-btn" aria-label="Stop selecting" onClick={() => setSelected(new Set())}><Icon name="close" /></button>
          <span className="select-count"><b>{picked.length}</b> selected</span>
          {picked.length < collection.entries.length && (
            <button type="button" className="btn line sm" onClick={() => setSelected(new Set(shown.map((e) => e.scryfallId).concat(picked.map((e) => e.scryfallId))))}>
              <Icon name="select_all" aria-hidden />All
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn line sm" onClick={() => setMoving({ cards: picked, verb: 'move' })}><Icon name="drive_file_move" aria-hidden />Move to…</button>
          <button type="button" className="btn line sm" onClick={() => setMoving({ cards: picked, verb: 'copy' })}><Icon name="content_copy" aria-hidden />Copy to…</button>
          <button type="button" className="btn line sm" onClick={() => setBulk('export')}><Icon name="ios_share" aria-hidden />Export</button>
          <button type="button" className="btn line sm danger-text" onClick={() => setBulk('remove')}><Icon name="delete" aria-hidden />Remove</button>
        </div>
      )}

      {bulk === 'remove' && selecting && (
        <Dialog
          title={picked.length === 1 ? 'Remove card?' : `Remove ${picked.length} cards?`}
          onDismiss={() => setBulk(null)}
          actions={
            <>
              <button type="button" className="btn line" onClick={() => setBulk(null)}>Cancel</button>
              <button
                type="button"
                className="btn danger"
                onClick={() => { takeOff(picked); setSelected(new Set()); setBulk(null) }}
              >
                Remove
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>
            Remove {label(picked)} ({copies(picked)} {copies(picked) === 1 ? 'copy' : 'copies'}) from this binder?
            {isWishlist(collection) && picked.some((e) => e.auto) && " Ones your decks are considering won't come back."}
          </p>
        </Dialog>
      )}
      {removing && (
        <Dialog
          title="Remove card?"
          onDismiss={() => setRemoving(null)}
          actions={
            <>
              <button type="button" className="btn line" onClick={() => setRemoving(null)}>Cancel</button>
              <button type="button" className="btn danger" onClick={() => { removeEntryFromCollection(collection.id, removing.scryfallId); setRemoving(null) }}>
                Remove
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>
            Remove {removing.name} ({copies([removing])} {copies([removing]) === 1 ? 'copy' : 'copies'}) from this binder?
          </p>
        </Dialog>
      )}
      {bulk === 'export' && selecting && (
        <ExportCollectionDialog collection={{ ...collection, entries: picked }} title={`Export ${label(picked)}`} onDismiss={() => setBulk(null)} />
      )}

      {moving && (
        <AddToSheet
          verb={moving.verb}
          what={label(moving.cards)}
          subtitle={`${copies(moving.cards)} ${copies(moving.cards) === 1 ? 'copy' : 'copies'} in ${collection.name}`}
          imageUrl={moving.cards[0]?.imageUrl}
          binders={(c) => c.id !== collection.id}
          create
          // One card: as many of its copies as wanted. Several: all of each.
          quantity={moving.cards.length === 1 ? { initial: copies(moving.cards), max: copies(moving.cards) } : null}
          onPick={(target) => { void moveTo(moving.cards, moving.verb, target) }}
          onClose={() => setMoving(null)}
        />
      )}

      {alerting && (
        <TargetSheet
          entry={alerting}
          now={pricePairs?.get(alerting.scryfallId)}
          onSave={(usd, options) => {
            setEntryPriceAlert(collection.id, alerting.scryfallId, usd, options)
            if (usd != null) askForNotifications()
            setAlerting(null)
          }}
          onClose={() => setAlerting(null)}
        />
      )}
      {settingAll && (
        <SetTargetsForAllDialog
          count={(percent) => targetsForAll(collection.entries, prices ?? new Map(), percent).size}
          onSet={(percent) => {
            setEntryPriceAlerts(collection.id, targetsForAll(collection.entries, prices ?? new Map(), percent), { anyPrinting: true, foilOnly: false })
            askForNotifications()
            setSettingAll(false)
          }}
          onClose={() => setSettingAll(false)}
        />
      )}

      {puttingAway && (
        <PutAwayCard
          name={puttingAway.name}
          scryfallId={puttingAway.scryfallId}
          count={entryChips(collection.id, puttingAway, placeMap, lentMap).find((c) => c.kind === 'none')?.qty ?? 1}
          onClose={() => setPuttingAway(null)}
        />
      )}
      {listDialog === 'import' && <ImportCardsDialog collection={collection} onDismiss={() => setListDialog(null)} />}
      {listDialog === 'export' && <ExportCollectionDialog collection={collection} onDismiss={() => setListDialog(null)} />}
      {sharing && <ShareDialog kind="collection" itemId={collection.id} name={collection.name} onClose={() => setSharing(false)} />}

      {zoomEntry && (
        <CardZoomModal
          imageUrl={zoomEntry.imageUrl}
          name={zoomEntry.name}
          scryfallId={zoomEntry.scryfallId}
          currentCollectionId={collection.id}
          backImageUrl={zoomEntry.backImageUrl}
          tags={tagsOf(roleTags, zoomEntry.name).map(tagLabel)}
          tagsLoading={!!tagging && !roleTags.has(zoomEntry.name.trim().toLowerCase())}
          userTags={userTagsOf(decks, collections, zoomEntry.scryfallId)}
          knownUserTags={knownTags}
          onUserTags={(next) => setCardTags(zoomEntry.scryfallId, next)}
          buyUrl={buyCardUrl(null, zoomEntry.name)}
          onTagClick={(label) => { setZoomId(null); if (!embedded) setFilter(label) }}
          onSelectSimilar={addHere}
          similarActionLabel="Tap a card to add it to this binder"
          onClose={() => setZoomId(null)}
          {...zoomSteps(shown, zoomEntry, (card) => setZoomId(card.scryfallId))}
        >
          <div className="panel detail-grid">
            <div className="row-between">
              <div><div className="p-h" style={{ margin: 0 }}><h3>Regular</h3></div><div className="dim">In this binder</div></div>
              <div className="stepper-big">
                <button type="button" onClick={() => setQty(zoomEntry, zoomEntry.quantity - 1, zoomEntry.foilQuantity)} aria-label="One fewer">−</button>
                <span className="qn">{zoomEntry.quantity}</span>
                <button type="button" onClick={() => setQty(zoomEntry, zoomEntry.quantity + 1, zoomEntry.foilQuantity)} aria-label="One more">+</button>
              </div>
            </div>
            <div className="row-between">
              <div><div className="p-h" style={{ margin: 0 }}><h3>Foil</h3></div><div className="dim">In this binder</div></div>
              <div className="stepper-big">
                <button type="button" onClick={() => setQty(zoomEntry, zoomEntry.quantity, zoomEntry.foilQuantity - 1)} aria-label="One fewer foil">−</button>
                <span className="qn">{zoomEntry.foilQuantity}</span>
                <button type="button" onClick={() => setQty(zoomEntry, zoomEntry.quantity, zoomEntry.foilQuantity + 1)} aria-label="One more foil">+</button>
              </div>
            </div>
          </div>
          {/* Condition, language and a "rises to" alert belong to owned copies; a wishlist card still has its price history. */}
          <CopyDetailsButton
            entry={zoomEntry}
            onCopyDetails={wishlist ? null : (condition, language) => setEntryCopyDetails(collection.id, zoomEntry.scryfallId, condition, language)}
            onAlertAbove={wishlist ? null : (usd) => setEntryPriceAlertAbove(collection.id, zoomEntry.scryfallId, usd)}
          />
        </CardZoomModal>
      )}
    </>
  )
}

function EntryRow({
  entry, selecting, selected, price: livePrice, considering, onTarget, onToggle, onZoom, onMore, onIncrement, onDecrement, chips = [], chipActions = {},
}: {
  entry: CollectionEntry
  /** Owned binders: where this entry's copies are (collectionLayout.ts's entryChips). */
  chips?: LocationChip[]
  chipActions?: ChipActions
  /** Wishlists: opens the card's target sheet; the row then says how far off its target it is. */
  onTarget?: () => void
  /** The Wishlist: the decks considering a card it has because of them. */
  considering?: string
  /** Wishlists: today's price (null: none), undefined elsewhere or while loading. */
  price?: number | null
  selecting: boolean
  selected: boolean
  onToggle: () => void
  onZoom: () => void
  onMore: () => void
  onIncrement: () => void
  onDecrement: () => void
}) {
  const money = useMoney()
  const formatUsd = (v: number) => money.format(v)
  // Wanted from a set's spoilers: "Releases in 5 days", and no price until then (collection/spoilers.ts).
  const preRelease = preReleaseLabel(entry, today())
  const price = preRelease ? null : livePrice
  // Press and hold picks the card; while picking, a tap adds or drops it.
  const longPress = useLongPress({ onLongPress: onToggle, onClick: selecting ? onToggle : onZoom, selected: selecting ? selected : undefined })
  return (
    <div className={`crow${selected ? ' picked' : ''}`}>
      <div className="thumb-wrap" onClick={selecting ? onToggle : onZoom} style={{ cursor: 'pointer' }}>
        {selecting && <span className={`pick-mark${selected ? ' on' : ''}`} aria-hidden="true">{selected && <Icon name="check" />}</span>}
        <ArtImage className="thumb" src={toArtCrop(entry.imageUrl)} seed={entry.name} />
        {entry.backImageUrl && <span className="flip-badge"><Icon name="autorenew" /></span>}
      </div>
      <div className="cbody">
        <div className="cmain" {...longPress}>
          <div className="cname">{entry.name}</div>
          <div className="cmeta">
            {entry.foilQuantity > 0 && <span className="badge gold"><Icon name="auto_awesome" />{entry.foilQuantity} foil</span>}
            {/* The copies' condition and language, only when the user has said. */}
            {copyBadges(entry).map((b) => <CopyBadge key={b} text={b} title={b === entry.condition ? conditionName(b) : languageName(entry.language ?? '')} />)}
            {entry.priceAlertAbove ? <Icon name="notifications_active" className="copy-alert-bell" aria-label="Price alert set" /> : null}
            {!onTarget && (price != null || entry.priceAlert) && (
              <span className={`price-tag${price != null && entry.priceAlert && price <= entry.priceAlert ? ' hit' : ''}`}>
                {price != null && formatUsd(price)}
                {entry.priceAlert ? <><Icon name={price != null && price <= entry.priceAlert ? 'notifications_active' : 'notifications'} aria-hidden />{formatUsd(entry.priceAlert)}</> : null}
              </span>
            )}
            {considering && <span className="dim considering">Considering in {considering}</span>}
            {preRelease && <span className="dim considering">{preRelease} · no price yet</span>}
          </div>
        </div>
        {!selecting && <LocationChips chips={chips} actions={chipActions} />}
        {onTarget && (
          <button type="button" className="target-row" onClick={onTarget}>
            <TargetLineText entry={entry} price={price} />
            {price != null && <b className={`target-price${entry.priceAlert && price <= entry.priceAlert ? ' hit' : ''}`}>{formatUsd(price)}</b>}
          </button>
        )}
      </div>
      <div className="qty">
        <button type="button" onClick={onDecrement} aria-label={`One fewer ${entry.name}`}>−</button>
        <span className="qn">{entry.quantity}</span>
        <button type="button" onClick={onIncrement} aria-label={`One more ${entry.name}`}>+</button>
      </div>
      <button type="button" className="more" onClick={onMore} aria-label={`Actions for ${entry.name}`}>
        <Icon name="more_vert" style={{ fontSize: 20 }} />
      </button>
    </div>
  )
}

/** A binder card in the grid: the card, how many, and its actions in the corner. */
function EntryTile({ entry, selecting, selected, onToggle, onZoom, onMore }: {
  entry: CollectionEntry; selecting: boolean; selected: boolean; onToggle: () => void; onZoom: () => void; onMore: () => void
}) {
  const longPress = useLongPress({ onLongPress: onToggle, onClick: selecting ? onToggle : onZoom, selected: selecting ? selected : undefined })
  const total = entry.quantity + entry.foilQuantity
  return (
    <div className={`card-cell press${selected ? ' picked' : ''}`}>
      <div className="card-cell-img" {...longPress}>
        {entry.imageUrl ? <img src={entry.imageUrl} alt={entry.name} loading="lazy" data-card-preview={biggerImageUrl(entry.imageUrl) ?? undefined} /> : <ArtImage src={null} seed={entry.name} />}
        {selecting && <span className={`pick-mark${selected ? ' on' : ''}`} aria-hidden="true">{selected && <Icon name="check" />}</span>}
        <span className="card-cell-count"><span aria-hidden="true">×</span>{total}<span className="sr-only"> copies</span></span>
        {entry.foilQuantity > 0 && <span className="card-cell-proxy"><Icon name="auto_awesome" style={{ fontSize: 12, verticalAlign: -2 }} />{entry.foilQuantity}</span>}
        {copyBadges(entry).length > 0 && (
          <span className="card-cell-badges">{copyBadges(entry).map((b) => <CopyBadge key={b} text={b} />)}</span>
        )}
        {entry.backImageUrl && <span className="flip-badge"><Icon name="autorenew" /></span>}
      </div>
      <div className="row" style={{ gap: 2, alignItems: 'center' }}>
        <div className="card-cell-name" style={{ flex: 1, minWidth: 0 }}>{entry.name}</div>
        <button type="button" className="more" onClick={onMore} aria-label={`Actions for ${entry.name}`}>
          <Icon name="more_vert" style={{ fontSize: 18 }} />
        </button>
      </div>
    </div>
  )
}
