import '@filipgutica/design-system/fonts.css'
import '@filipgutica/design-system/tokens.css'
import '@filipgutica/ui-react/styles.css'
import './memory.css'
import { AppShell } from '@filipgutica/ui-react/components/app-shell'
import { Badge } from '@filipgutica/ui-react/components/badge'
import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@filipgutica/ui-react/components/table'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { dataVersion } from '../app-data.json'

type Machine = { label: string; syncedAt: string; revision: number | null; matched: boolean }
type Change = {
  id: number
  at: string
  kind: 'Added' | 'Restored' | 'Retired' | 'Trigger added'
  subject: string
  guidance: string | null
  machine: string
}
type Confirmation = { id: string; at: string; subject: string; guidance: string; machine: string | null; revoked: boolean }
type MemoryData = { dataVersion: number; revision: number; machines: Machine[]; changes: Change[]; confirmations: Confirmation[] }

const readPageData = (): MemoryData | null => {
  try {
    const text = document.getElementById('hub-page-data')?.textContent
    if (!text) return null
    const parsed: MemoryData = JSON.parse(text)
    return parsed?.dataVersion === dataVersion ? parsed : null
  } catch {
    return null
  }
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const Timestamp = ({ at }: { at: string }) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>

const MemoryTable = ({ title, empty, columns, children }: {
  title: string
  empty?: string
  columns: Array<string | { label: string; numeric: true }>
  children: ReactNode
}) => {
  const id = title.toLowerCase().replaceAll(' ', '-')
  return (
    <section className="memory-section" aria-labelledby={id}>
      <SectionHeader id={id} title={title} />
      {empty ? <p className="ui-meta">{empty}</p> : (
        <Table label={title}>
          <TableHeader>
            <TableRow>
              {columns.map((column) => typeof column === 'string'
                ? <TableHead key={column}>{column}</TableHead>
                : <TableHead key={column.label} numeric>{column.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>{children}</TableBody>
        </Table>
      )}
    </section>
  )
}

const Receipt = ({ machine, current }: { machine: Machine; current: number }) => {
  if (machine.revision === null) return <Badge>Pending</Badge>
  return <>{machine.revision}{!machine.matched && <Badge tone="warning">{machine.revision < current ? 'Behind' : 'Mismatch'}</Badge>}</>
}

const Memory = ({ data }: { data: MemoryData }) => {
  const { revision, machines, changes, confirmations } = data
  const matched = machines.filter(({ matched }) => matched).length
  const machineNoun = machines.length === 1 ? 'machine' : 'machines'
  const status = machines.length === 0
    ? 'Waiting for the first sync.'
    : `Revision ${revision} matches ${matched} of ${machines.length} ${machineNoun}.`
  const tone = machines.length === 0 ? 'info' : matched === machines.length ? 'success' : 'warning'
  return (
    <>
      <SectionHeader level={1} title="Memory"><StatusLine tone={tone}>{status}</StatusLine></SectionHeader>
      <MemoryTable title="Machines" empty={machines.length === 0 ? 'Machines appear after they sync.' : undefined}
        columns={['Machine', 'Last sync', { label: 'Receipt revision', numeric: true }]}>
        {machines.map((machine) => (
          <TableRow key={machine.label}>
            <TableCell>{machine.label}</TableCell>
            <TableCell><Timestamp at={machine.syncedAt} /></TableCell>
            <TableCell numeric><Receipt machine={machine} current={revision} /></TableCell>
          </TableRow>
        ))}
      </MemoryTable>
      <MemoryTable title="Recent changes" empty={changes.length === 0 ? 'No shared changes yet.' : undefined}
        columns={['When', 'Change', 'Subject', 'Guidance', 'From']}>
        {changes.map(({ id, at, kind, subject, guidance, machine }) => (
          <TableRow key={id}>
            <TableCell><Timestamp at={at} /></TableCell>
            <TableCell>{kind}</TableCell>
            <TableCell>{subject}</TableCell>
            <TableCell wrap>{guidance ?? '—'}</TableCell>
            <TableCell>{machine}</TableCell>
          </TableRow>
        ))}
      </MemoryTable>
      <MemoryTable title="Confirmations" empty={confirmations.length === 0 ? 'No shared confirmations yet.' : undefined}
        columns={['When', 'Subject', 'Guidance', 'Synced from']}>
        {confirmations.map(({ id, at, subject, guidance, machine, revoked }) => (
          <TableRow key={id}>
            <TableCell><Timestamp at={at} /></TableCell>
            <TableCell>{subject}</TableCell>
            <TableCell wrap>{guidance}{revoked && <Badge>Revoked</Badge>}</TableCell>
            <TableCell>{machine ?? '—'}</TableCell>
          </TableRow>
        ))}
      </MemoryTable>
    </>
  )
}

const data = readPageData()
const root = document.getElementById('root')
if (root) createRoot(root).render(
  <AppShell brand="Field Guide" brandHref="/memory" navLabel="Hub"
    links={[{ href: '/memory', label: 'Memory', current: true }]}>
    {data ? <Memory data={data} /> : (
      <SectionHeader level={1} title="Memory">
        <StatusLine tone="danger">Memory data is unavailable. Reload this page to try again.</StatusLine>
      </SectionHeader>
    )}
  </AppShell>,
)
