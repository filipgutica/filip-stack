// Calendar helpers shared by the nightly reader and the hub.
const pad = (value) => String(value).padStart(2, '0')

/** The local calendar date of a time, as YYYY-MM-DD. */
export const localDate = (time) => {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The local date `days` before a YYYY-MM-DD date. */
export const dateBefore = ({ date, days }) => {
  const [year, month, day] = date.split('-').map(Number)
  return localDate(new Date(year, month - 1, day - days, 12))
}

/** Local midnight at the start of a YYYY-MM-DD date, in milliseconds. */
export const dateStartMs = (date) => {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day).getTime()
}

/** The ISO week of a YYYY-MM-DD date, such as 2026-W49. */
export const isoWeek = (date) => {
  const [year, month, day] = date.split('-').map(Number)
  const time = new Date(Date.UTC(year, month - 1, day))
  const weekday = (time.getUTCDay() + 6) % 7
  time.setUTCDate(time.getUTCDate() - weekday + 3)
  const weekYear = time.getUTCFullYear()
  const firstThursday = new Date(Date.UTC(weekYear, 0, 4))
  const week = 1 + Math.round(((time - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
  return `${weekYear}-W${pad(week)}`
}
