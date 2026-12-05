import { useEffect, useMemo, useRef, useState } from 'react'
import { useMoney } from '../money/currency'
import { searchCards } from '../api/scryfall'
import type { ScryfallCard } from '../types/scryfall'
import { backImageUrl, cardTags, displayImageUrl, displayManaCost, displayOracleText, hasFlipSides } from '../types/scryfall'
import { ActionSheet } from './ActionSheet'
import { AddToSheet } from './AddToSheet'
import { useAddCardTo } from './useAddCardTo'
import { Icon } from './Icon'
import { EmptyState } from './EmptyState'
import { useLongPress } from './useLongPress'
import { CardZoomModal, zoomSteps } from './CardZoomModal'
import { buyCardUrl } from '../api/buy'
import { ArtImage, IconButton, PillChip, SearchPill, toArtCrop } from './kit'
import { SearchFiltersPanel } from './SearchFiltersPanel'
import { buildScryfallQuery, DEFAULT_SORT, NO_FILTERS, type SearchFilters, type SearchSort } from '../search/filters'
import { canBeFoil, onlyFoil } from '../collection/addTo'
import { appendPage } from '../search/pages'
import { useSync } from '../sync/SyncContext'
import { cardSources, sourcesLabel, type HeldIn } from '../collection/cardSources'
import { keptInLabel } from '../collection/storagePlaces'
import { useCardViewMode } from '../settings/settings'

interface Props {
  /** Inside a deck or binder: adding goes straight there (the page shows the Undo bar). Omitted on
   * the Search tab, where the "Add to…" sheet offers every deck and binder. */
  onAdd?: (card: ScryfallCard) => void
  placeholder?: string
  /** Example queries shown before anything is typed. */
  examples?: { label: string; query: string }[]
  autoFocus?: boolean
  /** Starting query, e.g. from the desktop Home search box. */
  initialQuery?: string
  /** Lay results out in several columns when the screen is wide enough. */
  wide?: boolean
  /** Offer structured filters and a sort order (the Search tab). */
  filterable?: boolean
}

export function CardSearchResults({ onAdd, placeholder = 'Search Scryfall, e.g. c:g t:creature', examples, autoFocus, initialQuery = '', wide, filterable }: Props) {
  const money = useMoney()
  const addCardTo = useAddCardTo()
  // Where you own each printing already, said on its row (the phone shows it on the card's zoom).
  const { collections, decks } = useSync()
  const held = useMemo(() => cardSources(collections, decks), [collections, decks])
  const [query, setQuery] = useState(initialQuery)
  const [cards, setCards] = useState<ScryfallCard[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Paging: the last page showing, whether Scryfall has another, and that next page's request.
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  // Counts searches, so a page that answers after the query or filters changed is dropped rather
  // than landing in the new results.
  const searchId = useRef(0)
  const [zoomCard, setZoomCard] = useState<ScryfallCard | null>(null)
  const [sheetCard, setSheetCard] = useState<ScryfallCard | null>(null)
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS)
  // List or grid, on the Search tab only (inside a deck or binder the rows' Add buttons matter more).
  // Remembered, and the same choice as Settings › Card Display › Search results.
  const [savedView, setView] = useCardViewMode('search')
  const view = filterable ? savedView : 'list'
  const [sort, setSort] = useState<SearchSort>(DEFAULT_SORT)
  const [filtersOpen, setFiltersOpen] = useState(false)
  // What's actually sent to Scryfall: the typed query plus the filters, like the phone app.
  const effective = useMemo(() => buildScryfallQuery(query, filters), [query, filters])

  useEffect(() => {
    const trimmed = effective.trim()
    const id = ++searchId.current
    setPage(1)
    setHasMore(false)
    setLoadingMore(false)
    setMoreError(null)
    if (!trimmed) {
      setCards([])
      setError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = setTimeout(() => {
      searchCards(trimmed, 1, sort.order ?? undefined, sort.dir)
        .then((first) => {
          if (cancelled || id !== searchId.current) return
          setCards(first.cards)
          setHasMore(first.hasMore)
          setError(null)
        })
        .catch((e) => {
          if (cancelled || id !== searchId.current) return
          setError(e instanceof Error ? e.message : 'Search failed')
          setCards([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [effective, sort])

  const loadMore = () => {
    const id = searchId.current
    const next = page + 1
    setLoadingMore(true)
    setMoreError(null)
    searchCards(effective.trim(), next, sort.order ?? undefined, sort.dir)
      .then((more) => {
        if (id !== searchId.current) return
        setCards((shown) => appendPage(shown, more.cards))
        setPage(next)
        setHasMore(more.hasMore)
      })
      .catch((e) => {
        if (id !== searchId.current) return
        setMoreError(e instanceof Error ? e.message : 'Search failed')
      })
      .finally(() => {
        if (id === searchId.current) setLoadingMore(false)
      })
  }

  /** Inside a deck or binder: straight there, and the page says so. */
  function add(card: ScryfallCard) {
    onAdd?.(card)
  }

  return (
    <div>
      {filterable ? (
        <div className="row" style={{ gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SearchPill value={query} onChange={setQuery} placeholder={placeholder} autoFocus={autoFocus} />
          </div>
          <IconButton
            icon={view === 'list' ? 'grid_view' : 'view_list'}
            label={view === 'list' ? 'Show as a grid' : 'Show as a list'}
            onClick={() => setView(view === 'list' ? 'grid' : 'list')}
          />
        </div>
      ) : (
        <SearchPill value={query} onChange={setQuery} placeholder={placeholder} autoFocus={autoFocus} />
      )}
      {filterable && (
        <SearchFiltersPanel
          filters={filters}
          onChange={setFilters}
          sort={sort}
          onSortChange={setSort}
          open={filtersOpen}
          onToggle={() => setFiltersOpen((o) => !o)}
        />
      )}
      {filterable && effective.trim() && effective.trim() !== query.trim() && (
        <div className="sf-query" title="The Scryfall query these filters make">{effective}</div>
      )}

      {!effective.trim() && examples && (
        <div className="chips">
          {examples.map((e) => <PillChip key={e.query} label={e.label} onClick={() => setQuery(e.query)} />)}
        </div>
      )}

      {loading && <div className="muted" style={{ padding: '12px 4px 0' }}>Searching…</div>}
      {error && <div className="muted" style={{ color: 'var(--error)', padding: '12px 4px 0' }}>{error}</div>}
      {!loading && !error && effective.trim() && cards.length === 0 && (
        <EmptyState icon="search_off" art="search" text="No cards match. Check the spelling, or try fewer filters." actions={[{ label: 'Clear search', onClick: () => setQuery('') }]} />
      )}
      {view === 'grid' ? (
        <div className="card-grid" style={{ marginTop: 12 }}>
          {cards.map((card) => (
            <ResultTile key={card.id} card={card} held={held.get(card.id)} onZoom={() => setZoomCard(card)} onMore={() => setSheetCard(card)} />
          ))}
        </div>
      ) : (
        <div className={`list${wide ? ' wide-list' : ''}`} style={{ marginTop: 12 }}>
          {cards.map((card) => (
            <ResultRow key={card.id} card={card} held={held.get(card.id)} onZoom={() => setZoomCard(card)} onMore={() => setSheetCard(card)} onAdd={onAdd ? () => add(card) : undefined} />
          ))}
        </div>
      )}
      {!loading && !error && hasMore && (
        <div style={{ marginTop: 12, textAlign: 'center' }}>
          {moreError && <div className="muted" style={{ color: 'var(--error)', marginBottom: 8 }}>{moreError}</div>}
          <button type="button" className="btn line" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : moreError ? 'Try again' : `Load more (showing ${cards.length})`}
          </button>
        </div>
      )}

      {sheetCard && onAdd && (
        <ActionSheet
          title={sheetCard.name}
          subtitle={[sheetCard.type_line, money.formatPrice(sheetCard.prices?.usd)].filter(Boolean).join(' · ')}
          imageUrl={displayImageUrl(sheetCard)}
          actions={[
            { label: 'Add', icon: 'add', tone: 'gold', onClick: () => add(sheetCard) },
            { label: 'View card', icon: 'visibility', onClick: () => setZoomCard(sheetCard) },
          ]}
          onClose={() => setSheetCard(null)}
        />
      )}
      {sheetCard && !onAdd && (
        <AddToSheet
          verb="add"
          what={sheetCard.name}
          subtitle={[sheetCard.type_line, money.formatPrice(sheetCard.prices?.usd)].filter(Boolean).join(' · ')}
          imageUrl={displayImageUrl(sheetCard)}
          create
          foil={canBeFoil(sheetCard) ? { on: onlyFoil(sheetCard) } : null}
          sideboard
          printing={sheetCard}
          onPick={(target) => addCardTo(sheetCard, target)}
          onClose={() => setSheetCard(null)}
        />
      )}

      {zoomCard && (
        <CardZoomModal
          imageUrl={displayImageUrl(zoomCard)}
          name={zoomCard.name}
          typeLine={zoomCard.type_line}
          priceUsd={zoomCard.prices?.usd}
          priceUsdFoil={zoomCard.prices?.usd_foil}
          scryfallId={zoomCard.id}
          backImageUrl={backImageUrl(zoomCard)}
          tags={cardTags(zoomCard)}
          oracleText={displayOracleText(zoomCard)}
          manaCost={displayManaCost(zoomCard)}
          onSelectSimilar={setZoomCard}
          buyUrl={buyCardUrl(zoomCard)}
          onClose={() => setZoomCard(null)}
          {...zoomSteps(cards, zoomCard, setZoomCard, (card) => card.id)}
        >
          {onAdd ? (
            <button type="button" className="btn gold block" onClick={() => { add(zoomCard); setZoomCard(null) }}>
              <Icon name="add" />Add
            </button>
          ) : (
            <button type="button" className="btn gold block" onClick={() => { setSheetCard(zoomCard); setZoomCard(null) }}>
              <Icon name="add" />Add to…
            </button>
          )}
        </CardZoomModal>
      )}
    </div>
  )
}

function ResultRow({ card, held, onZoom, onMore, onAdd }: { card: ScryfallCard; held?: HeldIn[]; onZoom: () => void; onMore: () => void; onAdd?: () => void }) {
  const money = useMoney()
  // Where its copies are kept, beside where they're held: "In 1 binder · Red box ×2".
  const { collections } = useSync()
  const kept = held && held.length > 0 ? keptInLabel(collections, card.id) : ''
  const longPress = useLongPress({ onLongPress: onMore, onClick: onZoom })
  return (
    <div className="crow no-qty" style={{ gridTemplateColumns: '56px minmax(0, 1fr) auto auto' }}>
      <div className="thumb-wrap" onClick={onZoom} style={{ cursor: 'pointer' }}>
        <ArtImage className="thumb" src={toArtCrop(displayImageUrl(card))} seed={card.name} colors={card.color_identity} />
        {hasFlipSides(card) && <span className="flip-badge"><Icon name="autorenew" /></span>}
      </div>
      <div className="cmain" {...longPress}>
        <div className="cname">{card.name}</div>
        <div className="cmeta"><span>{card.type_line ?? ''}</span></div>
        {held && held.length > 0 && (
          <div className="cmeta held-in" title={held.map((h) => `${h.name} ×${h.quantity}`).join(', ')}>
            <span><Icon name="inventory_2" aria-hidden />{sourcesLabel(held)}{kept ? ` · ${kept}` : ''}</span>
          </div>
        )}
      </div>
      {card.prices?.usd ? <span className="cprice">{money.formatPrice(card.prices.usd)}</span> : <span />}
      {onAdd ? (
        <button type="button" className="more" onClick={onAdd} aria-label={`Add ${card.name}`} style={{ color: 'var(--gold)' }}>
          <Icon name="add_circle" style={{ fontSize: 24 }} />
        </button>
      ) : (
        <button type="button" className="more" onClick={onMore} aria-label={`Actions for ${card.name}`}>
          <Icon name="more_vert" style={{ fontSize: 20 }} />
        </button>
      )}
    </div>
  )
}

/** A result as a card in the grid: tap to look at it, hold for Add to…; its price, and how many you own. */
function ResultTile({ card, held, onZoom, onMore }: { card: ScryfallCard; held?: HeldIn[]; onZoom: () => void; onMore: () => void }) {
  const money = useMoney()
  const longPress = useLongPress({ onLongPress: onMore, onClick: onZoom })
  const image = displayImageUrl(card)
  const owned = (held ?? []).reduce((n, h) => n + h.quantity, 0)
  const price = card.prices?.usd ? money.formatPrice(card.prices.usd) : ''
  return (
    <div className="card-cell press" {...longPress}>
      <div className="card-cell-img">
        {image ? <img src={image} alt={card.name} loading="lazy" /> : <ArtImage src={null} seed={card.name} colors={card.color_identity} />}
        {owned > 0 && <span className="card-cell-count" title={held?.map((h) => `${h.name} ×${h.quantity}`).join(', ')}><span aria-hidden="true">×</span>{owned}<span className="sr-only"> owned</span></span>}
        {hasFlipSides(card) && <span className="flip-badge"><Icon name="autorenew" /></span>}
      </div>
      <div className="card-cell-name" aria-hidden={image ? true : undefined}>{card.name}</div>
      {price && <div className="card-cell-price">{price}</div>}
    </div>
  )
}
