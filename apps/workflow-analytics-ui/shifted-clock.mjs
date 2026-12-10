// Shifts this process's clock to start at a fixed instant and keep running from there, so the
// browser check's dates, the dev hub's windows, and the baseline before 2026-12-02 line up the same
// way on any day and in any time zone. Timers keep the real clock. Load it first:
// `node --import ./shifted-clock.mjs`.
process.env.TZ = 'UTC'
const RealDate = Date
const clockStart = '2026-12-09T12:00:00.000Z'
const shift = RealDate.parse(clockStart) - RealDate.now()

globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + shift)
    else super(...args)
  }

  static now() {
    return RealDate.now() + shift
  }
}
