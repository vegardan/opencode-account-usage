import type { Range } from "../src/schema"

const dayMs = 86_400_000
const localOffset = (at: number) => -new Date(at).getTimezoneOffset() * 60

export function localDay(at: number, offset = localOffset(at)) {
  return new Date(at + offset * 1_000).toISOString().slice(0, 10)
}

export function localTimestamp(at: number, offset = localOffset(at)) {
  const time = new Date(at + offset * 1_000).toISOString().slice(0, -1)
  const minutes = Math.floor(Math.abs(offset) / 60)
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0")
  const remainder = String(minutes % 60).padStart(2, "0")
  return `${time}${offset < 0 ? "-" : "+"}${hours}:${remainder}`
}

export function activityDays(
  range: Range, now: number, totals: { day: string; total: number }[], offset = localOffset(now),
) {
  const amount = { day: 2, week: 8, month: 31, all: 30 }[range]
  const today = Math.floor((now + offset * 1_000) / dayMs) * dayMs
  const lookup = new Map(totals.map(day => [day.day, day.total]))
  // Work in calendar dates after finding local today, so DST doesn't skip or repeat a date.
  return Array.from({ length: amount }, (_, index) => {
    const day = localDay(today - (amount - 1 - index) * dayMs, 0)
    return { day, total: lookup.get(day) ?? 0 }
  })
}
