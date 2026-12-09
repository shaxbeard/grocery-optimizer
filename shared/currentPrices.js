export const STORES = ['No Frills', 'Metro', 'Sobeys', 'FreshCo', 'Food Basics', 'Walmart']
export const MANUAL_ONLY_STORES = ['Metro', 'FreshCo']
export const SHOPPING_LOCATION = 'Toronto, Ontario, Canada'

const torontoDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: 'numeric', day: 'numeric',
})

export function priceWeek(date = new Date()) {
  const parts = Object.fromEntries(torontoDate.formatToParts(date).map(({ type, value }) => [type, value]))
  const day = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)))
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 3) % 7)
  return day.toISOString().slice(0, 10)
}
