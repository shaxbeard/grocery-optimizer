import { useEffect, useRef, useState } from 'react'
import { STORES } from '../../shared/currentPrices.js'
import { api, money } from './api'

export default function CurrentPrices({ items }) {
  const [snapshots, setSnapshots] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller.signal
    api.currentPrices().then((results) => {
      if (!controller.signal.aborted) setSnapshots(Object.fromEntries(results.map((row) => [row.itemId, row])))
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message)
    })
    return () => controller.abort()
  }, [])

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
      <p>Google Shopping listings for Toronto, Ontario. Prices are in CAD and may not match your local branch.</p>
      <p className="muted">Refreshing sends item names to Serper and uses one search per item.</p>
      <div className="filters">
        <button className="primary" onClick={refresh} disabled={!snapshots || !items.length || refreshing}>
          Refresh All Prices
        </button>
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
              {items.map((item) => {
                const snapshot = snapshots?.[item.id]
                return (
                  <tr key={item.id}>
                    <th scope="row">
                      {item.name}
                      {snapshot && <div>Checked {new Date(snapshot.checkedAt).toLocaleString()}</div>}
                    </th>
                    {STORES.map((store) => {
                      const offer = snapshot?.offers[store]
                      return (
                        <td key={store}>
                          {offer ? <><strong>{money(offer.price)}</strong><div className="muted">{offer.title}</div></> : (
                            <span className="muted">{snapshot ? 'No match' : 'Not checked'}</span>
                          )}
                        </td>
                      )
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
