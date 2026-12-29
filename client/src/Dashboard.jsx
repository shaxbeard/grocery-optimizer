import { Fragment, useRef, useState } from 'react'
import { PACKAGE_UNITS } from '../../shared/packageUnits.js'
import { api, CATEGORIES, money } from './api'
import CategoryFilters from './CategoryFilters'
import DealChecker from './DealChecker'

function UnitPrice({ price, item }) {
  if (item.package_amount == null) return null
  const { rateAmount, rateLabel } = PACKAGE_UNITS[item.package_unit]
  const rate = price / (item.package_amount / rateAmount)
  return <span className="muted">{Number.isFinite(rate) ? `${money(rate)} ${rateLabel}` : 'Unit price out of range'}</span>
}

function PriceTypeSelect({ label, value, onChange }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="regular">Regular price</option>
      <option value="sale">Sale price</option>
    </select>
  )
}

function Prices({ item, refresh }) {
  const [store, setStore] = useState('')
  const [price, setPrice] = useState('')
  const [priceType, setPriceType] = useState('regular')
  const [error, setError] = useState('')

  async function savePrice(store, price, priceType) {
    setError('')
    try {
      await api.setPrice(item.id, store, price, priceType)
    } catch (err) {
      setError(err.message)
      return false
    }
    refresh()
    return true
  }

  async function save(e) {
    e.preventDefault()
    if (!await savePrice(store, Number(price), priceType)) return
    setStore('')
    setPrice('')
    setPriceType('regular')
  }

  return (
    <div className="prices">
      <strong>Store prices</strong>
      {item.prices.map((p) => (
        <div key={p.id} className="price-row">
          <span>{p.store}</span>
          <strong>{money(p.price)}</strong>
          <PriceTypeSelect label={`${p.store} price type`} value={p.price_type} onChange={(type) => savePrice(p.store, p.price, type)} />
          <UnitPrice price={p.price} item={item} />
          <button className="link" aria-label={`Remove ${p.store} price`} onClick={() => api.deletePrice(p.id).then(refresh)}>
            remove
          </button>
        </div>
      ))}
      <form onSubmit={save} className="inline">
        <input aria-label="Store" placeholder="Store" value={store} onChange={(e) => setStore(e.target.value)} required />
        <input
          aria-label="Price"
          type="number"
          step="0.01"
          min="0"
          placeholder="Price"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          required
        />
        <PriceTypeSelect label="Price type" value={priceType} onChange={setPriceType} />
        <button className="primary">Save price</button>
      </form>
      {error && <span role="alert" className="error">{error}</span>}
    </div>
  )
}

function NumberCell({ item, field, label = field, saveNumber }) {
  const [draft, setDraft] = useState(null)
  const submitted = useRef(null)

  async function save(edit, validate = true) {
    if (!edit || submitted.current === edit) return
    const value = Number(edit.text)
    if (edit.text === '' || !Number.isFinite(value) || value < 0) {
      if (validate) setDraft({ ...edit, error: 'Enter a number of 0 or greater.' })
      return
    }

    submitted.current = edit
    try {
      await saveNumber(item.id, field, value)
      setDraft((current) => current === edit ? null : current)
    } catch (err) {
      setDraft((current) => current === edit ? { ...current, error: err.message } : current)
    }
  }

  return (
    <>
      <input
        type="number"
        min="0"
        step="any"
        aria-label={`${item.name} ${label}`}
        aria-invalid={Boolean(draft?.error)}
        value={draft?.text ?? item[field] ?? ''}
        onChange={(e) => {
          const edit = { text: e.target.value }
          setDraft(edit)
          if (field === 'max_buy') save(edit, false)
        }}
        onBlur={() => save(draft)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {draft && draft === submitted.current && <span role="status" className="muted">Saving...</span>}
      {draft?.error && <span role="alert" className="error">{draft.error}</span>}
    </>
  )
}

function CostcoPriceCell({ item, refresh }) {
  const [error, setError] = useState('')
  const price = item.costco_price ?? ''

  async function save(e) {
    const value = e.target.value
    setError('')
    if (value === price) return
    try {
      await api.updateItem(item.id, { costco_price: value })
    } catch (err) {
      setError(err.message)
      return
    }
    refresh()
  }

  return (
    <td>
      <input
        type="text"
        className="costco-price"
        aria-label={`${item.name} Costco price`}
        maxLength={200}
        defaultValue={price}
        key={price}
        onBlur={save}
      />
      {error && <div role="alert" className="error">{error}</div>}
    </td>
  )
}

function PackageSizeInput({ size, onChange, form }) {
  return (
    <div className="inline">
      <label className="inline">
        Package size
        <input
          form={form}
          aria-label={form ? 'Edit package size' : 'Package size, optional'}
          className="package-size"
          placeholder="Optional"
          type="number"
          min={size.package_unit === 'count' ? '1' : '0'}
          step={size.package_unit === 'count' ? '1' : 'any'}
          value={size.package_amount}
          onChange={(e) => onChange({ ...size, package_amount: e.target.value })}
        />
      </label>
      <select
        form={form}
        aria-label={form ? 'Edit package unit' : 'Package unit'}
        value={size.package_unit}
        onChange={(e) => onChange({ ...size, package_unit: e.target.value })}
      >
        {Object.entries(PACKAGE_UNITS).map(([unit, { label }]) => <option key={unit} value={unit}>{label}</option>)}
      </select>
    </div>
  )
}

const packageAmount = (size) => size === '' ? null : Number(size)

export function ItemTools({ refresh }) {
  const [adding, setAdding] = useState(false)
  const [checking, setChecking] = useState(false)

  return (
    <>
      <div className="card inline">
        <button type="button" className="primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add new item</button>
        <button type="button" aria-expanded={checking} onClick={() => setChecking(!checking)}>Deal Checker</button>
      </div>
      {checking && <DealChecker />}
      {adding && <AddItemForm refresh={refresh} />}
    </>
  )
}

function AddItemForm({ refresh }) {
  const [form, setForm] = useState({ name: '', category: 'produce', package_amount: '', package_unit: 'g' })
  const [price, setPrice] = useState('')
  const [store, setStore] = useState('')
  const [priceType, setPriceType] = useState('regular')
  const [error, setError] = useState('')
  const hasPrice = price !== ''

  async function add(e) {
    e.preventDefault()
    setError('')
    try {
      const item = { ...form, package_amount: packageAmount(form.package_amount) }
      if (hasPrice) item.initial_price = { store: store.trim(), price: Number(price), price_type: priceType }
      await api.addItem(item)
    } catch (err) {
      setError(err.message)
      return
    }
    setForm({ ...form, name: '', package_amount: '', package_unit: 'g' })
    setPrice('')
    setStore('')
    setPriceType('regular')
    refresh()
  }

  return (
    <form className="card inline" onSubmit={add}>
      <input aria-label="New item name" placeholder="New item" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
      <select aria-label="New item category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
        {CATEGORIES.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <PackageSizeInput size={form} onChange={setForm} />
      <input
        aria-label="Package price (optional)"
        placeholder="Package price (optional)"
        type="number"
        min="0"
        step="0.01"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
      />
      <input
        aria-label="Store (required with price)"
        placeholder="Store (required with price)"
        value={store}
        onChange={(e) => setStore(e.target.value)}
        required={hasPrice}
      />
      <PriceTypeSelect label="New item price type" value={priceType} onChange={setPriceType} />
      <button className="primary">Add item</button>
      {error && <span role="alert" className="error">{error}</span>}
    </form>
  )
}

function EditCells({ item, refresh, onDone }) {
  const [form, setForm] = useState({ name: item.name, category: item.category, package_amount: item.package_amount ?? '', package_unit: item.package_unit ?? 'g' })
  const [error, setError] = useState('')
  const id = `edit-${item.id}`

  async function save(e) {
    e.preventDefault()
    setError('')
    try {
      await api.updateItem(item.id, { ...form, package_amount: packageAmount(form.package_amount) })
    } catch (err) {
      setError(err.message)
      return
    }
    onDone()
    refresh()
  }

  return (
    <>
      <td>
        <input form={id} aria-label="Edit name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
      </td>
      <td>
        <select form={id} aria-label="Edit category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <form id={id} onSubmit={save} />
      </td>
      <td colSpan={5}>
        <PackageSizeInput form={id} size={form} onChange={setForm} />
        {error && <div role="alert" className="error">{error}</div>}
      </td>
      <CostcoPriceCell item={item} refresh={refresh} />
      <td>
        <button form={id} className="link">Save item</button>
        <button type="button" className="link" onClick={onDone}>Cancel</button>
      </td>
    </>
  )
}

export default function Dashboard({ items, refresh, saveNumber }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState(null)
  const [weeklyOnly, setWeeklyOnly] = useState(false)
  const [priceFilter, setPriceFilter] = useState('all')

  const query = search.trim().toLowerCase()
  const shown = items.filter((item) =>
    (filter === 'all' || item.category === filter) &&
    (!weeklyOnly || item.weekly) &&
    (priceFilter === 'all' || item.best?.price_type === priceFilter) &&
    item.name.toLowerCase().includes(query)
  )

  return (
    <>
      <div className="filters">
        <label className="inline">
          Search items
          <input type="search" placeholder="Item name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      <CategoryFilters value={filter} onChange={setFilter} />
      <div className="filters" role="group" aria-label="View">
        <button className={weeklyOnly ? 'chip' : 'chip active'} onClick={() => setWeeklyOnly(false)}>
          all items
        </button>
        <button className={weeklyOnly ? 'chip active' : 'chip'} onClick={() => setWeeklyOnly(true)}>
          weekly purchases
        </button>
        <label className="inline">
          Price type filter
          <select value={priceFilter} onChange={(e) => setPriceFilter(e.target.value)}>
            <option value="all">All prices</option>
            <option value="sale">Sale prices</option>
            <option value="regular">Regular prices</option>
          </select>
        </label>
      </div>

      <ItemTools refresh={refresh} />

      <div className="card inventory-table" role="region" aria-label="Inventory table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Weekly</th>
              <th>Item</th>
              <th>Category</th>
              <th>Have</th>
              <th>Need</th>
              <th>Per week</th>
              <th>Max buy</th>
              <th>Best price</th>
              <th>Costco</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={10} className="muted">No items match your filters.</td></tr>
            )}
            {shown.map((item) => (
              <Fragment key={item.id}>
                <tr className={item.quantity < item.target ? 'low' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${item.name} weekly`}
                      checked={Boolean(item.weekly)}
                      onChange={(e) => api.updateItem(item.id, { weekly: e.target.checked }).then(refresh)}
                    />
                  </td>
                  {editing === item.id ? (
                    <EditCells item={item} refresh={refresh} onDone={() => setEditing(null)} />
                  ) : (
                    <>
                  <td>
                    {item.name}
                    {item.package_amount != null && (
                      <div className="muted">
                        {item.package_unit === 'count'
                          ? `${item.package_amount}-pack`
                          : `${item.package_amount} ${item.package_unit}`}
                      </div>
                    )}
                  </td>
                  <td className="muted">{item.category}</td>
                  <td><NumberCell item={item} field="quantity" saveNumber={saveNumber} /></td>
                  <td><NumberCell item={item} field="target" saveNumber={saveNumber} /></td>
                  <td><NumberCell item={item} field="per_week" label="per week" saveNumber={saveNumber} /></td>
                  <td><NumberCell item={item} field="max_buy" label="max buy" saveNumber={saveNumber} /></td>
                  <td>
                    {item.best ? (
                      <>
                        {`${money(item.best.price)} at ${item.best.store}`}
                        <div className="muted">{item.best.price_type === 'sale' ? 'Sale price' : 'Regular price'}</div>
                        {item.package_amount != null && (
                          <div><UnitPrice price={item.best.price} item={item} /></div>
                        )}
                      </>
                    ) : <span className="muted">-</span>}
                  </td>
                  <CostcoPriceCell item={item} refresh={refresh} />
                  <td>
                    <button className="link" onClick={() => setEditing(item.id)}>Edit</button>
                    <button className="link danger" onClick={() => api.deleteItem(item.id).then(refresh)}>Delete</button>
                  </td>
                    </>
                  )}
                </tr>
                {editing === item.id && (
                  <tr>
                    <td colSpan={10}>
                      <Prices item={item} refresh={refresh} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
