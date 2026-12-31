import { Card, CardBody, CardHeader, CardTitle, InfoTip } from '@filipgutica/react-ui'
import { Gauge } from '@filipgutica/react-ui/charts'
import { hostNames, minResults, vitalsOf } from './efficiency'
import type { Efficiency } from './efficiency'
import { quantity } from './page-parts'

// One result short of all of them must not read as all of them, nor one as none.
const shareOf = (value: number) => value === 0 || value === 100 ? `${value}%` : value > 99.9 ? '>99.9%' : value < 0.1 ? '<0.1%' : `${value.toFixed(1)}%`

/** How the fleet's tool calls ended, as shares of all results. Nothing here says what a good share is. */
export const VitalsCard = ({ entries }: { entries: Efficiency[] }) => {
  const vitals = vitalsOf(entries)
  const partial = vitals.filter(({ days, countedDays }) => countedDays && countedDays < days)
  return <Card>
    <CardHeader>
      <div className="analytics-titled">
        <CardTitle asChild><h2>Tool results, all machines</h2></CardTitle>
        <InfoTip label="About tool results">
          <p>Shares of all tool results in this period, over every machine and model. A share needs {minResults} results.</p>
          <p>Harmless and unknown results are not errors. An unknown one has no recorded outcome, so it can hide an error. Claude and Codex record results differently, so do not compare the two.</p>
        </InfoTip>
      </div>
    </CardHeader>
    <CardBody className="analytics-breakdowns">
      {vitals.map(({ host, known, clean }) => <section key={host} className="analytics-machines" aria-labelledby={`vitals-${host}`}>
        <h3 id={`vitals-${host}`}>{hostNames[host]} · {known.amount === null ? known.reason : quantity(known.of, 'result')}</h3>
        <div className="analytics-gauges">
          <Gauge label="Outcome known" value={known.amount} max={100} formatValue={shareOf} />
          <Gauge label="No recorded error" value={clean.amount} max={100} formatValue={shareOf} />
        </div>
      </section>)}
      {partial.length > 0 && <p className="analytics-meta">Counted on {new Intl.ListFormat(undefined).format(partial.map(({ host, days, countedDays }) => `${countedDays} of ${quantity(days, `${hostNames[host]} machine day`)}`))}. The others are missing, not zero.</p>}
    </CardBody>
  </Card>
}
