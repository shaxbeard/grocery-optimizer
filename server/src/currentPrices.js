import { MANUAL_ONLY_STORES, priceWeek, SHOPPING_LOCATION, STORES } from '../../shared/currentPrices.js'

// Lowercase, strip accents, and reduce punctuation to spaces: "Voilà by Sobeys" -> "voila by sobeys".
const normalize = (text) => ` ${text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

// Matches "Walmart.ca", "nofrills.ca", "Voilà by Sobeys", but not "Metropolitan Market".
export function matchStore(source) {
  const text = normalize(source)
  return STORES.find((store) => {
    const name = normalize(store)
    return text.includes(name) || text.includes(` ${name.replaceAll(' ', '')} `)
  })
}

export function parsePrice(text) {
  if (/US\s*\$|USD/i.test(text)) return null
  const match = /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/.exec(text)
  return match ? Number(match[1].replaceAll(',', '')) : null
}

class ShoppingError extends Error {}

// One Google Shopping query per item; returns the cheapest listing for each tracked store.
async function searchPrices(apiKey, query) {
  const signal = AbortSignal.timeout(20_000)
  let response
  let data
  try {
    response = await fetch('https://google.serper.dev/shopping', {
      method: 'POST',
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: query, gl: 'ca', hl: 'en', location: SHOPPING_LOCATION }),
      redirect: 'error',
      signal,
    })
    data = await response.json()
  } catch {
    if (signal.aborted) throw new ShoppingError('Serper timed out')
    if (response) throw new ShoppingError(`Serper returned an unreadable response (HTTP ${response.status})`)
    throw new ShoppingError('Could not connect to Serper')
  }
  if (!response.ok) {
    const message = typeof data?.message === 'string' ? data.message : ''
    const reason = /credit|quota/i.test(message) ? 'reported a credit or quota problem'
      : response.status === 429 ? 'rate-limited the lookup'
        : response.status === 401 || response.status === 403 ? 'denied access; check SERPER_API_KEY'
          : 'rejected the lookup'
    throw new ShoppingError(`Serper ${reason} (HTTP ${response.status})`)
  }

  const offers = {}
  for (const listing of Array.isArray(data?.shopping) ? data.shopping : []) {
    if (typeof listing?.source !== 'string' || typeof listing.title !== 'string' || typeof listing.price !== 'string') continue
    const store = matchStore(listing.source)
    const price = parsePrice(listing.price)
    if (!store || MANUAL_ONLY_STORES.includes(store) || price === null) continue
    if (!offers[store] || price < offers[store].price) {
      const url = typeof listing.link === 'string' ? URL.parse(listing.link) : null
      const link = url?.protocol === 'https:' && !url.username && !url.password ? url.href : null
      offers[store] = { title: listing.title.slice(0, 300), price, ...(link && { link }) }
    }
  }
  return offers
}

export function installCurrentPrices(app, db, apiKey) {
  const read = db.prepare(
    `SELECT i.id, i.name, c.query, c.offers, c.checked_at
     FROM items i JOIN current_prices c ON c.item_id = i.id WHERE i.user_id = ?`
  )
  const get = db.prepare(
    `SELECT i.id, i.name, c.query, c.offers, c.checked_at
     FROM items i LEFT JOIN current_prices c ON c.item_id = i.id WHERE i.user_id = ? AND i.id = ?`
  )
  const save = db.prepare(
    `INSERT INTO current_prices (item_id, query, offers, checked_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET query = excluded.query, offers = excluded.offers, checked_at = excluded.checked_at`
  )
  const itemQuery = (item) => item.name.trim().slice(0, 160)
  const hasSnapshot = (item) => item.query === itemQuery(item)
  const snapshot = (item) => ({ itemId: item.id, offers: JSON.parse(item.offers), checkedAt: item.checked_at })
  const readOverrides = db.prepare(
    `SELECT p.item_id AS itemId, p.store, p.price, p.week
     FROM current_price_overrides p JOIN items i ON i.id = p.item_id WHERE i.user_id = ? AND p.week = ?`
  )
  const writeOverride = db.prepare(
    `INSERT INTO current_price_overrides (item_id, store, price, week) VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id, store) DO UPDATE SET price = excluded.price, week = excluded.week`
  )
  const deleteOverride = db.prepare('DELETE FROM current_price_overrides WHERE item_id = ? AND store = ?')
  let refreshing = false

  app.get('/api/current-prices', (req, res) => {
    res.json(read.all(req.userId).filter(hasSnapshot).map(snapshot))
  })

  app.get('/api/current-prices/overrides', (req, res) => {
    res.json(readOverrides.all(req.userId, priceWeek()))
  })

  app.put('/api/current-prices/:id/override', (req, res) => {
    const item = get.get(req.userId, req.params.id)
    if (!item) return res.status(404).json({ error: 'Item not found' })
    const { store, price } = req.body ?? {}
    if (!STORES.includes(store)) return res.status(400).json({ error: 'Unknown store' })
    if (price === null) {
      deleteOverride.run(item.id, store)
      return res.status(204).end()
    }
    if (typeof price !== 'number' || price < 0 || !Number.isSafeInteger(Math.round(price * 100)) || Number(price.toFixed(2)) !== price) {
      return res.status(400).json({ error: 'Enter a non-negative price with at most two decimal places' })
    }
    const week = priceWeek()
    writeOverride.run(item.id, store, price, week)
    res.json({ itemId: item.id, store, price, week })
  })

  app.post('/api/current-prices/:id/refresh', async (req, res) => {
    const item = get.get(req.userId, req.params.id)
    if (!item) return res.status(404).json({ error: 'Item not found' })
    if (!apiKey) return res.status(503).json({ error: 'Serper is not configured on the server' })
    if (hasSnapshot(item) && Date.now() - item.checked_at < 30_000) return res.json(snapshot(item))
    if (refreshing) return res.status(429).json({ error: 'A price lookup is already in progress. Try again shortly.' })

    const query = itemQuery(item)
    refreshing = true
    let offers
    try {
      offers = await searchPrices(apiKey, query)
    } catch (err) {
      if (!(err instanceof ShoppingError)) throw err
      console.warn(`Google Shopping lookup failed: ${err.message}`)
      return res.status(502).json({ error: `Google Shopping lookup failed: ${err.message}. Previous results were retained.` })
    } finally {
      refreshing = false
    }
    const current = get.get(req.userId, item.id)
    if (!current || itemQuery(current) !== query) return res.status(409).json({ error: 'Item was renamed during this lookup. Try again.' })
    const checkedAt = Date.now()
    save.run(item.id, query, JSON.stringify(offers), checkedAt)
    res.json({ itemId: item.id, offers, checkedAt })
  })
}
