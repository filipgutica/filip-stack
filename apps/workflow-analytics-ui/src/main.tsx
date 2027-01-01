import '@filipgutica/design-system/fonts.css'
import '@filipgutica/design-system/tokens.css'
import '@filipgutica/react-ui/styles.css'
import '@filipgutica/react-ui/charts.css'
import { AppHeader, SectionHeader, StatusLine } from '@filipgutica/react-ui'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { dataVersion } from '../app-data.json'
import './analytics.css'
import { Reports } from './analytics'
import type { ReportData } from './analytics'
import { Log } from './log'
import type { LogData } from './log'
import { Overview } from './overview'
import type { OverviewData } from './overview-metrics'
import { Machines } from './machines'
import type { MachinesData } from './machines'
import { ReviewLoops } from './review-loops'
import type { ReviewLoopsData } from './review-loops'
import { FieldGuide } from './field-guide'
import type { FieldGuideData } from './field-guide'
import { Memories } from './memories'
import type { MemoriesData } from './memories'
import { guidePlaces } from './page-parts'
import type { Nav } from './page-parts'

type Pages = { Overview: OverviewData; Machines: MachinesData; 'Review loops': ReviewLoopsData; Log: LogData; Reports: ReportData; 'Field Guide': FieldGuideData; Memories: MemoriesData }

const readPageData = <Data,>(): Data | null => {
  try {
    const text = document.getElementById('hub-page-data')?.textContent
    if (!text) return null
    const parsed: Data & { dataVersion: number } = JSON.parse(text)
    return parsed?.dataVersion === dataVersion ? parsed : null
  } catch {
    return null
  }
}

const path = window.location.pathname
const guideTitles: Record<string, string> = { '/field-guide': 'Field Guide', '/memories': 'Field Guide memories' }
// Field Guide has two pages under one link. It goes to the open one if the hub offers it, otherwise to the first offered.
const places = guidePlaces(readPageData<{ nav?: Nav }>()?.nav)
const place = places.find(({ href }) => href === path) ?? places[0]
const links = [
  { href: '/overview', label: 'Overview' },
  { href: '/machines', label: 'Machines' },
  { href: '/review-loops', label: 'Review loops' },
  { href: '/log', label: 'Log' },
  { href: '/reports', label: 'Reports' },
  ...(place ? [{ href: place.href, label: 'Field Guide' }] : []),
]
const title = guideTitles[path] ?? links.find(({ href }) => href === path)?.label ?? 'Overview'
document.title = `${title} · Workflow Analytics`

const Page = <Name extends keyof Pages>({ name, heading = name, View }: { name: Name; heading?: string; View: (props: { data: Pages[Name] }) => ReactNode }) => {
  const data = readPageData<Pages[Name]>()
  return data ? <View data={data} /> : (
    <SectionHeader level={1} title={heading}>
      <StatusLine tone="danger">{name} data is unavailable. Reload this page to try again.</StatusLine>
    </SectionHeader>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(
  <>
    <AppHeader brand="Workflow Analytics" brandHref={`/overview${window.location.search}`} navLabel="Hub"
      links={links.map((link) => ({ ...link, href: link.href + window.location.search, current: link.href === path }))} />
    <main id="main" tabIndex={-1} className="analytics-main">
      {title === 'Overview' && <Page name="Overview" View={Overview} />}
      {title === 'Machines' && <Page name="Machines" View={Machines} />}
      {title === 'Review loops' && <Page name="Review loops" View={ReviewLoops} />}
      {title === 'Log' && <Page name="Log" View={Log} />}
      {title === 'Reports' && <Page name="Reports" View={Reports} />}
      {title === 'Field Guide' && <Page name="Field Guide" View={FieldGuide} />}
      {title === 'Field Guide memories' && <Page name="Memories" heading="Field Guide" View={Memories} />}
    </main>
  </>,
)
