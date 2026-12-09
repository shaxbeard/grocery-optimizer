import { useEffect, useRef, useState } from 'react'
import { MANUAL_ONLY_STORES, priceWeek, STORES } from '../../shared/currentPrices.js'
import { api, money } from './api'
import CategoryFilters from './CategoryFilters'

const overrideKey = (id, store) => `${id}:${store}`
const refreshDate = new Intl.DateTimeFormat('en-CA', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
})

function listingSize(title) {
  const sizes = new Set()
  const measures = /(?<![\w.,])(?:(\d+)\s*[x\u00d7]\s*)?(\d+(?:[.,]\d+)?)\s*(fl\.?\s*oz|kg|mg|g|lbs?|oz|ml|cl|l|litres?|liters?)\b/gi
  for (const [, count, amount, unit] of title.matchAll(measures)) {
    const normalizedUnit = unit.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ')
    const label = { ml: 'mL', cl: 'cL', l: 'L', lbs: 'lb' }[normalizedUnit] ??
      (normalizedUnit.startsWith('lit') ? 'L' : normalizedUnit)
    sizes.add(`${count ? `${count} x ` : ''}${amount.replace(',', '.')} ${label}`)
  }
  for (const [, count, packCount] of title.matchAll(/\b(?:(\d+)\s*-?\s*(?:count|ct|packs?|pieces|pcs)|pack of\s+(\d+))\b/gi)) {
    sizes.add(`${count ?? packCount} count`)
  }
  return sizes.size === 1 ? sizes.values().next().value : null
}

function PriceCell({ item, store, snapshot, override, onSave }) {
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const manualOnly = MANUAL_ONLY_STORES.includes(store)
  const offer = manualOnly ? null : snapshot?.offers[store]
  const size = !override && offer?.title ? listingSize(offer.title) : null
  const description = `${item.name} at ${store}`

  async function save(price) {
    setSaving(true)
    setError('')
    try {
      await onSave(item.id, store, price)
      setDraft(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <td>
      {override ? <strong>{money(override.price)}</strong> :
        offer ? <strong>{offer.link
          ? <a className="price-link" href={offer.link} target="_blank" rel="noreferrer" aria-label={`${money(offer.price)}: view listing for ${description} (opens in a new tab)`}>{money(offer.price)}</a>
          : money(offer.price)}</strong> :
          <span className="muted" title="No price available">-</span>}
      {size && <> <span className="muted">{size}</span></>}
      {draft === null && onSave && (
        <button type="button" className="link price-edit" title="Edit price" aria-label={`Edit price for ${description}`} onClick={() => {
          setDraft(override || offer ? (override ?? offer).price.toFixed(2) : '')
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 5z" />
          </svg>
        </button>
      )}
      {override && <div className="muted">Manual this week</div>}
      {draft !== null && (
        <form onSubmit={(e) => { e.preventDefault(); save(Number(draft)) }}>
          <input aria-label={`Manual price for ${description}`} type="number" min="0" step="0.01" required
            value={draft} disabled={saving} onChange={(e) => setDraft(e.target.value)} />
          <div>
            <button type="submit" className="link" disabled={saving}>Save</button>
            <button type="button" className="link" disabled={saving} onClick={() => { setDraft(null); setError('') }}>Cancel</button>
            {override && <button type="button" className="link" disabled={saving} onClick={() => save(null)}>Clear override</button>}
          </div>
        </form>
      )}
      {error && <div role="alert" className="error">{error}</div>}
    </td>
  )
}

export default function CurrentPrices({ items }) {
  const [category, setCategory] = useState('all')
  const [snapshots, setSnapshots] = useState(null)
  const [overrides, setOverrides] = useState(null)
  const [week, setWeek] = useState(priceWeek)
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const lifetime = useRef(null)
  const lastCheckedAt = Object.values(snapshots ?? {}).reduce((latest, { checkedAt }) => Math.max(latest, checkedAt), 0)
  const shown = category === 'all' ? items : items.filter((item) => item.category === category)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller.signal
    api.currentPrices().then((results) => {
      if (!controller.signal.aborted) setSnapshots(Object.fromEntries(results.map((row) => [row.itemId, row])))
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message)
    })
    api.currentPriceOverrides().then((results) => {
      if (!controller.signal.aborted) setOverrides(Object.fromEntries(results.map((row) => [overrideKey(row.itemId, row.store), row])))
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message)
    })
    const timer = setInterval(() => setWeek(priceWeek()), 1000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [])

  async function saveOverride(id, store, price) {
    const result = await api.setCurrentPriceOverride(id, store, price)
    setOverrides((previous) => ({ ...previous, [overrideKey(id, store)]: result }))
    setWeek(priceWeek())
  }

  async function refresh() {
    const signal = lifetime.current
    setError('')
    setRefreshing(true)
    let completed = 0
    let failures = 0
    let lastError = ''
    for (const item of items) {
      setProgress(`Checking ${completed + failures + 1} of ${items.length}: ${item.name}`)
      try {
        const result = await api.refreshCurrentPrices(item.id)
        if (signal.aborted) return
        setSnapshots((previous) => ({ ...previous, [item.id]: result }))
        completed++
      } catch (err) {
        if (signal.aborted) return
        failures++
        lastError = err.message
      }
    }
    setProgress(`Checked ${completed} of ${items.length} items.`)
    if (failures) setError(`${failures} item${failures === 1 ? '' : 's'} could not be checked. ${lastError}`)
    setRefreshing(false)
  }

  return (
    <>
      <h2>Current Prices</h2>
      <CategoryFilters value={category} onChange={setCategory} />
      <div className="filters">
        <button className="primary" onClick={refresh} disabled={!snapshots || !items.length || refreshing}>
          Refresh this week's prices
        </button>
        {lastCheckedAt > 0 && (
          <span className="muted">
            Last price check: <time dateTime={new Date(lastCheckedAt).toISOString()}>{refreshDate.format(lastCheckedAt)}</time> (Toronto time)
          </span>
        )}
        {progress && <span role="status">{progress}</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!items.length ? <p>Add items in Inventory to compare prices.</p> : (
        <div className="card inventory-table" role="region" aria-label="Current price comparison" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Item</th>
                {STORES.map((store) => <th key={store} scope="col">{store}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr><td colSpan={STORES.length + 1} className="muted">No items in this category.</td></tr>
              )}
              {shown.map((item) => {
                const snapshot = snapshots?.[item.id]
                return (
                  <tr key={item.id}>
                    <th scope="row">{item.name}</th>
                    {STORES.map((store) => {
                      const override = overrides?.[overrideKey(item.id, store)]
                      return <PriceCell key={store} item={item} store={store} snapshot={snapshot}
                        override={override?.week === week ? override : null} onSave={overrides ? saveOverride : null} />
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
