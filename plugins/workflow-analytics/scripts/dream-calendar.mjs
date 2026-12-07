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

/** Each date from `from` to `to`, inclusive: at most 180 dates, oldest first. */
export const datesBetween = ({ from, to }) => {
  const valid = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && dateBefore({ date: value, days: 0 }) === value
  if (!valid(from) || !valid(to) || from > to) throw new Error('--from and --to must be YYYY-MM-DD dates, oldest first')
  const dates = [from]
  while (dates.at(-1) < to && dates.length <= 180) dates.push(dateBefore({ date: dates.at(-1), days: -1 }))
  if (dates.length > 180) throw new Error('--from and --to may span at most 180 dates')
  return dates
}
