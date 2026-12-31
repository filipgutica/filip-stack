import { quantity } from './page-parts'

type Status = 'candidate' | 'active' | 'superseded' | 'withdrawn' | 'archived'
export type Action = 'promote' | 'remove' | 'undo'
export type Memory = {
  id: string
  status: Status
  scope: 'shared' | 'project'
  project?: string
  /** Whether a change reaches every synced machine, waits for a checkout of the project, or stays on the hub machine. */
  reach: 'synced' | 'waiting' | 'local'
  subject: string
  learning: string
  examples: { kind: 'pattern' | 'antipattern'; language: string; code: string }[]
  relationship?: { kind: 'reinforces' | 'refines' | 'contradicts'; targetId: string }
  evidence: { summary: string; at: string; kind: string }[]
  learnedFrom: string
  /** Absent while the hub machine keeps no hook log. */
  shown?: { times: number; last?: string }
  confirmed: boolean
  underReview: boolean
  createdAt: string
  history: { to: Status; at: string; replacementId?: string }[]
  actions: { promote?: true; remove?: { returns: string[]; merge?: string }; undo?: object; blocked?: string }
}
export type List = { revision: number; asOf: string; shownSince?: string; memories: Memory[] }

export const views = { saved: 'Saved', review: 'To review', removed: 'Removed' } as const
export type View = keyof typeof views
export const viewIds = Object.keys(views) as View[]
export const viewOf = ({ status }: Memory): View => (status === 'candidate' ? 'review' : status === 'active' ? 'saved' : 'removed')
export const endings: Record<string, string> = { withdrawn: 'Removed', superseded: 'Replaced', archived: 'Archived' }
export const appliesTo = ({ scope, project }: Memory) => (scope === 'shared' ? 'Everywhere' : project!)
export const shownText = ({ times }: { times: number }) => (times ? quantity(times, 'time') : 'Not yet')

const narrow = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'narrow' })
const long = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
/** A time as its distance from the page's own time, or, with `full`, as a date. */
export const Age = ({ at, asOf, short = false, full = false }: { at: string; asOf: string; short?: boolean; full?: boolean }) => {
  const days = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(at)) / 86400000))
  const [count, unit] = days < 14 ? [days, 'day'] as const : days < 70 ? [Math.floor(days / 7), 'week'] as const : [Math.floor(days / 30), 'month'] as const
  const date = fullDate.format(new Date(at))
  return <time dateTime={at} title={date}>{full ? date : (short ? narrow : long).format(-count, unit)}</time>
}

const failures: Record<string, string> = {
  'stale-revision': 'The memories changed after you opened this page. Reload, then try again.',
  'not-allowed': 'The memories changed after you opened this page. Reload, then try again.',
  busy: 'Nothing changed. Field Guide is busy, so try again.',
  'older-plugin': 'Nothing changed. Update every Field Guide plugin copy on the hub machine first.',
  403: 'Nothing changed. This machine may not change memories.',
}
const unknownFailure = 'The change may not have been saved. Reload to check.'

/** Sends one change. The answer holds the new list, or an error in words. */
export const sendChange = async (body: { action: Action; id: string; revision: number }): Promise<{ error: string } | { status: Status; list: List | null }> => {
  try {
    // The default mode. `same-origin` mode sends a null origin under this page's referrer policy.
    const response = await fetch('/memories/change', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const answer = await response.json()
    return response.ok ? answer : { error: failures[answer.reason ?? response.status] ?? unknownFailure }
  } catch {
    return { error: unknownFailure }
  }
}
