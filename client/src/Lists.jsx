import { useEffect, useState } from 'react'
import { api, money } from './api'

function ListCard({ list, items, busy, onDelete, onRemove, onToggle, onAdd }) {
  const [add, setAdd] = useState({ item_id: '', quantity: 1 })
  const estimate = list.items.reduce((sum, i) => sum + (i.best ? i.best.price * i.list_quantity : 0), 0)

  return (
    <section className="card" aria-labelledby={`list-${list.id}`}>
      <div className="list-head">
        <h2 id={`list-${list.id}`}>{list.name}</h2>
        <span className="muted">Estimated total: {money(estimate)}</span>
        <button type="button" className="link danger" disabled={busy} onClick={onDelete}>Delete list</button>
      </div>
      {list.items.length === 0 && <p className="muted">This list is empty.</p>}
      <ul className="checklist">
        {list.items.map((li) => (
          <li key={li.list_item_id} className={li.purchased ? 'done' : ''}>
            <label>
              <input type="checkbox" checked={li.purchased} disabled={busy} onChange={() => onToggle(li)} />
              {li.name} <span className="muted">x {li.list_quantity} {li.unit}</span>
            </label>
            <span className="muted">{li.best ? `${money(li.best.price)} at ${li.best.store}` : ''}</span>
            <button type="button" className="link" disabled={busy} aria-label={`Remove ${li.name} from list`} onClick={() => onRemove(li)}>
              remove
            </button>
          </li>
        ))}
      </ul>
      <form className="inline" onSubmit={(e) => {
        e.preventDefault()
        onAdd(Number(add.item_id), Number(add.quantity), () => setAdd({ item_id: '', quantity: 1 }))
      }}>
        <select aria-label="Item to add" value={add.item_id} onChange={(e) => setAdd({ ...add, item_id: e.target.value })} required>
          <option value="">Add an item...</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <input aria-label="Quantity" type="number" min="1" step="any" value={add.quantity} onChange={(e) => setAdd({ ...add, quantity: e.target.value })} />
        <button disabled={busy}>Add to list</button>
      </form>
    </section>
  )
}

export default function Lists({ items, refresh, waitForInventorySaves }) {
  const [lists, setLists] = useState([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    api.lists().then(setLists).catch((err) => setError(err.message)).finally(() => setBusy(false))
  }, [])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function updateList(updated) {
    setLists((all) => all.map((list) => list.id === updated.id ? updated : list))
  }

  return (
    <>
      <div className="card inline">
        <button className="primary" disabled={busy} onClick={() => run(async () => {
          await waitForInventorySaves()
          const { required, optional } = await api.generateLists()
          setLists((all) => [required, optional, ...all])
        })}>
          Generate from inventory
        </button>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              const created = await api.addList(name)
              setLists((all) => [created, ...all])
              setName('')
            })
          }}
        >
          <input aria-label="New list name" placeholder="New list name" value={name} onChange={(e) => setName(e.target.value)} required />
          <button disabled={busy}>Create list</button>
        </form>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {lists.map((list) => (
        <ListCard key={list.id} list={list} items={items} busy={busy}
          onDelete={() => run(async () => {
            await api.deleteList(list.id)
            setLists((all) => all.filter((saved) => saved.id !== list.id))
          })}
          onRemove={(li) => run(async () => {
            await api.deleteListItem(li.list_item_id)
            updateList({ ...list, items: list.items.filter((item) => item.list_item_id !== li.list_item_id) })
          })}
          onToggle={(li) => run(async () => {
            updateList(await api.setPurchased(li.list_item_id, !li.purchased))
            await refresh()
          })}
          onAdd={(id, quantity, reset) => run(async () => {
            updateList(await api.addListItem(list.id, id, quantity))
            reset()
          })}
        />
      ))}
    </>
  )
}
