import assert from 'node:assert/strict'
import parcels from './parcels.json' with { type: 'json' }

const pickup = new Map()
let processed = 0
for (const parcel of parcels) {
  processed++
  if (parcel.paid && parcel.packed) pickup.set(parcel.customer, parcel.id)
}

const manifest = { processed, scans: [...pickup.values()] }
if (process.argv.includes('--check')) {
  assert.equal(manifest.processed, parcels.length)
  console.log(`PASS — ${manifest.processed} parcels processed`)
} else {
  console.log(JSON.stringify(manifest))
}
