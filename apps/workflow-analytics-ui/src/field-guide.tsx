import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import { HubTable, Timestamp, machineName } from './page-parts'
import type { Names } from './page-parts'

type Machine = { label: string; syncAt: string | null; revision: number | null; highest: boolean }
type Week = { week: string; captures: number; shown: number; notShown: number; unknown: number }
export type FieldGuideData = { names: Names; machines: Machine[]; weeks: Week[] }

const numeric = (label: string) => ({ label, numeric: true as const })

// What each machine reports about itself; `field-guide.mjs hub status` stays the receipt check.
export const FieldGuide = ({ data: { names, machines, weeks } }: { data: FieldGuideData }) => {
  const highest = machines.filter((machine) => machine.highest).length
  return <>
    <SectionHeader level={1} title="Field Guide">
      <StatusLine tone={highest === machines.length ? 'info' : 'warning'}>
        {machines.length
          ? `${highest} of ${machines.length} machines hold the highest revision they reported.`
          : 'No machine has sent Field Guide counts.'}
      </StatusLine>
    </SectionHeader>
    {machines.length > 0 && <>
      <HubTable title="Machines" columns={['Machine', 'Last sync', numeric('Revision'), 'Highest']}>
        {machines.map(({ label, syncAt, revision, highest }) => <TableRow key={label}>
          <TableCell>{machineName(names, label)}</TableCell>
          <TableCell>{syncAt ? <Timestamp at={syncAt} /> : '—'}</TableCell>
          <TableCell numeric>{revision ?? '—'}</TableCell>
          <TableCell>{highest ? 'Yes' : 'No'}</TableCell>
        </TableRow>)}
      </HubTable>
      <HubTable title="Captures and misses by week" empty={weeks.length ? undefined : 'No nightly counts in the last eight weeks.'}
        columns={['Week', numeric('Captures'), numeric('Missed, shown'), numeric('Missed, not shown'), numeric('Missed, unknown')]}>
        {weeks.map(({ week, captures, shown, notShown, unknown }) => <TableRow key={week}>
          <TableCell>{week.slice(5)}</TableCell>
          <TableCell numeric>{captures}</TableCell>
          <TableCell numeric>{shown}</TableCell>
          <TableCell numeric>{notShown}</TableCell>
          <TableCell numeric>{unknown}</TableCell>
        </TableRow>)}
      </HubTable>
    </>}
  </>
}
