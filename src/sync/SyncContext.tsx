import { countAction } from '../usage/usage'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { withVersion } from '../decks/versions'
import { withHistory } from '../decks/deckHistory'
import { isCube } from '../decks/cube'
import { historyContext } from '../decks/historyDevice'
import { knownCards } from '../collection/cardData'
import { collectionWithTags, deckWithTags, keepUserTags, ledgerWith, tidyTags } from '../collection/userTags'
import type { ReactNode } from 'react'
import type {
  Collection, CollectionType, Deck, DeckCardEntry, DeckOwnership, GameMode, GameResult,
} from '../types/models'
import { DECK_OWNERSHIP_DEFAULT, UNSORTED_COLLECTION_ID, duplicateWarning, normalizeDeck } from '../types/models'
import type { ScryfallCard } from '../types/scryfall'
import { backImageUrl, cardTags, displayImageUrl } from '../types/scryfall'
import * as auth from './supabaseAuth'
import { watchLibrary } from './realtime'
import type { Account } from './supabaseAuth'
import type { Library } from './cloudSync'
import { onStorageFull, saveToStorage } from './storage'
import { libraryCounts, withBackupAdded } from './libraryBackup'
import { saveBeforeBinders } from './beforeBinders'
import { restoreLibrary, type BackupFile, type RestoreMode } from './backupFile'
import { applyCollectionChanges, type CollectionChange } from '../social/tradeLogic'
import { dropPushOnSignOut } from '../social/push'
import {
  applyRemoteChanges, applyRescue, captureRescue, clearCloudState, clearRescue, CLOUD_STATE_KEY, leftoverFromSignOut,
  libraryIsAnotherAccounts, loadCloudState, loadRescue, noteDeleted, pullChanges, pushPending, recordLocalEdits, RESCUE_MAX_AGE_MS,
  saveCloudState, saveRescue, UnauthorizedError,
} from './cloudSync'
import { holdsOwnCopies, takenFromUnsorted, withUnsortedPile } from '../collection/unsorted'
import { applyReturned, returnCopies, sendToDeck, tidiedRefs, toMain, toSideboard, withCardCount } from '../collection/binderFlows'
import { ownedCopies } from '../collection/ownedCopies'
import { withDeckPrinting, withEntryPrinting } from '../collection/printings'
import { WISHLIST_ID, withWantedCards, withWishlist, withWishlistCardWantedAgain, withoutWishlistCard, type WantedCard } from '../collection/wishlist'
import { gatherInto, removeEverywhere } from '../collection/allCards'
import { withSwapIn } from '../decks/swapIn'
import { canPair } from '../decks/pairing'
import { moveToConsidering as movedToConsidering, swapConsidered as swappedConsidered } from '../decks/considering'
import { entryFromCard } from '../decks/newDeck'
import { withSideboardCopies, withSideboardQuantity } from '../decks/sideboard'
import { takeCopies } from '../collection/addTo'
import { splitPlaces } from '../collection/storagePlaces'
import { changeBetween, isNoChange, undoChange } from './undo'
import { withCopiesOf, withCopyDetails, withOptional } from '../collection/copyDetails'
import { withTarget } from '../collection/wishlistTargets'
import { withNoSections } from '../collection/storageRules'
import { PendingReset, RESET_UNDO_MS, resetLibrary, type ResetScope } from '../settings/resetCollection'
import { clearCopyPhotos } from '../collection/copyPhotoStore'
import { replaceMoves } from '../collection/copyHistoryStore'
import { clearValueHistory, today } from '../collection/valueHistory'
import { withReleasedCleared } from '../collection/spoilers'

/** What a user-requested sync ended with. */
export type RefreshResult =
  | { kind: 'ok'; pulled: number; pushed: number }
  | { kind: 'failed'; message: string; offline?: boolean }
  | { kind: 'signed-out' }

/** How often an open, visible tab checks for other devices' edits. */
const POLL_INTERVAL_MS = 15_000
/** While live updates are coming in (realtime.ts), a check this often is enough as a backup. */
const LIVE_POLL_INTERVAL_MS = 60_000
/** Several saves in quick succession (a whole push from another device) make one sync. */
const LIVE_CHANGE_DELAY_MS = 400
/** How soon after an edit it's sent: soon, so little is ever unsynced if the session ends. */
const EDIT_SYNC_DELAY_MS = 1_000
/** Where the deck page remembers the last deck opened (components/Layout.tsx). */
const LAST_DECK_KEY = 'mtgweb_last_deck'
/**
 * Set (to the account's id) while "this browser already has a library" waits for an answer. Kept in
 * localStorage so every tab knows: none of them may sync that library into the account, or wipe it
 * on signing out — it's the browser's own, not the account's.
 */
const MERGE_PENDING_KEY = 'mtgweb_merge_pending'
/** Switching back to the tab checks at once, unless a check ran moments ago. */
const RETURN_SYNC_GAP_MS = 5_000
/**
 * Set (to a time, in ms) while a Reset collection waits out its Undo: no tab syncs until then, so the
 * reset's deletions only leave once Undo has gone (settings/resetCollection.ts). Kept in localStorage
 * so every tab holds back, and as a time so a tab closed meanwhile can't hold the sync up for good.
 */
const SYNC_HOLD_KEY = 'mtgweb_sync_hold'

function syncHeld(now = Date.now()): boolean {
  try {
    const until = Number(localStorage.getItem(SYNC_HOLD_KEY))
    return Number.isFinite(until) && until > now
  } catch {
    return false
  }
}

const LIBRARY_KEY = 'mtgweb_library'
/** Where "Use my account only" keeps this browser's old library, until it's brought back or discarded (Account & sync). */
const LIBRARY_BACKUP_KEY = 'mtgweb_library_before_account'
/** Leftover from the retired Google Drive sync. */
const OLD_DRIVE_SYNC_KEY = 'mtgweb_sync_state'

/** Normalizes a whole library's decks, since stored JSON can predate a field (older web app or Android). */
function normalizeLibrary(lib: { decks?: Deck[]; collections?: Collection[] }): Library {
  return {
    decks: (lib.decks ?? []).map(normalizeDeck),
    // Locations have no sections, whatever's stored (storageRules.ts).
    collections: withNoSections(lib.collections ?? []),
  }
}

function loadLibrary(raw = localStorage.getItem(LIBRARY_KEY)): Library {
  try {
    if (!raw) return { decks: [], collections: [] }
    return normalizeLibrary(JSON.parse(raw))
  } catch {
    return { decks: [], collections: [] }
  }
}

/**
 * Runs [fn] while no other tab of this app is syncing. Tabs share the sync bookkeeping and the
 * session, so two passes at once would each push what the other just pulled.
 */
function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  return 'locks' in navigator ? navigator.locks.request('mtgweb-sync', fn) : fn()
}

export interface CloudStatus {
  syncing: boolean
  lastSyncedAt: number
  message: string | null
  failed: boolean
}

interface SyncContextValue {
  decks: Deck[]
  collections: Collection[]

  /** False when this build has no Supabase project configured. */
  accountsAvailable: boolean
  account: Account | null
  cloud: CloudStatus
  /** Set when an account is signed in for the first time in a browser that already has decks/binders. */
  mergePrompt: { decks: number; collections: number; email: string } | null
  /**
   * Answers the merge prompt. 'replace' sets this browser's library aside (see libraryBackup) and
   * answers false, changing nothing, when there's no room to keep it.
   */
  resolveMerge: (choice: 'add' | 'replace') => boolean
  /** What "Use my account only" set aside in this browser, if anything is still waiting there. */
  libraryBackup: { decks: number; collections: number } | null
  /** Adds the set-aside decks and binders to the library as new ones, then forgets the backup. */
  restoreLibraryBackup: () => void
  /**
   * Restores a backup file's decks and binders (sync/backupFile.ts): merged with the library, or put
   * back as they were in it. Nothing is deleted. Synced like any other change.
   */
  restoreBackup: (backup: BackupFile, mode: RestoreMode) => void
  /**
   * Settings › Data and speed › Reset collection (settings/resetCollection.ts): applied here at once,
   * with its deletions held back from the sync until Undo has gone (or the tab is left).
   */
  resetCollection: (scope: ResetScope) => void
  /** The reset still offering Undo, if any. */
  pendingReset: PendingReset | null
  /** Puts the library back exactly as it was before the reset. */
  undoReset: () => void
  /** Ends the Undo now and lets the sync send the reset. */
  commitReset: () => void
  discardLibraryBackup: () => void
  /** True after a password-reset link signed the user in: ask for a new password. */
  passwordRecovery: boolean
  dismissPasswordRecovery: () => void
  /** A one-off message from opening an account email link. */
  linkNotice: string | null
  dismissLinkNotice: () => void
  /** Set the first time this browser's storage turns out to be full (see storage.ts). */
  storageFullNotice: boolean
  dismissStorageFullNotice: () => void
  signIn: (email: string, password: string) => Promise<void>
  /**
   * Signs in with a one-time token a phone approved by scanning this browser's code (see
   * sync/qrLogin.ts) — the same as signing in, without the password.
   */
  signInWithToken: (tokenHash: string) => Promise<void>
  /** Resolves true when signed in right away, false when a confirmation email was sent. */
  signUp: (email: string, password: string) => Promise<boolean>
  /**
   * Syncs, then signs out and removes this account's decks and binders from this browser. If some
   * changes couldn't be synced first, it stops and says how many — pass [force] to go ahead anyway.
   */
  signOut: (force?: boolean) => Promise<{ unsynced: number }>
  syncNow: () => Promise<void>
  /** A sync the user asked for (pull to refresh), resolving with how it went. */
  refresh: () => Promise<RefreshResult>
  resendConfirmation: (email: string) => Promise<void>
  sendPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>

  createDeck: (name: string, gameMode: GameMode) => Deck
  /**
   * Creates a deck already holding [cards] — importing a precon, or a new deck that starts with its
   * commanders. [gameMode] is Commander unless said otherwise.
   */
  /**
   * A new deck with [cards]. [ownership] Physical unless said: a copy of another deck — an earlier
   * version of one, a friend's — is Virtual, so the same cards aren't counted as owned twice.
   */
  createDeckWithCards: (name: string, cards: DeckCardEntry[], commander?: DeckCardEntry | null, partnerCommander?: DeckCardEntry | null, gameMode?: GameMode, ownership?: DeckOwnership) => Deck
  /** Deletes a deck; with [keepCards], its real copies go back to their binders first, the rest to No binder (see returnCopies). */
  deleteDeck: (deckId: string, keepCards?: boolean) => void
  /** Returns a warning if the resulting copy count breaks the deck's format rules (singleton, max
   * copies) — informational only, the card is added either way. Null if there's no issue.
   * Copies put in a physical deck come out of the Unsorted pile if it has them — they're the loose
   * copies going into the deck — unless [fromPile] is false: the scanner's cards are new ones in hand. */
  addCardToDeck: (deckId: string, card: ScryfallCard, quantity?: number, fromPile?: boolean) => string | null
  removeCardFromDeck: (deckId: string, scryfallId: string) => void
  setCardQuantity: (deckId: string, scryfallId: string, quantity: number) => void
  /** Flags a deck card as a cut candidate, or takes the flag off. */
  setReplaceable: (deckId: string, scryfallId: string, replaceable: boolean) => void
  /**
   * Which binders decks' cards' copies are sorted into (collection/binderViews.ts): [change] gets each
   * deck and answers it with its cards' binders changed. Where a copy shows, not an edit of the list.
   */
  changeDeckBinders: (change: (deck: Deck) => Deck) => void
  setCommander: (deckId: string, entry: DeckCardEntry | null) => void
  setPartnerCommander: (deckId: string, entry: DeckCardEntry | null) => void
  setGameMode: (deckId: string, mode: GameMode) => void
  /**
   * Changes whether a deck holds the user's real cards. Becoming physical, the loose copies it now
   * holds come out of the Unsorted pile; no longer counting its cards as owned, its real copies go back
   * to their binders, the rest to No binder — or, with [keepCards] false, out of the collection (see
   * collection/binderFlows.ts returnCopies).
   */
  setDeckOwnership: (deckId: string, ownership: DeckOwnership, keepCards?: boolean) => void
  setDeckTags: (deckId: string, tags: string[]) => void
  /**
   * The user's own tags on a card they own. They belong to the copy, so this writes them on every
   * deck and binder holding that printing (see collection/userTags.ts).
   */
  setCardTags: (scryfallId: string, tags: string[]) => void
  addGameResult: (deckId: string, result: GameResult) => void
  /**
   * Adds one copy of each of [cards] to a deck, or to its Considering list — skipping any it (or,
   * for Considering, the deck itself) already has. Answers how many went in.
   */
  addCardsToDeck: (deckId: string, cards: ScryfallCard[], considering: boolean) => number
  /** Takes a card off a deck's Considering list, deciding against it. */
  stopConsidering: (deckId: string, scryfallId: string) => void
  /** Moves a card from a deck's Considering list into the deck itself. */
  considerIntoDeck: (deckId: string, scryfallId: string) => void
  /** Takes a card (all copies) out of the deck and onto its Considering list; real copies go back to Unsorted. */
  moveToConsidering: (deckId: string, scryfallId: string) => void
  /** [outId] out of the deck onto Considering, [inId] off Considering into the deck — one step. */
  swapConsidered: (deckId: string, outId: string, inId: string) => void
  /**
   * A decklist's cards into the deck (copies added), its sideboard into the deck's sideboard (for a
   * format with one) and the rest of its sideboard/maybeboard onto Considering.
   */
  importIntoDeck: (deckId: string, cards: { card: ScryfallCard; quantity: number }[], considering: ScryfallCard[], sideboard?: { card: ScryfallCard; quantity: number }[]) => void
  /**
   * Copies of a card onto a deck's sideboard (decks/sideboard.ts). Answers the copy-rule warning, if
   * any. The sideboard isn't what the deck holds, so the Unsorted pile is left alone, as on the phone.
   */
  addCardToSideboard: (deckId: string, card: ScryfallCard, quantity?: number) => string | null
  /** The sideboard's copies of a card; zero takes it off the sideboard. */
  setSideboardQuantity: (deckId: string, scryfallId: string, quantity: number) => void
  /** Every main-deck copy of a card onto the sideboard, which only lists it: its real copies go back to their binders, the rest to No binder. */
  moveToSideboard: (deckId: string, scryfallId: string) => void
  /** Every sideboard copy of a card into the main deck: loose copies out of No binder, the rest to pull (a deck that holds its cards). */
  moveToMain: (deckId: string, scryfallId: string) => void
  removeGameResult: (deckId: string, resultId: string) => void

  createCollection: (name: string, type: CollectionType) => Collection
  deleteCollection: (collectionId: string) => void
  addEntryToCollection: (collectionId: string, card: ScryfallCard, quantity?: number, foilQuantity?: number) => void
  removeEntryFromCollection: (collectionId: string, scryfallId: string) => void
  /** Switches a binder card to another printing, its copies kept (see collection/printings.ts). */
  changeEntryPrinting: (collectionId: string, oldScryfallId: string, card: ScryfallCard) => void
  /** Switches a deck card — or its commander — to another printing, its copies kept. */
  changeDeckPrinting: (deckId: string, oldScryfallId: string, card: ScryfallCard) => void
  /** Switches a printing in every binder and deck that holds it: All cards' "change printing". */
  changePrintingEverywhere: (oldScryfallId: string, card: ScryfallCard) => void
  /** Removes several cards from a binder in one change. */
  removeEntriesFromCollection: (collectionId: string, scryfallIds: string[]) => void
  setEntryQuantities: (collectionId: string, scryfallId: string, quantity: number, foilQuantity: number) => void
  /** A wishlist card's price alert — its target (USD); null turns it off. [options]: which prices count (collection/wishlistTargets.ts). */
  setEntryPriceAlert: (collectionId: string, scryfallId: string, usd: number | null, options?: { anyPrinting: boolean; foilOnly: boolean }) => void
  /** Several wishlist cards' targets in one change (scryfallId → USD): "Set targets for all…". */
  setEntryPriceAlerts: (collectionId: string, targets: Map<string, number>, options: { anyPrinting: boolean; foilOnly: boolean }) => void
  /** An owned card's "tell me when it rises to" alert (USD); null turns it off. */
  setEntryPriceAlertAbove: (collectionId: string, scryfallId: string, usd: number | null) => void
  /** The condition and language of a binder card's copies (see collection/copyDetails.ts); null leaves one unsaid. */
  setEntryCopyDetails: (collectionId: string, scryfallId: string, condition: string | null, language: string | null) => void
  /** Adds a whole imported list to a binder in one change (to UNSORTED_COLLECTION_ID: the Unsorted pile, made if needed). */
  importIntoCollection: (collectionId: string, cards: { card: ScryfallCard; quantity: number; foilQuantity: number; condition?: string | null; language?: string | null }[]) => void
  /**
   * Moves every copy of some cards from one binder into another, in one change — or [count] copies
   * of each (regular ones first; see takeCopies). With [copy], the first binder keeps its copies.
   */
  moveEntries: (fromId: string, scryfallIds: string[], toId: string, options?: { copy?: boolean; count?: number }) => void
  /**
   * Runs [change] (one or more of the changes here, made straight away) and answers what takes back
   * exactly the copies it added, moved or took — for the Undo bar (see undo.ts). Null if nothing changed.
   */
  recordUndo: (change: () => void) => (() => void) | null
  /** All cards: gathers every copy of some cards from all the other binders into one. */
  gatherIntoBinder: (scryfallIds: string[], toId: string) => void
  /** All cards: removes some cards from every binder (the Unsorted pile too); decks and the Wishlist keep theirs. */
  removeFromCollection: (scryfallIds: string[]) => void
  /** Takes a card off the Wishlist and leaves it off while decks still consider it ("not interested"). */
  notInterested: (cardName: string) => void
  /** Puts cards on the Wishlist (making it if needed), keeping the larger count of any already there. */
  addToWishlist: (cards: WantedCard[]) => void
  /** One proxy in a deck swapped for a real copy out of a binder (see decks/proxies.ts). */
  swapInProxy: (deckId: string, scryfallId: string) => void
  /**
   * [cards] (each [quantity] copies, plain first) sent from the binder [collectionId] into deck
   * [deckId]'s main list, in one change (collection/binderFlows.ts sendToDeck): into a deck that holds
   * its cards they leave the binder and the deck's card is sorted into it, so it's still listed there;
   * any other deck only lists the card.
   */
  sendFromBinder: (deckId: string, collectionId: string, cards: { card: ScryfallCard; quantity: number }[]) => void
  /** Undoes "not interested": the card comes back while a deck considers it. */
  wantAgain: (cardName: string) => void
  /** Moves cards in and out of binders in one change (a trade); answers the ones there weren't enough copies of. */
  changeCollections: (changes: CollectionChange[]) => CollectionChange[]
  /**
   * Changes the storage places or where copies are kept (collection/storagePlaces.ts): [change] gets
   * the binders as they are now and answers them changed. Runs at once, so a caller can note what it did.
   */
  changeStorage: (change: (collections: Collection[]) => Collection[]) => void
  /**
   * Changes binders and decks together, in one change — a deck built from storage or taken apart
   * (collection/pullList.ts): [change] gets them as they are now and answers them changed.
   */
  changeDecksAndStorage: (change: (collections: Collection[], decks: Deck[]) => { collections: Collection[]; decks: Deck[] }) => void
}

const SyncContext = createContext<SyncContextValue | null>(null)

const IDLE: CloudStatus = { syncing: false, lastSyncedAt: 0, message: null, failed: false }

let authLink: Promise<auth.LinkResult | null> | null = null

/** [lib] with the Unsorted pile in it, if [collectionId] is the pile and there isn't one yet. */
function withUnsorted(lib: Library, collectionId: string): Library {
  if (collectionId !== UNSORTED_COLLECTION_ID) return lib
  const collections = withUnsortedPile(lib.collections)
  return collections === lib.collections ? lib : { ...lib, collections }
}

/**
 * The collections that are always there: the Wishlist, kept up for [decks], and the Unsorted pile —
 * with the Wishlist's cards wanted from spoilers made plain once their set is out (collection/spoilers.ts).
 */
const withStandingCollections = (collections: Collection[], decks: Deck[]): Collection[] =>
  withReleasedCleared(withUnsortedPile(withWishlist(collections, decks)), today())

/**
 * [after] with a version recorded on every deck whose list differs from [before]'s, and the change in
 * its history (decks/deckHistory.ts). Samples are never synced, so they keep no history.
 */
function withVersions(before: Library, after: Library): Library {
  const was = new Map(before.decks.map((d) => [d.id, d]))
  const ctx = historyContext()
  return {
    ...after,
    decks: after.decks.map((d) => {
      const prior = was.get(d.id)
      // A cube keeps no versions or history: hundreds of cards a version would only bloat it (decks/cube.ts).
      if (prior === d || isCube(d)) return d
      return withVersion(prior, d.sample ? d : withHistory(prior, d, ctx))
    }),
  }
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<Library>(() => loadLibrary())
  // The library as of the latest change, updated synchronously (React state catches up on the next
  // render), so a sync pass never starts from a copy that's missing an edit.
  const libraryRef = useRef(library)
  // The first time this version runs: a backup of the library as it was before binders showed deck
  // cards (sync/beforeBinders.ts). Nothing writes a deck card's binders by itself, so it's as it was.
  useEffect(() => { void saveBeforeBinders(libraryRef.current) }, [])
  // The stored library this tab last wrote or read. When localStorage holds something else, another
  // tab changed it.
  const storedLibrary = useRef<string | null>(localStorage.getItem(LIBRARY_KEY))

  const [account, setAccount] = useState<Account | null>(() => (auth.supabaseConfigured ? auth.currentAccount() : null))
  const accountRef = useRef(account)
  const [cloud, setCloud] = useState<CloudStatus>(() => ({ ...IDLE, lastSyncedAt: loadCloudState().lastSyncedAt }))
  const [mergePrompt, setMergePrompt] = useState<SyncContextValue['mergePrompt']>(null)
  const mergePending = useRef(false)
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [linkNotice, setLinkNotice] = useState<string | null>(null)
  const [storageFullNotice, setStorageFullNotice] = useState(false)
  const [libraryBackup, setLibraryBackup] = useState(() => {
    const raw = localStorage.getItem(LIBRARY_BACKUP_KEY)
    const counts = raw ? libraryCounts(loadLibrary(raw)) : null
    return counts && counts.decks + counts.collections > 0 ? counts : null
  })
  const syncTimer = useRef<number | undefined>(undefined)
  const syncChain = useRef<Promise<void>>(Promise.resolve())
  const lastAutoSync = useRef(0)
  /** Whether live updates are connected (realtime.ts). */
  const liveSync = useRef(false)
  /** Passes started and not yet finished, including ones queued behind another. */
  const syncQueue = useRef(0)

  const persistLibrary = useCallback((lib: Library) => {
    const raw = JSON.stringify(lib)
    // Storage full: the change still happens in memory (and syncs, if signed in). The stored copy
    // stays what it was, and so does storedLibrary — otherwise the old copy would read as another
    // tab's change and be adopted over this one.
    if (saveToStorage(LIBRARY_KEY, raw)) storedLibrary.current = raw
  }, [])

  /** Every change to the library goes through here. */
  const commitLibrary = useCallback((changed: Library) => {
    // What another device or an older app sends may still have sections: they go here (storageRules.ts).
    const collections = withNoSections(changed.collections)
    const next = collections === changed.collections ? changed : { ...changed, collections }
    libraryRef.current = next
    persistLibrary(next)
    setLibrary(next)
  }, [persistLibrary])

  /** Picks up the library another tab saved, so this one doesn't write an old copy over it. */
  const adoptStoredLibrary = useCallback(() => {
    const raw = localStorage.getItem(LIBRARY_KEY)
    if (raw === storedLibrary.current) return
    storedLibrary.current = raw
    const lib = loadLibrary(raw)
    libraryRef.current = lib
    setLibrary(lib)
  }, [])

  /**
   * Signed out, however it happened (the button, an expired session, another tab): this account's
   * decks and binders leave this browser. They're in the account, and come back on signing in.
   * Not when the sign-in never got past "this browser already has a library": that library is the
   * browser's own, never synced, so it stays.
   */
  const setSignedOut = useCallback((keepUnsynced = false) => {
    const libraryIsAccounts = !mergePending.current && localStorage.getItem(MERGE_PENDING_KEY) === null
    // The session ended on its own (the server refused it): edits that hadn't synced yet are kept,
    // out of sight, and put back if the same account signs in again (see applyRescue).
    if (keepUnsynced && libraryIsAccounts && accountRef.current) {
      const rescue = captureRescue(libraryRef.current, loadCloudState(), accountRef.current.userId, Date.now())
      if (rescue) saveRescue(rescue)
    }
    localStorage.removeItem(MERGE_PENDING_KEY)
    window.clearTimeout(syncTimer.current)
    // This browser stops getting the account's notifications.
    void dropPushOnSignOut()
    accountRef.current = null
    setAccount(null)
    setMergePrompt(null)
    mergePending.current = false
    clearCloudState()
    if (libraryIsAccounts) {
      commitLibrary({ decks: [], collections: [] })
      localStorage.removeItem(LAST_DECK_KEY)
    }
  }, [commitLibrary])

  /**
   * One sync pass, queued behind any pass already running. A [quiet] pass — the background check
   * for other devices' edits — skips if one is already under way and doesn't flash the syncing state.
   */
  const runSync = useCallback((quiet = false, onResult?: (r: RefreshResult) => void): Promise<void> => {
    if (quiet && syncQueue.current > 0) return syncChain.current
    syncQueue.current++
    const pass = syncChain.current.then(() => withSyncLock(async () => {
      const acct = accountRef.current
      if (!acct) return onResult?.({ kind: 'signed-out' })
      if (mergePending.current || localStorage.getItem(MERGE_PENDING_KEY) !== null) {
        return onResult?.({ kind: 'failed', message: 'Choose how to combine this browser’s library first' })
      }
      // Another tab signed out or into a different account: this one follows it rather than syncing
      // one account's library into the other.
      if (auth.currentAccount()?.userId !== acct.userId) {
        // The session ended elsewhere (another tab, or a token refresh the server refused).
        if (!auth.currentAccount()) setSignedOut(true)
        return onResult?.({ kind: 'signed-out' })
      }
      // A reset is waiting out its Undo: nothing goes or comes until it's committed or undone.
      if (syncHeld()) return onResult?.({ kind: 'ok', pulled: 0, pushed: 0 })
      if (!quiet) setCloud((c) => ({ ...c, syncing: true, message: null, failed: false }))
      try {
        adoptStoredLibrary()
        recordLocalEdits(libraryRef.current, acct.userId)
        let token = await auth.accessToken()
        if (!token) {
          setSignedOut(true)
          throw new auth.AuthError('Signed out — sign in again to sync.')
        }
        // A request whose access token is refused refreshes the session once and tries again.
        const authed = async <T,>(call: (t: string) => Promise<T>): Promise<T> => {
          try {
            return await call(token!)
          } catch (e) {
            if (!(e instanceof UnauthorizedError)) throw e
            auth.invalidateAccessToken()
            token = await auth.accessToken()
            if (!token) {
              setSignedOut(true)
              throw new auth.AuthError('Signed out — sign in again to sync.')
            }
            return await call(token)
          }
        }
        // Signed out while this pass was waiting on the network: its library is gone, and it must not
        // save anything — sync bookkeeping written after the wipe would read the empty library as
        // "everything deleted" on the next sign-in.
        const signedOutMeanwhile = () => accountRef.current?.userId !== acct.userId
        const snapshot = libraryRef.current
        const pulled = await authed((t) => pullChanges(snapshot, loadCloudState(), acct.userId, t))
        if (signedOutMeanwhile()) return onResult?.({ kind: 'signed-out' })
        // Take in what was pulled before pushing, so a push that fails can't lose it: the next pass
        // would find the cursor past those rows and push this browser's old copies over them.
        if (pulled.remoteChanges.size > 0) {
          adoptStoredLibrary()
          commitLibrary(applyRemoteChanges(libraryRef.current, snapshot, pulled.remoteChanges))
        }
        saveCloudState(pulled.state)
        const { state, pushed } = await authed((t) => pushPending(pulled, t))
        if (signedOutMeanwhile()) return onResult?.({ kind: 'signed-out' })
        saveCloudState(state)
        // Signed back in after the session ended on its own: put back the edits that hadn't synced,
        // merged with the account's library as it is now, and send them.
        const rescue = loadRescue()
        if (rescue) {
          clearRescue()
          if (rescue.userId === acct.userId && Date.now() - rescue.savedAt < RESCUE_MAX_AGE_MS) {
            commitLibrary(applyRescue(libraryRef.current, rescue))
            syncTimer.current = window.setTimeout(() => { void runSync(true) }, 0)
          }
        }
        setCloud({ syncing: false, lastSyncedAt: state.lastSyncedAt, message: null, failed: false })
        onResult?.({ kind: 'ok', pulled: pulled.remoteChanges.size, pushed })
      } catch (e) {
        // The server no longer accepts this session (revoked, or the account was deleted): sign this
        // browser out so the panel offers sign-in again.
        // Only a session the server has dropped signs this browser out (accessToken() cleared it).
        if (e instanceof auth.AuthError && !auth.currentAccount()) {
          setSignedOut(true)
        }
        const message = e instanceof auth.ServerBusyError ? e.message
          : e instanceof auth.OfflineError ? "Offline — will sync when you're back online."
          : e instanceof Error ? e.message : 'Sync failed'
        setCloud((c) => ({ ...c, syncing: false, failed: true, message }))
        onResult?.(e instanceof auth.AuthError && !auth.currentAccount()
          ? { kind: 'signed-out' }
          : { kind: 'failed', message, offline: e instanceof auth.OfflineError && !(e instanceof auth.ServerBusyError) })
      }
    })).finally(() => { syncQueue.current-- })
    syncChain.current = pass.catch(() => {})
    return pass
  }, [adoptStoredLibrary, commitLibrary, setSignedOut])

  const scheduleSync = useCallback(() => {
    if (!accountRef.current || mergePending.current) return
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => { void runSync() }, EDIT_SYNC_DELAY_MS)
  }, [runSync])

  /** After any sign-in: ask what to do with this browser's library the first time, otherwise sync. */
  const startAccount = useCallback((acct: Account) => {
    // This browser still holds another account's library (an email link signed straight into a
    // different account, say): it's that account's, so it goes — never offered to this one.
    const prior = loadCloudState().userId
    // Edits kept from another account's session never go to this one.
    if (loadRescue()?.userId !== undefined && loadRescue()?.userId !== acct.userId) clearRescue()
    if (libraryIsAnotherAccounts(prior, acct.userId)) {
      clearCloudState()
      commitLibrary({ decks: [], collections: [] })
      localStorage.removeItem(LAST_DECK_KEY)
      localStorage.removeItem(MERGE_PENDING_KEY)
    }
    accountRef.current = acct
    setAccount(acct)
    // An empty Wishlist and Unsorted pile are there in every library, so they aren't something to ask about.
    const counts = libraryCounts(libraryRef.current)
    if (loadCloudState().userId !== acct.userId && (counts.decks > 0 || counts.collections > 0)) {
      mergePending.current = true
      localStorage.setItem(MERGE_PENDING_KEY, acct.userId)
      setMergePrompt({ ...counts, email: acct.email })
      return
    }
    void runSync()
  }, [commitLibrary, runSync])

  const resolveMerge = useCallback((choice: 'add' | 'replace'): boolean => {
    if (choice === 'replace') {
      const old = libraryRef.current
      // Emptied first, so the copy set aside has the room the library had.
      commitLibrary({ decks: [], collections: [] })
      if (!saveToStorage(LIBRARY_BACKUP_KEY, JSON.stringify(old))) {
        // Nowhere to keep it: leave everything as it was rather than lose it.
        commitLibrary(old)
        return false
      }
      const counts = libraryCounts(old)
      setLibraryBackup(counts.decks + counts.collections > 0 ? counts : null)
      clearCloudState()
    }
    mergePending.current = false
    localStorage.removeItem(MERGE_PENDING_KEY)
    setMergePrompt(null)
    void runSync()
    return true
  }, [commitLibrary, runSync])

  // Told once per visit: storage.ts only reports the first write that found no room.
  useEffect(() => onStorageFull(() => setStorageFullNotice(true)), [])

  // On load: finish an account email link if one opened the page, otherwise resume a saved session.
  useEffect(() => {
    localStorage.removeItem(OLD_DRIVE_SYNC_KEY)
    if (!auth.supabaseConfigured) return
    // A sign-out that didn't finish (the tab closed between ending the session and removing the
    // library): no one is signed in, yet the library is an account's. Finish removing it.
    if (!auth.currentAccount()) {
      if (leftoverFromSignOut(false, loadCloudState().userId, localStorage.getItem(MERGE_PENDING_KEY) !== null)) {
        clearCloudState()
        commitLibrary({ decks: [], collections: [] })
        localStorage.removeItem(LAST_DECK_KEY)
      }
      localStorage.removeItem(MERGE_PENDING_KEY)
    }
    let cancelled = false
    // Shared promise: the link can only be read once (it's cleared from the URL), but effects may run
    // twice (StrictMode) and the second run still needs the result.
    authLink ??= auth.consumeAuthLink()
    void authLink.then((result) => {
      if (cancelled) return
      if (result?.kind === 'error') setLinkNotice(result.message)
      if (result?.kind === 'signed-in') {
        if (result.recovery) setPasswordRecovery(true)
        else setLinkNotice(`Email confirmed — signed in as ${result.account.email}.`)
        startAccount(result.account)
      } else if (accountRef.current) {
        startAccount(accountRef.current)
      }
    })
    return () => { cancelled = true }
  }, [commitLibrary, startAccount])

  // Coming back to the tab (or back online) is when another device's edits are most likely waiting;
  // while the tab stays open and visible, check for them every so often too.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || !accountRef.current) return
      if (Date.now() - lastAutoSync.current < RETURN_SYNC_GAP_MS) return
      lastAutoSync.current = Date.now()
      void runSync(true)
    }
    const poll = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !accountRef.current || !navigator.onLine) return
      if (liveSync.current && Date.now() - lastAutoSync.current < LIVE_POLL_INTERVAL_MS) return
      lastAutoSync.current = Date.now()
      void runSync(true)
    }, POLL_INTERVAL_MS)
    // Leaving the tab (or closing it): send anything not yet synced straight away.
    const onLeave = () => {
      if (document.visibilityState !== 'hidden' || !accountRef.current) return
      window.clearTimeout(syncTimer.current)
      void runSync(true)
    }
    document.addEventListener('visibilitychange', onReturn)
    document.addEventListener('visibilitychange', onLeave)
    window.addEventListener('pagehide', onLeave)
    window.addEventListener('online', onReturn)
    window.addEventListener('focus', onReturn)
    return () => {
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', onReturn)
      document.removeEventListener('visibilitychange', onLeave)
      window.removeEventListener('pagehide', onLeave)
      window.removeEventListener('online', onReturn)
      window.removeEventListener('focus', onReturn)
      window.clearTimeout(syncTimer.current)
    }
  }, [runSync])

  // Live updates while the tab is visible: another device's save is synced here within a moment,
  // rather than at the next check. Hidden tabs let go of the connection and sync on return.
  const liveUserId = account?.userId
  useEffect(() => {
    if (!liveUserId || !auth.supabaseConfigured) return
    let stop: (() => void) | null = null
    let debounce: number | undefined
    const onChange = () => {
      window.clearTimeout(debounce)
      debounce = window.setTimeout(() => {
        lastAutoSync.current = Date.now()
        void runSync(true)
      }, LIVE_CHANGE_DELAY_MS)
    }
    const start = () => {
      if (stop || document.visibilityState !== 'visible') return
      stop = watchLibrary(liveUserId, auth.accessToken, onChange, (live) => { liveSync.current = live })
    }
    const halt = () => {
      stop?.()
      stop = null
      liveSync.current = false
    }
    const onVisibility = () => (document.visibilityState === 'visible' ? start() : halt())
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearTimeout(debounce)
      halt()
    }
  }, [liveUserId, runSync])

  // Another tab of this app changed the library, the session or the sync state: follow it, so this
  // tab neither saves an old library over the new one nor syncs as an account that's gone.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LIBRARY_KEY || e.key === null) adoptStoredLibrary()
      if (e.key === CLOUD_STATE_KEY || e.key === null) {
        setCloud((c) => ({ ...c, lastSyncedAt: loadCloudState().lastSyncedAt }))
      }
      // The other tab answered "this browser already has a library": this one may sync again.
      if (e.key === MERGE_PENDING_KEY && e.newValue === null && mergePending.current) {
        mergePending.current = false
        setMergePrompt(null)
        if (accountRef.current) void runSync(true)
      }
      const stored = auth.supabaseConfigured ? auth.currentAccount() : null
      if (!stored && accountRef.current) {
        // Signed out in another tab: this one lets go of the account's library too.
        setSignedOut()
        setCloud(IDLE)
      } else if (stored?.userId !== accountRef.current?.userId) {
        // Another tab signed into a different account: it owns what's stored now, so just follow it
        // (wiping here could delete the library it just loaded).
        window.clearTimeout(syncTimer.current)
        accountRef.current = stored
        setAccount(stored)
        setMergePrompt(null)
        // Still waiting on "this browser already has a library" there: don't sync it from here.
        mergePending.current = stored !== null && localStorage.getItem(MERGE_PENDING_KEY) === stored.userId
        adoptStoredLibrary()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [adoptStoredLibrary, runSync, setSignedOut])

  const updateLibrary = useCallback(
    (updater: (lib: Library) => Library) => {
      adoptStoredLibrary()
      // Every write goes through here, so this is where a copy gets back the tags it already had —
      // however it came to be written (moved, re-added, scanned, imported).
      // …and where a deck whose list changed gets a version saved (decks/versions.ts), as on the
      // phone. A sync doesn't come through here, so it never logs a version of its own.
      const before = libraryRef.current
      const after = updater(before)
      commitLibrary(keepUserTags(after === before ? after : withVersions(before, after)))
      scheduleSync()
    },
    [adoptStoredLibrary, commitLibrary, scheduleSync],
  )

  const discardLibraryBackup = useCallback(() => {
    localStorage.removeItem(LIBRARY_BACKUP_KEY)
    setLibraryBackup(null)
  }, [])

  // Not an edit of the decks' lists, so no version or history entry of its own (the backup's history
  // comes with it) — as on the phone. Synced like any other change.
  const restoreBackup = useCallback((backup: BackupFile, mode: RestoreMode) => {
    adoptStoredLibrary()
    commitLibrary(keepUserTags(restoreLibrary(libraryRef.current, backup, mode)))
    scheduleSync()
  }, [adoptStoredLibrary, commitLibrary, scheduleSync])

  const [pendingReset, setPendingReset] = useState<PendingReset | null>(null)
  const pendingResetRef = useRef<PendingReset | null>(null)
  const resetTimer = useRef<number | undefined>(undefined)

  const endReset = useCallback(() => {
    window.clearTimeout(resetTimer.current)
    try { localStorage.removeItem(SYNC_HOLD_KEY) } catch { /* blocked: the hold runs out by itself */ }
    pendingResetRef.current = null
    setPendingReset(null)
  }, [])

  /** The Undo has gone: what's kept only on this device goes too, and the sync sends the reset. */
  const commitReset = useCallback(() => {
    const pending = pendingResetRef.current
    if (!pending?.commit()) return
    endReset()
    // The copies are gone, so are their photos and history; and with the collection, its value over time.
    clearCopyPhotos()
    replaceMoves([])
    if (pending.scope !== 'cards') clearValueHistory()
    // Straight away rather than after the usual pause: this can be the tab closing.
    if (accountRef.current && !mergePending.current) void runSync(true)
  }, [endReset, runSync])

  const undoReset = useCallback(() => {
    const previous = pendingResetRef.current?.undo()
    if (!previous) return
    endReset()
    // Exactly as it was, including what it remembered as deleted; nothing was sent meanwhile.
    commitLibrary(previous)
  }, [commitLibrary, endReset])

  const resetCollection = useCallback((scope: ResetScope) => {
    // A reset already waiting goes first, as if its Undo had run out.
    commitReset()
    adoptStoredLibrary()
    const previous = libraryRef.current
    const until = Date.now() + RESET_UNDO_MS
    try { localStorage.setItem(SYNC_HOLD_KEY, String(until)) } catch { /* blocked: this tab still holds back below */ }
    window.clearTimeout(syncTimer.current)
    commitLibrary(resetLibrary(previous, scope))
    const pending = new PendingReset(scope, previous, until)
    pendingResetRef.current = pending
    setPendingReset(pending)
    resetTimer.current = window.setTimeout(commitReset, RESET_UNDO_MS)
  }, [adoptStoredLibrary, commitLibrary, commitReset])

  // Leaving the tab (or closing it) ends the Undo: the reset is sent rather than left half done.
  useEffect(() => {
    const onLeave = () => { if (document.visibilityState === 'hidden') commitReset() }
    document.addEventListener('visibilitychange', onLeave)
    window.addEventListener('pagehide', commitReset)
    return () => {
      document.removeEventListener('visibilitychange', onLeave)
      window.removeEventListener('pagehide', commitReset)
    }
  }, [commitReset])

  const restoreLibraryBackup = useCallback(() => {
    const raw = localStorage.getItem(LIBRARY_BACKUP_KEY)
    if (raw) updateLibrary((lib) => withBackupAdded(lib, loadLibrary(raw), () => crypto.randomUUID()))
    discardLibraryBackup()
  }, [updateLibrary, discardLibraryBackup])

  // The Wishlist, always there, holding what decks are considering that isn't owned; and the
  // Unsorted pile, always there for cards not in a binder or deck. Not while "this browser already
  // has a library" is being asked — that library isn't the account's yet.
  useEffect(() => {
    if (mergePending.current) return
    if (withStandingCollections(library.collections, library.decks) === library.collections) return
    updateLibrary((lib) => {
      const collections = withStandingCollections(lib.collections, lib.decks)
      return collections === lib.collections ? lib : { ...lib, collections }
    })
  }, [library, updateLibrary, mergePrompt])

  const signIn = useCallback(async (email: string, password: string) => {
    startAccount(await auth.signIn(email, password))
  }, [startAccount])

  const signInWithToken = useCallback(async (tokenHash: string) => {
    startAccount(await auth.signInWithTokenHash(tokenHash))
  }, [startAccount])

  const signUp = useCallback(async (email: string, password: string) => {
    const acct = await auth.signUp(email, password)
    if (acct) startAccount(acct)
    return acct !== null
  }, [startAccount])

  const signOut = useCallback(async (force = false): Promise<{ unsynced: number }> => {
    const acct = accountRef.current
    if (acct && !force && !mergePending.current) {
      // Send everything first — signing out removes this browser's copy. A second pass picks up
      // anything the first had to merge with another device's edit.
      window.clearTimeout(syncTimer.current)
      await runSync()
      recordLocalEdits(libraryRef.current, acct.userId)
      if (Object.keys(loadCloudState().pending).length > 0) await runSync()
      recordLocalEdits(libraryRef.current, acct.userId)
      const unsynced = Object.keys(loadCloudState().pending).length
      if (unsynced > 0) return { unsynced }
    }
    await syncChain.current
    // auth.signOut ends the session at once and then tells the server; the library goes before that
    // request, so closing the tab while it's under way can't leave the account's decks behind.
    const loggingOut = auth.signOut()
    setSignedOut()
    clearRescue() // signed out on purpose, after the warning: nothing is kept
    setCloud(IDLE)
    setPasswordRecovery(false)
    await loggingOut
    return { unsynced: 0 }
  }, [runSync, setSignedOut])

  const syncNow = useCallback(() => runSync(), [runSync])

  const refresh = useCallback(async (): Promise<RefreshResult> => {
    if (!accountRef.current) return { kind: 'signed-out' }
    let result: RefreshResult = { kind: 'ok', pulled: 0, pushed: 0 }
    await runSync(false, (r) => { result = r })
    return result
  }, [runSync])

  const updatePassword = useCallback(async (password: string) => {
    await auth.updatePassword(password)
    setPasswordRecovery(false)
  }, [])

  // ---- Deck mutations ----

  const createDeck = useCallback(
    (name: string, gameMode: GameMode): Deck => {
      const deck: Deck = {
        id: crypto.randomUUID(), name, commander: null, partnerCommander: null, cards: [],
        gameMode, createdAt: Date.now(), tags: [], gameResults: [], ownership: DECK_OWNERSHIP_DEFAULT,
      }
      updateLibrary((lib) => ({ ...lib, decks: [...lib.decks, deck] }))
      countAction('deck_created')
      return deck
    },
    [updateLibrary],
  )

  const createDeckWithCards = useCallback(
    (name: string, cards: DeckCardEntry[], commander: DeckCardEntry | null = null, partnerCommander: DeckCardEntry | null = null, gameMode: GameMode = 'COMMANDER', ownership: DeckOwnership = DECK_OWNERSHIP_DEFAULT): Deck => {
      const deck: Deck = {
        // A new deck's copies aren't in any of this user's binders yet (a friend's deck, copied, names theirs).
        id: crypto.randomUUID(), name, commander, partnerCommander, cards: cards.map(({ binders: _binders, ...c }) => c),
        gameMode, createdAt: Date.now(), tags: [], gameResults: [], ownership,
      }
      updateLibrary((lib) => ({ ...lib, decks: [...lib.decks, deck] }))
      countAction('deck_created')
      return deck
    },
    [updateLibrary],
  )

  const deleteDeck = useCallback(
    (deckId: string, keepCards = false) => updateLibrary((lib) => {
      const deck = lib.decks.find((d) => d.id === deckId)
      // Its copies go back to the binders they're sorted into, the rest to No binder (returnCopies).
      const collections = keepCards && deck ? returnCopies(lib.collections, deck, null).collections : lib.collections
      // Said out loud, so the sync knows this is a deletion and not a library that went missing.
      return noteDeleted({ ...lib, decks: lib.decks.filter((d) => d.id !== deckId), collections }, [`deck:${deckId}`])
    }),
    [updateLibrary],
  )

  const mapDeck = useCallback(
    (lib: Library, deckId: string, fn: (d: Deck) => Deck): Library => ({
      ...lib,
      decks: lib.decks.map((d) => (d.id === deckId ? fn(d) : d)),
    }),
    [],
  )

  /** [lib] with [count] copies of [card] taken out of the Unsorted pile, if [deckId] holds real copies. */
  const outOfPile = useCallback((lib: Library, deckId: string, card: { id: string; name: string }, count: number): Library => {
    const deck = lib.decks.find((d) => d.id === deckId)
    if (!deck || !holdsOwnCopies(deck)) return lib
    return {
      ...lib,
      collections: lib.collections.map((c) => (c.id === UNSORTED_COLLECTION_ID ? { ...c, entries: takenFromUnsorted(c.entries, card.id, card.name, count).entries } : c)),
    }
  }, [])

  const addCardToDeck = useCallback(
    (deckId: string, card: ScryfallCard, quantity = 1, fromPile = true): string | null => {
      // Checked against the deck's currently-loaded state before writing — informational only,
      // the card is added either way (testing/sideboard scenarios are legitimate).
      const deck = library.decks.find((d) => d.id === deckId)
      const warning = deck ? duplicateWarning(deck, card, quantity) : null
      // Its price is known now, for the value before and after in the deck's history.
      knownCards.set(card.id, card)
      updateLibrary((lib) => {
        const next = mapDeck(lib, deckId, (d) => {
          const existing = d.cards.find((c) => c.scryfallId === card.id)
          const cards = existing
            ? d.cards.map((c) => (c.scryfallId === card.id ? { ...c, quantity: c.quantity + quantity } : c))
            : [...d.cards, entryFromCard(card, quantity)]
          return { ...d, cards }
        })
        return fromPile ? outOfPile(next, deckId, card, quantity) : next
      })
      return warning
    },
    [library, updateLibrary, mapDeck, outOfPile],
  )

  const addCardsToDeck = useCallback(
    (deckId: string, cards: ScryfallCard[], considering: boolean): number => {
      const deck = library.decks.find((d) => d.id === deckId)
      if (!deck) return 0
      const names = (list: DeckCardEntry[] = []) => new Set(list.map((c) => c.name.toLowerCase()))
      const inDeck = names(deck.cards)
      const inConsidering = names(deck.considering)
      const fresh = cards.filter((c, i) => {
        const n = c.name.toLowerCase()
        return !inDeck.has(n) && !(considering && inConsidering.has(n)) && cards.findIndex((o) => o.name.toLowerCase() === n) === i
      })
      if (fresh.length === 0) return 0
      updateLibrary((lib) => {
        const next = mapDeck(lib, deckId, (d) => (considering
          ? { ...d, considering: [...(d.considering ?? []), ...fresh.map((c) => entryFromCard(c, 1))] }
          : { ...d, cards: [...d.cards, ...fresh.map((c) => entryFromCard(c, 1))] }))
        // Going into the deck itself, the cards come out of the Unsorted pile (see addCardToDeck).
        return considering ? next : fresh.reduce((l, c) => outOfPile(l, deckId, c, 1), next)
      })
      return fresh.length
    },
    [library, updateLibrary, mapDeck, outOfPile],
  )

  const stopConsidering = useCallback(
    (deckId: string, scryfallId: string) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (d) => ({ ...d, considering: (d.considering ?? []).filter((c) => c.scryfallId !== scryfallId) })))
    },
    [updateLibrary, mapDeck],
  )

  const considerIntoDeck = useCallback(
    (deckId: string, scryfallId: string) => {
      updateLibrary((lib) => {
        const deck = lib.decks.find((d) => d.id === deckId)
        const entry = deck?.considering?.find((c) => c.scryfallId === scryfallId)
        if (!deck || !entry) return lib
        const next = mapDeck(lib, deckId, (d) => ({
          ...d,
          cards: d.cards.some((c) => c.scryfallId === scryfallId)
            ? d.cards.map((c) => (c.scryfallId === scryfallId ? { ...c, quantity: c.quantity + 1 } : c))
            : [...d.cards, { ...entry, quantity: 1 }],
          considering: (d.considering ?? []).filter((c) => c.scryfallId !== scryfallId),
        }))
        // Just like adding it by hand: a copy you own comes out of the Unsorted pile.
        return outOfPile(next, deckId, { id: entry.scryfallId, name: entry.name }, 1)
      })
    },
    [updateLibrary, mapDeck, outOfPile],
  )

  /**
   * [next] with the collection following a deck card's count going from what it was in [lib] to
   * [quantity]: copies added are loose ones out of the pile; real copies leaving go back to the binders
   * they're sorted into, the rest to No binder, each to the spot it came from (collection/binderFlows.ts
   * returnCopies). Only the deck page's own changes call this; the scanner's adds and moves between
   * binders and decks say for themselves where a card is.
   */
  const pileFollows = useCallback((lib: Library, next: Library, deckId: string, scryfallId: string, quantity: number): Library => {
    const deck = lib.decks.find((d) => d.id === deckId)
    const entry = deck?.cards.find((c) => c.scryfallId === scryfallId)
    if (!deck || !entry) return next
    if (quantity > entry.quantity) return outOfPile(next, deckId, { id: entry.scryfallId, name: entry.name }, quantity - entry.quantity)
    const r = returnCopies(next.collections, deck, withCardCount(deck, scryfallId, quantity))
    if (r.back.length === 0 && r.refs.size === 0) return next
    return { ...next, collections: r.collections, decks: next.decks.map((d) => (d.id === deckId ? applyReturned(d, r) : d)) }
  }, [outOfPile])

  const removeCardFromDeck = useCallback(
    (deckId: string, scryfallId: string) => {
      updateLibrary((lib) => pileFollows(lib,
        mapDeck(lib, deckId, (deck) => ({
          ...deck,
          cards: deck.cards.filter((c) => c.scryfallId !== scryfallId),
          commander: deck.commander?.scryfallId === scryfallId ? null : deck.commander,
          partnerCommander: deck.partnerCommander?.scryfallId === scryfallId ? null : deck.partnerCommander,
        })), deckId, scryfallId, 0),
      )
    },
    [updateLibrary, mapDeck, pileFollows],
  )

  const moveToConsidering = useCallback(
    (deckId: string, scryfallId: string) => {
      // The deck's real copies of it are loose again: back to the Unsorted pile, as removing it does.
      updateLibrary((lib) => pileFollows(lib, mapDeck(lib, deckId, (d) => movedToConsidering(d, scryfallId)), deckId, scryfallId, 0))
    },
    [updateLibrary, mapDeck, pileFollows],
  )

  const swapConsidered = useCallback(
    (deckId: string, outId: string, inId: string) => {
      updateLibrary((lib) => {
        const incoming = lib.decks.find((d) => d.id === deckId)?.considering?.find((c) => c.scryfallId === inId)
        const next = pileFollows(lib, mapDeck(lib, deckId, (d) => swappedConsidered(d, outId, inId)), deckId, outId, 0)
        return incoming ? outOfPile(next, deckId, { id: incoming.scryfallId, name: incoming.name }, incoming.quantity) : next
      })
    },
    [updateLibrary, mapDeck, pileFollows, outOfPile],
  )

  const importIntoDeck = useCallback(
    (deckId: string, cards: { card: ScryfallCard; quantity: number }[], considering: ScryfallCard[], sideboard: { card: ScryfallCard; quantity: number }[] = []) => {
      // One write for the whole list, as on the phone (DeckRepository.addEntries/addConsideringEntries/addSideboardEntries).
      updateLibrary((lib) => mapDeck(lib, deckId, (before) => {
        const d = sideboard.reduce((deck, { card, quantity }) => withSideboardCopies(deck, entryFromCard(card, quantity)), before)
        let deckCards = d.cards
        for (const { card, quantity } of cards) {
          deckCards = deckCards.some((c) => c.scryfallId === card.id)
            ? deckCards.map((c) => (c.scryfallId === card.id ? { ...c, quantity: c.quantity + quantity } : c))
            : [...deckCards, entryFromCard(card, quantity)]
        }
        let list = d.considering ?? []
        for (const card of considering) if (!list.some((c) => c.scryfallId === card.id)) list = [...list, entryFromCard(card, 1)]
        return { ...d, cards: deckCards, ...(considering.length > 0 ? { considering: list } : {}) }
      }))
    },
    [updateLibrary, mapDeck],
  )

  const addCardToSideboard = useCallback(
    (deckId: string, card: ScryfallCard, quantity = 1): string | null => {
      const deck = library.decks.find((d) => d.id === deckId)
      const warning = deck ? duplicateWarning(deck, card, quantity) : null
      updateLibrary((lib) => mapDeck(lib, deckId, (d) => withSideboardCopies(d, entryFromCard(card, quantity))))
      return warning
    },
    [library, updateLibrary, mapDeck],
  )

  const setSideboardQuantity = useCallback(
    (deckId: string, scryfallId: string, quantity: number) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (d) => withSideboardQuantity(d, scryfallId, quantity)))
    },
    [updateLibrary, mapDeck],
  )

  // The sideboard only lists a card, as Considering does (collection/binderFlows.ts toSideboard /
  // toMain): a card going to it sends its real copies back to their binders (the rest to No binder);
  // one coming back takes loose copies out of No binder, the rest to pull. The phone does the same.
  const moveToSideboard = useCallback(
    (deckId: string, scryfallId: string) => {
      updateLibrary((lib) => {
        const deck = lib.decks.find((d) => d.id === deckId)
        if (!deck) return lib
        const r = toSideboard(lib.collections, deck, scryfallId)
        return { ...lib, collections: r.collections, decks: lib.decks.map((d) => (d.id === deckId ? r.deck : d)) }
      })
    },
    [updateLibrary],
  )

  const moveToMain = useCallback(
    (deckId: string, scryfallId: string) => {
      updateLibrary((lib) => {
        const deck = lib.decks.find((d) => d.id === deckId)
        if (!deck) return lib
        const r = toMain(lib.collections, deck, scryfallId)
        return { ...lib, collections: r.collections, decks: lib.decks.map((d) => (d.id === deckId ? r.deck : d)) }
      })
    },
    [updateLibrary],
  )

  const setCardQuantity = useCallback(
    (deckId: string, scryfallId: string, quantity: number) => {
      updateLibrary((lib) => pileFollows(lib,
        mapDeck(lib, deckId, (deck) => {
          if (quantity <= 0) {
            return {
              ...deck,
              cards: deck.cards.filter((c) => c.scryfallId !== scryfallId),
              commander: deck.commander?.scryfallId === scryfallId ? null : deck.commander,
              partnerCommander: deck.partnerCommander?.scryfallId === scryfallId ? null : deck.partnerCommander,
            }
          }
          return { ...deck, cards: deck.cards.map((c) => (c.scryfallId === scryfallId ? { ...c, quantity } : c)) }
        }), deckId, scryfallId, Math.max(0, quantity)),
      )
    },
    [updateLibrary, mapDeck, pileFollows],
  )

  const changeDeckBinders = useCallback(
    (change: (deck: Deck) => Deck) => {
      updateLibrary((lib) => {
        const decks = lib.decks.map(change)
        return decks.every((d, i) => d === lib.decks[i]) ? lib : { ...lib, decks }
      })
    },
    [updateLibrary],
  )

  const setReplaceable = useCallback(
    (deckId: string, scryfallId: string, replaceable: boolean) => {
      updateLibrary((lib) =>
        mapDeck(lib, deckId, (deck) => ({
          ...deck,
          cards: deck.cards.map((c) => (c.scryfallId === scryfallId ? { ...c, replaceable } : c)),
        })),
      )
    },
    [updateLibrary, mapDeck],
  )

  const setCommander = useCallback(
    (deckId: string, entry: DeckCardEntry | null) => {
      updateLibrary((lib) =>
        mapDeck(lib, deckId, (deck) => {
          // Clearing the commander drops the partner too; setting a new one drops an existing
          // partner if the two can no longer pair (decks/pairing.ts).
          let partnerCommander = deck.partnerCommander
          if (entry === null) {
            partnerCommander = null
          } else if (partnerCommander !== null && !canPair(entry, partnerCommander)) {
            partnerCommander = null
          }
          return { ...deck, commander: entry, partnerCommander }
        }),
      )
    },
    [updateLibrary, mapDeck],
  )

  const setPartnerCommander = useCallback(
    (deckId: string, entry: DeckCardEntry | null) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (deck) => ({ ...deck, partnerCommander: entry })))
    },
    [updateLibrary, mapDeck],
  )

  const setGameMode = useCallback(
    (deckId: string, mode: GameMode) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (deck) => ({ ...deck, gameMode: mode })))
    },
    [updateLibrary, mapDeck],
  )

  const setDeckOwnership = useCallback(
    (deckId: string, ownership: DeckOwnership, keepCards = true) => {
      updateLibrary((lib) => {
        const before = lib.decks.find((d) => d.id === deckId)
        if (!before || before.ownership === ownership) return lib
        const next = mapDeck(lib, deckId, (deck) => ({ ...deck, ownership }))
        const after = next.decks.find((d) => d.id === deckId)!
        // Copies it no longer counts as owned go back to their binders (or out of the collection with
        // it); copies it now counts are loose ones, out of the Unsorted pile.
        const r = keepCards ? returnCopies(next.collections, before, after) : null
        let out: Library = r
          ? { ...next, collections: r.collections, decks: next.decks.map((d) => (d.id === deckId ? r.deck! : d)) }
          : { ...next, decks: next.decks.map((d) => (d.id === deckId ? tidiedRefs(d) : d)) }
        for (const e of after.cards) {
          const more = ownedCopies(after, e) - ownedCopies(before, e)
          if (more > 0) out = { ...out, collections: out.collections.map((c) => (c.id === UNSORTED_COLLECTION_ID ? { ...c, entries: takenFromUnsorted(c.entries, e.scryfallId, e.name, more).entries } : c)) }
        }
        return out
      })
    },
    [updateLibrary, mapDeck],
  )

  const setCardTags = useCallback(
    (scryfallId: string, tags: string[]) => {
      const tidy = tidyTags(tags)
      updateLibrary((lib) => ({
        // The note is set first, so taking a tag off isn't read back off the copies and restored.
        ...lib,
        userTags: ledgerWith(lib, scryfallId, tidy),
        decks: lib.decks.map((d) => deckWithTags(d, scryfallId, tidy)),
        collections: lib.collections.map((c) => collectionWithTags(c, scryfallId, tidy)),
      }))
    },
    [updateLibrary],
  )

  const setDeckTags = useCallback(
    (deckId: string, tags: string[]) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (deck) => ({ ...deck, tags })))
    },
    [updateLibrary, mapDeck],
  )

  const addGameResult = useCallback(
    (deckId: string, result: GameResult) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (deck) => ({ ...deck, gameResults: [...deck.gameResults, result] })))
    },
    [updateLibrary, mapDeck],
  )

  const removeGameResult = useCallback(
    (deckId: string, resultId: string) => {
      updateLibrary((lib) =>
        mapDeck(lib, deckId, (deck) => ({ ...deck, gameResults: deck.gameResults.filter((r) => r.id !== resultId) })),
      )
    },
    [updateLibrary, mapDeck],
  )

  // ---- Collection mutations ----

  const mapCollection = useCallback(
    (lib: Library, collectionId: string, fn: (c: Collection) => Collection): Library => ({
      ...lib,
      collections: lib.collections.map((c) => (c.id === collectionId ? fn(c) : c)),
    }),
    [],
  )

  const changeEntryPrinting = useCallback(
    (collectionId: string, oldScryfallId: string, card: ScryfallCard) => {
      updateLibrary((lib) => mapCollection(lib, collectionId, (c) => {
        const entries = withEntryPrinting(c.entries, oldScryfallId, card)
        return entries === c.entries ? c : { ...c, entries }
      }))
    },
    [updateLibrary, mapCollection],
  )

  const changeDeckPrinting = useCallback(
    (deckId: string, oldScryfallId: string, card: ScryfallCard) => {
      updateLibrary((lib) => mapDeck(lib, deckId, (d) => withDeckPrinting(d, oldScryfallId, card)))
    },
    [updateLibrary, mapDeck],
  )

  const changePrintingEverywhere = useCallback(
    (oldScryfallId: string, card: ScryfallCard) => {
      updateLibrary((lib) => ({
        ...lib,
        collections: lib.collections.map((c) => {
          const entries = withEntryPrinting(c.entries, oldScryfallId, card)
          return entries === c.entries ? c : { ...c, entries }
        }),
        decks: lib.decks.map((d) => withDeckPrinting(d, oldScryfallId, card)),
      }))
    },
    [updateLibrary],
  )

  const createCollection = useCallback(
    (name: string, type: CollectionType): Collection => {
      const collection: Collection = { id: crypto.randomUUID(), name, entries: [], createdAt: Date.now(), type }
      updateLibrary((lib) => ({ ...lib, collections: [...lib.collections, collection] }))
      return collection
    },
    [updateLibrary],
  )

  const deleteCollection = useCallback(
    // Never the Wishlist or the Unsorted pile, which are always there.
    (collectionId: string) => collectionId === WISHLIST_ID || collectionId === UNSORTED_COLLECTION_ID ? undefined :
      updateLibrary((lib) => noteDeleted({ ...lib, collections: lib.collections.filter((c) => c.id !== collectionId) }, [`collection:${collectionId}`])),
    [updateLibrary],
  )

  const addEntryToCollection = useCallback(
    (collectionId: string, card: ScryfallCard, quantity = 1, foilQuantity = 0) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => {
          const existing = collection.entries.find((e) => e.scryfallId === card.id)
          const entries = existing
            ? collection.entries.map((e) =>
                e.scryfallId === card.id
                  ? { ...e, quantity: e.quantity + quantity, foilQuantity: e.foilQuantity + foilQuantity }
                  : e,
              )
            : [
                ...collection.entries,
                {
                  scryfallId: card.id,
                  name: card.name,
                  imageUrl: displayImageUrl(card),
                  quantity,
                  foilQuantity,
                  backImageUrl: backImageUrl(card),
                  tags: cardTags(card),
                },
              ]
          return { ...collection, entries }
        }),
      )
    },
    [updateLibrary, mapCollection],
  )

  const removeEntryFromCollection = useCallback(
    (collectionId: string, scryfallId: string) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({
          ...collection,
          entries: collection.entries.filter((e) => e.scryfallId !== scryfallId),
        })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const importIntoCollection = useCallback(
    (collectionId: string, cards: { card: ScryfallCard; quantity: number; foilQuantity: number; condition?: string | null; language?: string | null }[]) => {
      updateLibrary((lib) =>
        mapCollection(withUnsorted(lib, collectionId), collectionId, (collection) => {
          let entries = collection.entries
          for (const { card, quantity, foilQuantity, condition, language } of cards) {
            const existing = entries.find((e) => e.scryfallId === card.id)
            // The copies' condition and language, when the list said (a CSV's columns).
            const added = withCopyDetails({
              scryfallId: card.id, name: card.name, imageUrl: displayImageUrl(card), quantity, foilQuantity,
              backImageUrl: backImageUrl(card), tags: cardTags(card),
            }, condition ?? null, language ?? null)
            entries = existing
              ? entries.map((e) => (e.scryfallId === card.id ? withCopiesOf(e, added) : e))
              : [...entries, added]
          }
          return { ...collection, entries }
        }),
      )
    },
    [updateLibrary, mapCollection],
  )

  const gatherIntoBinder = useCallback(
    (scryfallIds: string[], toId: string) =>
      updateLibrary((lib) => ({ ...lib, collections: gatherInto(lib.collections, toId, new Set(scryfallIds)) })),
    [updateLibrary],
  )

  const removeFromCollection = useCallback(
    (scryfallIds: string[]) =>
      updateLibrary((lib) => ({ ...lib, collections: removeEverywhere(lib.collections, new Set(scryfallIds)) })),
    [updateLibrary],
  )

  const swapInProxy = useCallback(
    (deckId: string, scryfallId: string) => updateLibrary((lib) => ({ ...lib, ...withSwapIn(lib.collections, lib.decks, deckId, scryfallId) })),
    [updateLibrary],
  )

  const sendFromBinder = useCallback(
    (deckId: string, collectionId: string, cards: { card: ScryfallCard; quantity: number }[]) => {
      // Their prices are known now, for the value before and after in the deck's history.
      for (const { card } of cards) knownCards.set(card.id, card)
      updateLibrary((lib) => {
        let deck = lib.decks.find((d) => d.id === deckId)
        if (!deck) return lib
        let collections = lib.collections
        for (const { card, quantity } of cards) {
          const out = sendToDeck(collections, deck, collectionId, card.id, quantity, entryFromCard(card, quantity))
          collections = out.collections
          deck = out.deck
        }
        const sent = deck
        return { ...lib, collections, decks: lib.decks.map((d) => (d.id === deckId ? sent : d)) }
      })
    },
    [updateLibrary],
  )

  const wantAgain = useCallback(
    (cardName: string) => updateLibrary((lib) => ({ ...lib, collections: withWishlistCardWantedAgain(lib.collections, cardName) })),
    [updateLibrary],
  )

  const addToWishlist = useCallback(
    (cards: WantedCard[]) => updateLibrary((lib) => ({ ...lib, collections: withWantedCards(lib.collections, cards) })),
    [updateLibrary],
  )

  const notInterested = useCallback(
    (cardName: string) => updateLibrary((lib) => ({ ...lib, collections: withoutWishlistCard(lib.collections, cardName) })),
    [updateLibrary],
  )

  const moveEntries = useCallback(
    (fromId: string, scryfallIds: string[], toId: string, { copy = false, count }: { copy?: boolean; count?: number } = {}) => {
      updateLibrary((lib) => {
        const ids = new Set(scryfallIds)
        const moving = (lib.collections.find((c) => c.id === fromId)?.entries.filter((e) => ids.has(e.scryfallId)) ?? [])
          .map((e) => {
            const moved = count === undefined ? e : { ...e, ...takeCopies(e, count) }
            if (e.places === undefined) return moved
            // Where the copies are kept goes with them; a copy made in the app has no place of its own.
            if (copy) { const { places: _none, ...rest } = moved; return rest }
            return { ...moved, places: splitPlaces(e, moved.quantity, moved.foilQuantity).going }
          })
          .filter((e) => e.quantity + e.foilQuantity > 0)
        if (moving.length === 0 || fromId === toId) return lib
        const taken = new Map(moving.map((e) => [e.scryfallId, e]))
        return {
          ...lib,
          collections: lib.collections.map((c) => {
            if (c.id === fromId) {
              if (copy) return c
              // What's left of each card once its copies are taken; a card with none left goes.
              const entries = c.entries.flatMap((e) => {
                const t = taken.get(e.scryfallId)
                if (!t) return [e]
                const left = { ...e, quantity: e.quantity - t.quantity, foilQuantity: e.foilQuantity - t.foilQuantity,
                  ...(e.places !== undefined ? { places: splitPlaces(e, t.quantity, t.foilQuantity).staying } : {}) }
                return left.quantity + left.foilQuantity > 0 ? [left] : []
              })
              return { ...c, entries }
            }
            if (c.id !== toId) return c
            let entries = c.entries
            for (const entry of moving) {
              const existing = entries.find((e) => e.scryfallId === entry.scryfallId)
              entries = existing
                ? entries.map((e) => (e.scryfallId === entry.scryfallId ? withCopiesOf(e, entry) : e))
                : [...entries, { ...entry }]
            }
            return { ...c, entries }
          }),
        }
      })
    },
    [updateLibrary],
  )

  const recordUndo = useCallback(
    (change: () => void): (() => void) | null => {
      adoptStoredLibrary()
      const before = libraryRef.current
      change()
      const done = changeBetween(before, libraryRef.current)
      return isNoChange(done) ? null : () => updateLibrary((lib) => undoChange(lib, done))
    },
    [adoptStoredLibrary, updateLibrary],
  )

  const removeEntriesFromCollection = useCallback(
    (collectionId: string, scryfallIds: string[]) => {
      const ids = new Set(scryfallIds)
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({ ...collection, entries: collection.entries.filter((e) => !ids.has(e.scryfallId)) })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const changeCollections = useCallback(
    (changes: CollectionChange[]): CollectionChange[] => {
      let short: CollectionChange[] = []
      updateLibrary((lib) => {
        const result = applyCollectionChanges(lib.collections, changes)
        short = result.short
        return { ...lib, collections: result.collections }
      })
      return short
    },
    [updateLibrary],
  )

  const changeStorage = useCallback(
    (change: (collections: Collection[]) => Collection[]) => {
      updateLibrary((lib) => {
        const collections = change(lib.collections)
        return collections === lib.collections ? lib : { ...lib, collections }
      })
    },
    [updateLibrary],
  )

  const changeDecksAndStorage = useCallback(
    (change: (collections: Collection[], decks: Deck[]) => { collections: Collection[]; decks: Deck[] }) => {
      updateLibrary((lib) => {
        const out = change(lib.collections, lib.decks)
        return out.collections === lib.collections && out.decks === lib.decks ? lib : { ...lib, collections: out.collections, decks: out.decks }
      })
    },
    [updateLibrary],
  )

  const setEntryPriceAlert = useCallback(
    (collectionId: string, scryfallId: string, usd: number | null, options?: { anyPrinting: boolean; foilOnly: boolean }) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({
          ...collection,
          entries: collection.entries.map((e) => (e.scryfallId === scryfallId ? withTarget(e, usd, options) : e)),
        })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const setEntryPriceAlerts = useCallback(
    (collectionId: string, targets: Map<string, number>, options: { anyPrinting: boolean; foilOnly: boolean }) => {
      if (targets.size === 0) return
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({
          ...collection,
          entries: collection.entries.map((e) => (targets.has(e.scryfallId) ? withTarget(e, targets.get(e.scryfallId)!, options) : e)),
        })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const setEntryPriceAlertAbove = useCallback(
    (collectionId: string, scryfallId: string, usd: number | null) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({
          ...collection,
          entries: collection.entries.map((e) => (e.scryfallId === scryfallId ? withOptional(e, 'priceAlertAbove', usd) : e)),
        })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const setEntryCopyDetails = useCallback(
    (collectionId: string, scryfallId: string, condition: string | null, language: string | null) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => ({
          ...collection,
          entries: collection.entries.map((e) => (e.scryfallId === scryfallId ? withCopyDetails(e, condition, language) : e)),
        })),
      )
    },
    [updateLibrary, mapCollection],
  )

  const setEntryQuantities = useCallback(
    (collectionId: string, scryfallId: string, quantity: number, foilQuantity: number) => {
      updateLibrary((lib) =>
        mapCollection(lib, collectionId, (collection) => {
          if (quantity <= 0 && foilQuantity <= 0) {
            return { ...collection, entries: collection.entries.filter((e) => e.scryfallId !== scryfallId) }
          }
          return {
            ...collection,
            entries: collection.entries.map((e) => (e.scryfallId === scryfallId ? { ...e, quantity, foilQuantity } : e)),
          }
        }),
      )
    },
    [updateLibrary, mapCollection],
  )

  const value = useMemo<SyncContextValue>(
    () => ({
      decks: library.decks,
      collections: library.collections,
      accountsAvailable: auth.supabaseConfigured,
      account,
      cloud,
      mergePrompt,
      resolveMerge,
      libraryBackup,
      restoreLibraryBackup,
      restoreBackup,
      resetCollection,
      pendingReset,
      undoReset,
      commitReset,
      discardLibraryBackup,
      passwordRecovery,
      dismissPasswordRecovery: () => setPasswordRecovery(false),
      linkNotice,
      dismissLinkNotice: () => setLinkNotice(null),
      storageFullNotice,
      dismissStorageFullNotice: () => setStorageFullNotice(false),
      signIn,
      signInWithToken,
      signUp,
      signOut,
      syncNow,
      refresh,
      resendConfirmation: auth.resendConfirmation,
      sendPasswordReset: auth.sendPasswordReset,
      updatePassword,
      createDeck,
      createDeckWithCards,
      deleteDeck,
      addCardToDeck,
      removeCardFromDeck,
      setCardQuantity,
      setReplaceable,
      changeDeckBinders,
      setCommander,
      setPartnerCommander,
      setGameMode,
      setDeckOwnership,
      setDeckTags,
      setCardTags,
      addGameResult,
      addCardsToDeck,
      stopConsidering,
      considerIntoDeck,
      moveToConsidering,
      swapConsidered,
      importIntoDeck,
      addCardToSideboard,
      setSideboardQuantity,
      moveToSideboard,
      moveToMain,
      removeGameResult,
      createCollection,
      deleteCollection,
      addEntryToCollection,
      removeEntryFromCollection,
      changeEntryPrinting,
      changeDeckPrinting,
      changePrintingEverywhere,
      setEntryQuantities,
      setEntryPriceAlert,
      setEntryPriceAlerts,
      setEntryPriceAlertAbove,
      setEntryCopyDetails,
      changeCollections,
      changeStorage,
      changeDecksAndStorage,
      importIntoCollection,
      moveEntries,
      recordUndo,
      gatherIntoBinder,
      removeFromCollection,
      notInterested,
      addToWishlist,
      wantAgain,
      swapInProxy,
      sendFromBinder,
      removeEntriesFromCollection,
    }),
    [
      library, account, cloud, mergePrompt, resolveMerge, libraryBackup, restoreLibraryBackup, restoreBackup, resetCollection, pendingReset, undoReset, commitReset, discardLibraryBackup, passwordRecovery, linkNotice, storageFullNotice, signIn, signUp, signOut,
      signInWithToken, syncNow, refresh, updatePassword, createDeck, createDeckWithCards, deleteDeck, addCardToDeck, removeCardFromDeck, setCardQuantity,
      setReplaceable, changeDeckBinders, setCommander, setPartnerCommander, setGameMode, setDeckOwnership, setDeckTags, setCardTags, addGameResult,
      addCardsToDeck, stopConsidering, considerIntoDeck, moveToConsidering, swapConsidered, importIntoDeck, addCardToSideboard, setSideboardQuantity, moveToSideboard, moveToMain, removeGameResult, createCollection, deleteCollection, addEntryToCollection, removeEntryFromCollection, changeEntryPrinting, changeDeckPrinting, changePrintingEverywhere, gatherIntoBinder, removeFromCollection, notInterested, addToWishlist, wantAgain, swapInProxy, sendFromBinder,
      setEntryQuantities, setEntryPriceAlert, setEntryPriceAlerts, setEntryPriceAlertAbove, setEntryCopyDetails, changeCollections, changeStorage, changeDecksAndStorage, importIntoCollection, moveEntries, recordUndo, removeEntriesFromCollection,
    ],
  )

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext)
  if (!ctx) throw new Error('useSync must be used within a SyncProvider')
  return ctx
}
