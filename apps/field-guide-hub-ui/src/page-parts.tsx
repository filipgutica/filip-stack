import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@filipgutica/ui-react/components/table'
import type { ReactNode } from 'react'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const Timestamp = ({ at }: { at: string }) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>

export const HubTable = ({ title, empty, columns, children }: {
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
