import type { CSSProperties, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import './emptyState.css'

/** The painted pictures an empty state can show in the dark theme, one per kind of empty list.
 *  The same pictures as the Android app's EmptyArt (res/drawable-nodpi/empty_*.webp). */
const ART = import.meta.glob<string>('../assets/empty/*.webp', { eager: true, import: 'default' })
export type EmptyArt =
  | 'binder' | 'storage' | 'wishlist' | 'sorted' | 'lend' | 'search' | 'offline' | 'parcel'
  | 'graded' | 'value' | 'trophy' | 'deckbox' | 'letter' | 'noticeboard' | 'dice' | 'hourglass'
const artUrl = (name: EmptyArt) => ART[`../assets/empty/${name}.webp`]

/** One of an empty state's buttons: a route to open, or something to do. */
export interface EmptyAction {
  label: string
  icon?: string
  /** A route to open… */
  to?: string
  /** …or something to do. */
  onClick?: () => void
}

/**
 * What a list says when there's nothing in it yet: an icon, one plain sentence, and a button or two
 * for the obvious next step ("No decks yet" → Paste a list · Browse precons). The first action is
 * the main one. Every empty list in the app uses this, so they all look and read alike. Mirrors the
 * Android app's ui/common/EmptyPrompt.kt: with `art`, the dark theme shows a painted picture in
 * place of the icon (the light theme keeps the icon).
 */
export function EmptyState({ icon, art, text, actions = [], className = '', style }: {
  icon: string
  art?: EmptyArt
  text: ReactNode
  actions?: EmptyAction[]
  className?: string
  style?: CSSProperties
}) {
  const navigate = useNavigate()
  return (
    <div className={`empty-state${art ? ' has-art' : ''} ${className}`.trim()} style={style}>
      {art && <img className="empty-art" src={artUrl(art)} alt="" loading="lazy" decoding="async" />}
      <Icon name={icon} />
      <div className="empty-text">{text}</div>
      {actions.length > 0 && (
        <div className="empty-actions">
          {actions.slice(0, 2).map((a, i) => (
            <button
              key={a.label}
              type="button"
              className={`btn ${i === 0 ? 'gold' : 'line'}`}
              onClick={() => (a.onClick ? a.onClick() : a.to ? navigate(a.to) : undefined)}
            >
              {a.icon && <Icon name={a.icon} />}{a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
