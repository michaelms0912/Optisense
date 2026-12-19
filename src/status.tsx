import { Check, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react'
import type { Status } from './library'

/** A small sign of whether changes have reached the account. */
export function StatusIcon({ status }: { status: Status }) {
  if (status === 'saved') return <Check size={15} className="lime" aria-label="Saved" />
  if (status === 'syncing') return <RefreshCw size={14} className="spin" aria-label="Saving" />
  if (status === 'offline') return <CloudOff size={15} aria-label="Offline" />
  return <TriangleAlert size={15} className="alert" aria-label="Not saved" />
}
