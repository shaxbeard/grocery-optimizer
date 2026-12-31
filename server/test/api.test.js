import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { openDb } from '../src/db.js'
import { claimLegacy } from '../src/claim-legacy.js'
import { priceWeek } from '../../shared/currentPrices.js'

function authenticated(app, db) {
  const username = randomBytes(8).toString('hex')
  const { lastInsertRowid: id } = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, '')
  const token = randomBytes(32).toString('hex')
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(createHash('sha256').update(token).digest('hex'), id, Date.now() + 60_000)
  const agent = request.agent(app)
    .set('Cookie', `grocery_session=${token}`)
    .set('X-Grocery-Request', '1')
  return { agent, username, id }
}

let api, app, db
beforeEach(() => {
  db = openDb(':memory:')
  app = createApp(db)
  api = authenticated(app, db).agent
})

const addItem = async (body = {}) =>
  (await api.post('/api/items').send({ name: 'Milk', category: 'fridge', quantity: 1, target: 3, ...body })).body

describe('current prices', () => {
  // Listing shapes captured from a live Serper Shopping response for "broccoli" in Toronto.
  const listings = [
    { title: 'Broccoli Crowns each', source: 'Walmart.ca', price: '$2.44', link: 'https://www.walmart.ca/en/ip/broccoli-crowns' },
    { title: 'Organic broccoli', source: 'Walmart.ca', price: '$4.93', link: 'https://www.walmart.ca/en/ip/organic-broccoli' },
    { title: 'Jardins Cousineau Broccoli Crown', source: 'foodbasics.ca', price: '$1.44', link: 'javascript:void(0)' },
    { title: 'Broccoli Florets', source: 'Voil\u00e0 by Sobeys', price: '$4.99' },
    { title: 'PC Broccoli', source: 'nofrills.ca', price: '$1,002.50' },
    { title: 'Broccoli', source: 'Metropolitan Market', price: '$1.00' },
    { title: 'Broccoli', source: 'Walmart.ca', price: 'US$1.00' },
    { title: 'Broccoli', source: 'Loblaws', price: '$1.99' },
    { title: 'Broccoli', source: 'Save-On-Foods', price: '$2.46' },
    { title: 'Broccoli', source: 'Metro', price: '$2.45' },
    { title: 'Broccoli', source: 'FreshCo', price: '$2.35' },
  ]

  it('makes one Toronto query per item and saves the cheapest listing per tracked store for its owner', async () => {
    const app = createApp(db, { serperApiKey: 'test-key-not-a-secret' })
    const owner = authenticated(app, db).agent
    const other = authenticated(app, db).agent
    const { body: item } = await owner.post('/api/items').send({
      name: 'Broccoli', package_amount: 1, package_unit: 'count', initial_price: { store: 'Market', price: 4 },
    })
    const url = `/api/current-prices/${item.id}/refresh`
    const shopping = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ shopping: listings }))
    try {
      expect((await other.post(url)).status).toBe(404)
      expect(shopping).not.toHaveBeenCalled()
      const refreshed = await owner.post(url)
      expect(refreshed.status).toBe(200)
      expect(refreshed.body).toEqual({
        itemId: item.id,
        checkedAt: expect.any(Number),
        offers: {
          Walmart: { title: 'Broccoli Crowns each', price: 2.44, link: 'https://www.walmart.ca/en/ip/broccoli-crowns' },
          'Food Basics': { title: 'Jardins Cousineau Broccoli Crown', price: 1.44 },
          Sobeys: { title: 'Broccoli Florets', price: 4.99 },
          'No Frills': { title: 'PC Broccoli', price: 1002.5 },
        },
      })
      expect(shopping).toHaveBeenCalledTimes(1)
      const [endpoint, options] = shopping.mock.calls[0]
      expect(endpoint).toBe('https://google.serper.dev/shopping')
      expect(options.headers['X-API-KEY']).toBe('test-key-not-a-secret')
      expect(JSON.parse(options.body)).toEqual({ q: 'Broccoli', gl: 'ca', hl: 'en', location: 'Toronto, Ontario, Canada' })
      expect((await other.get('/api/current-prices')).body).toEqual([])
      expect((await owner.get('/api/current-prices')).body).toEqual([refreshed.body])
      expect((await owner.get('/api/items')).body[0].best).toMatchObject({ store: 'Market', price: 4 })

      const overrideUrl = `/api/current-prices/${item.id}/override`
      expect((await owner.put(overrideUrl).send({ store: 'Walmart', price: 1.99 })).status).toBe(200)
      db.prepare('UPDATE current_prices SET checked_at = 0 WHERE item_id = ?').run(item.id)
      expect((await owner.post(url)).body.offers.Walmart.price).toBe(2.44)
      expect((await owner.get('/api/current-prices/overrides')).body).toEqual([
        { itemId: item.id, store: 'Walmart', price: 1.99, week: priceWeek() },
      ])

      db.prepare('UPDATE current_prices SET checked_at = 0 WHERE item_id = ?').run(item.id)
      shopping.mockImplementation(async () => Response.json({ message: 'Rate limit: internal provider details' }, { status: 429 }))
      const failed = await owner.post(url)
      expect(failed.status).toBe(502)
      expect(failed.body.error).toContain('Serper rate-limited the lookup (HTTP 429)')
      expect(failed.body.error).not.toContain('internal provider details')
      expect((await owner.get('/api/current-prices')).body).toEqual([{ ...refreshed.body, checkedAt: 0 }])
      await owner.put(`/api/items/${item.id}`).send({ name: 'Cauliflower' })
      expect((await owner.get('/api/current-prices')).body).toEqual([])
    } finally {
      shopping.mockRestore()
    }
  })

  it('reports a missing server key without making any lookup', async () => {
    const item = await addItem()
    expect((await api.post(`/api/current-prices/${item.id}/refresh`)).status).toBe(503)
    expect((await api.get('/api/current-prices')).body).toEqual([])
  })

  it('scopes overrides to the owner and expires them at the start of Thursday in Toronto', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-07-09T03:59:59Z'))
      const item = await addItem()
      const other = authenticated(app, db).agent
      const url = `/api/current-prices/${item.id}/override`
      const results = '/api/current-prices/overrides'
      const manual = { store: 'FreshCo', price: 2.49 }
      expect((await other.put(url).send(manual)).status).toBe(404)
      for (const patch of [{ ...manual, price: -1 }, { ...manual, price: 1.234 }, { ...manual, store: 'Unknown' }]) {
        expect((await api.put(url).send(patch)).status).toBe(400)
      }
      expect((await api.put(url).send(manual)).body).toEqual({ itemId: item.id, ...manual, week: '2026-07-02' })
      expect((await api.put(url).send({ store: 'Metro', price: 0 })).status).toBe(200)
      expect((await api.get(results)).body).toHaveLength(2)
      expect((await other.get(results)).body).toEqual([])
      expect((await api.put(url).send({ store: 'Metro', price: null })).status).toBe(204)
      expect((await api.get(results)).body).toHaveLength(1)
      vi.setSystemTime(new Date('2026-07-09T04:00:00Z'))
      expect((await api.get(results)).body).toEqual([])
    } finally {
      vi.useRealTimers()
    }
    expect(priceWeek(new Date('2026-12-10T04:59:59Z'))).toBe('2026-12-03')
    expect(priceWeek(new Date('2026-12-10T05:00:00Z'))).toBe('2026-12-10')
  })
})

describe('items', () => {
  it('creates and lists items', async () => {
    const created = await api.post('/api/items').send({ name: ' Apples ', category: 'produce' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Apples', quantity: 0, package_amount: null, prices: [], best: null })
    const list = await api.get('/api/items')
    expect(list.body).toHaveLength(1)
  })

  it('saves an optional initial price as a store price', async () => {
    const created = await api.post('/api/items').send({ name: 'Hummus', initial_price: { store: ' Aldi ', price: 0 } })
    expect(created.status).toBe(201)
    expect(created.body.best).toMatchObject({ store: 'Aldi', price: 0, price_type: 'regular' })
    expect((await api.get('/api/items')).body[0].prices).toEqual([created.body.best])
  })

  it('does not create an item when its initial price is invalid', async () => {
    for (const [initial_price, error] of [
      [{ store: ' ', price: 3.5 }, 'store is required'],
      [{ store: 'Aldi', price: -1 }, 'price must be a non-negative number'],
      [{ store: 'Aldi', price: 3.5, price_type: 'discount' }, 'price type must be regular or sale'],
    ]) {
      const res = await api.post('/api/items').send({ name: 'Hummus', initial_price })
      expect(res.status).toBe(400)
      expect(res.body.error).toBe(error)
    }
    expect((await api.get('/api/items')).body).toHaveLength(0)
  })

  it('filters by category', async () => {
    await addItem({ name: 'Milk' })
    await addItem({ name: 'Apples', category: 'produce' })
    const res = await api.get('/api/items?category=produce')
    expect(res.body.map((i) => i.name)).toEqual(['Apples'])
  })

  it('rejects invalid items', async () => {
    expect((await api.post('/api/items').send({ name: '  ' })).status).toBe(400)
    expect((await api.post('/api/items').send({ name: 'x', category: 'toys' })).status).toBe(400)
    expect((await api.post('/api/items').send({ name: 'x', quantity: -1 })).status).toBe(400)
  })

  it('marks items weekly with a per-week quantity', async () => {
    const item = await addItem()
    expect(item).toMatchObject({ weekly: 0, per_week: 0 })
    const updated = await api.put(`/api/items/${item.id}`).send({ weekly: true, per_week: 2 })
    expect(updated.body).toMatchObject({ name: 'Milk', weekly: 1, per_week: 2 })
    expect((await api.put(`/api/items/${item.id}`).send({ per_week: -1 })).status).toBe(400)
  })

  it('stores a max buy quantity', async () => {
    const item = await addItem()
    expect(item.max_buy).toBe(0)
    const updated = await api.put(`/api/items/${item.id}`).send({ max_buy: 12 })
    expect(updated.body.max_buy).toBe(12)
    expect((await api.put(`/api/items/${item.id}`).send({ max_buy: -1 })).status).toBe(400)
  })

  it('persists and clears Costco price text independently of store prices', async () => {
    const item = await addItem({ initial_price: { store: 'Market', price: 4 } })
    const url = `/api/items/${item.id}`
    expect(item.costco_price).toBe('')
    expect((await api.put(url).send({ costco_price: "$12.99 / 2-pack (member's price)" })).status).toBe(200)
    expect((await api.put(url).send({ quantity: 2 })).status).toBe(200)
    expect((await api.get('/api/items')).body[0]).toMatchObject({
      costco_price: "$12.99 / 2-pack (member's price)",
      best: { store: 'Market', price: 4 },
    })
    expect((await api.put(url).send({ costco_price: '' })).body.costco_price).toBe('')
  })

  it('rejects invalid Costco price text', async () => {
    const item = await addItem({ costco_price: '$6 per box' })
    for (const costco_price of [6, 'a'.repeat(201), 'first line\nsecond line']) {
      expect((await api.put(`/api/items/${item.id}`).send({ costco_price })).status).toBe(400)
    }
    expect((await api.get('/api/items')).body[0].costco_price).toBe('$6 per box')
  })

  it('persists package size and unit through partial edits and lets the size be cleared', async () => {
    const item = await addItem({ package_amount: 500, package_unit: 'mL' })
    expect(item).toMatchObject({ package_amount: 500, package_unit: 'mL' })
    const url = `/api/items/${item.id}`
    expect((await api.put(url).send({ quantity: 2 })).body).toMatchObject({ package_amount: 500, package_unit: 'mL' })
    expect((await api.put(url).send({ package_amount: 0.5, package_unit: 'L' })).status).toBe(200)
    expect((await api.get('/api/items')).body[0]).toMatchObject({ package_amount: 0.5, package_unit: 'L' })
    expect((await api.put(url).send({ package_amount: null })).body.package_amount).toBeNull()
  })

  it('rejects invalid sizes, unsupported units, and fractional counts', async () => {
    const item = await addItem({ name: 'Tissues', package_amount: 6, package_unit: 'count' })
    expect(item).toMatchObject({ package_amount: 6, package_unit: 'count' })
    for (const fields of [
      { package_amount: 0 }, { package_amount: -1 }, { package_amount: '500' }, { package_amount: true },
      { package_unit: 'oz' }, { package_amount: 2.5, package_unit: 'count' },
    ]) {
      expect((await api.post('/api/items').send({ name: 'Tissues', ...fields })).status).toBe(400)
      expect((await api.put(`/api/items/${item.id}`).send(fields)).status).toBe(400)
    }
    expect((await api.get('/api/items')).body[0]).toMatchObject({ package_amount: 6, package_unit: 'count' })
  })

  it('preserves existing gram values and store prices when opening a legacy database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'grocery-package-units-'))
    const path = join(dir, 'legacy.db')
    let db
    try {
      db = openDb(path)
      db.exec('ALTER TABLE items DROP COLUMN package_unit; ALTER TABLE items RENAME COLUMN package_amount TO package_grams; ALTER TABLE items DROP COLUMN user_id; ALTER TABLE lists DROP COLUMN user_id')
      db.exec('ALTER TABLE items DROP COLUMN costco_price')
      db.exec("INSERT INTO items (name, category, package_grams) VALUES ('Hummus', 'dairy', 500); INSERT INTO prices (item_id, store, price) VALUES (1, 'Market', 3.50)")
      db.exec('ALTER TABLE prices DROP COLUMN price_type')
      db.exec("INSERT INTO lists (name) VALUES ('Legacy list'); INSERT INTO list_items (list_id, item_id, purchased) VALUES (1, 1, 1)")
      db.close()
      db = openDb(path)
      const app = createApp(db)
      const owner = authenticated(app, db)
      const other = authenticated(app, db)
      expect((await owner.agent.get('/api/items')).body).toEqual([])
      expect((await other.agent.get('/api/lists')).body).toEqual([])
      expect(claimLegacy(db, owner.username)).toEqual({ items: 1, lists: 1 })
      expect(() => claimLegacy(db, other.username)).toThrow('No unassigned data remains')
      const { body } = await owner.agent.get('/api/items?category=fridge')
      expect(body).toHaveLength(1)
      expect(body[0]).toMatchObject({ name: 'Hummus', category: 'fridge', package_amount: 500, package_unit: 'g', costco_price: '', best: { store: 'Market', price: 3.5, price_type: 'regular' } })
      expect((await owner.agent.get('/api/lists/1')).body.items[0]).toMatchObject({ name: 'Hummus', purchased: true })
      expect((await other.agent.get('/api/items')).body).toEqual([])
    } finally {
      if (db?.open) db.close()
      rmSync(path, { force: true })
      rmdirSync(dir)
    }
  })

  describe('account isolation', () => {
    it('requires a session and scopes inventory, prices and lists to the signed-in account', async () => {
      const anonymous = request(app)
      expect((await anonymous.get('/api/items')).status).toBe(401)
      expect((await anonymous.post('/api/lists/from-inventory').set('X-Grocery-Request', '1')).status).toBe(401)

      const other = authenticated(app, db)
      const item = await addItem({ initial_price: { store: 'Market', price: 4 }, user_id: other.id })
      const { required: list } = (await api.post('/api/lists/from-inventory')).body
      const entry = list.items[0].list_item_id
      expect((await other.agent.get('/api/items?category=fridge')).body).toEqual([])
      expect((await other.agent.get('/api/lists')).body).toEqual([])
      expect((await other.agent.get(`/api/lists/${list.id}`)).status).toBe(404)
      expect((await other.agent.put(`/api/items/${item.id}`).send({ name: 'Other' })).status).toBe(404)
      expect((await other.agent.put(`/api/items/${item.id}/prices`).send({ store: 'Market', price: 1 })).status).toBe(404)
      const { required: otherList, optional: otherOptional } = (await other.agent.post('/api/lists/from-inventory')).body
      expect(otherList.items).toEqual([])
      expect(otherOptional.items).toEqual([])
      expect((await other.agent.post(`/api/lists/${otherList.id}/items`).send({ item_id: item.id })).status).toBe(400)
      expect((await other.agent.put(`/api/list-items/${entry}/purchased`).send({ purchased: true })).status).toBe(404)
      await other.agent.delete(`/api/list-items/${entry}`)
      await other.agent.delete(`/api/prices/${item.best.id}`)
      await other.agent.delete(`/api/lists/${list.id}`)
      await other.agent.delete(`/api/items/${item.id}`)
      expect((await api.get('/api/items')).body[0]).toMatchObject({ name: 'Milk', quantity: 1, best: { price: 4 } })
      expect((await api.get(`/api/lists/${list.id}`)).body.items[0]).toMatchObject({ purchased: false })
    })

    it('protects mutations and invalidates the session token at sign-out', async () => {
      const credentials = { username: 'local-user', password: randomBytes(20).toString('hex') }
      expect((await request(app).post('/api/auth/signup').send(credentials)).status).toBe(403)
      const signup = await request(app).post('/api/auth/signup').set('X-Grocery-Request', '1').send(credentials)
      expect(signup.status).toBe(201)
      expect(signup.body.user).toEqual({ id: expect.any(Number), username: credentials.username })
      expect(signup.headers['set-cookie'][0]).toContain('HttpOnly; SameSite=Strict')
      const cookie = signup.headers['set-cookie'][0].split(';')[0]
      expect((await request(app).get('/api/items').set('Cookie', cookie)).status).toBe(200)
      expect((await request(app).post('/api/auth/logout').set('Cookie', cookie).set('X-Grocery-Request', '1')).status).toBe(204)
      expect((await request(app).get('/api/items').set('Cookie', cookie)).status).toBe(401)
      expect((await request(app).post('/api/auth/login').set('X-Grocery-Request', '1').send({ ...credentials, password: 'not the password' })).status).toBe(401)
      expect((await request(app).post('/api/auth/login').set('X-Grocery-Request', '1').send(credentials)).status).toBe(200)
    })
  })

  it('updates partially and deletes', async () => {
    const item = await addItem()
    const updated = await api.put(`/api/items/${item.id}`).send({ quantity: 2 })
    expect(updated.body).toMatchObject({ name: 'Milk', quantity: 2, target: 3 })
    expect((await api.put('/api/items/999').send({ quantity: 2 })).status).toBe(404)
    expect((await api.put(`/api/items/${item.id}`).send({ quantity: 'a' })).status).toBe(400)
    expect((await api.delete(`/api/items/${item.id}`)).status).toBe(204)
    expect((await api.get('/api/items')).body).toHaveLength(0)
  })
})

describe('prices', () => {
  it('persists initial sale prices and changes their type without losing the amount or duplicating the store', async () => {
    const item = await addItem({ initial_price: { store: 'Market', price: 4, price_type: 'sale' } })
    expect(item.best).toMatchObject({ store: 'Market', price: 4, price_type: 'sale' })
    const url = `/api/items/${item.id}/prices`
    const updated = await api.put(url).send({ store: 'Market', price: 4, price_type: 'regular' })
    expect(updated.body.prices).toHaveLength(1)
    expect(updated.body.best).toMatchObject({ id: item.best.id, price: 4, price_type: 'regular' })
    await api.put(url).send({ store: 'Other', price: 3, price_type: 'sale' })
    expect((await api.get('/api/items')).body[0].best).toMatchObject({ store: 'Other', price: 3, price_type: 'sale' })
  })

  it('rejects invalid price types without changing a saved price', async () => {
    const item = await addItem({ initial_price: { store: 'Market', price: 4 } })
    for (const price_type of ['discount', null, 1]) {
      const res = await api.put(`/api/items/${item.id}/prices`).send({ store: 'Market', price: 2, price_type })
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('price type must be regular or sale')
    }
    expect((await api.get('/api/items')).body[0].best).toMatchObject({ price: 4, price_type: 'regular' })
  })

  it('upserts store prices and reports the best', async () => {
    const item = await addItem()
    await api.put(`/api/items/${item.id}/prices`).send({ store: 'Aldi', price: 3.5 })
    await api.put(`/api/items/${item.id}/prices`).send({ store: 'Costco', price: 2.9 })
    const res = await api.put(`/api/items/${item.id}/prices`).send({ store: 'Aldi', price: 2.5 })
    expect(res.body.prices).toHaveLength(2)
    expect(res.body.best).toMatchObject({ store: 'Aldi', price: 2.5 })
  })

  it('validates and deletes prices', async () => {
    const item = await addItem()
    expect((await api.put(`/api/items/${item.id}/prices`).send({ store: '', price: 1 })).status).toBe(400)
    expect((await api.put(`/api/items/${item.id}/prices`).send({ store: 'A', price: -1 })).status).toBe(400)
    expect((await api.put('/api/items/999/prices').send({ store: 'A', price: 1 })).status).toBe(404)
    const { body } = await api.put(`/api/items/${item.id}/prices`).send({ store: 'A', price: 1 })
    await api.delete(`/api/prices/${body.prices[0].id}`)
    expect((await api.get('/api/items')).body[0].prices).toHaveLength(0)
  })

  it('removes prices when the item is deleted', async () => {
    const item = await addItem()
    await api.put(`/api/items/${item.id}/prices`).send({ store: 'A', price: 1 })
    await api.delete(`/api/items/${item.id}`)
    const other = await addItem({ name: 'Eggs' })
    expect((await api.get('/api/items')).body.find((i) => i.id === other.id).prices).toEqual([])
  })
})

describe('shopping lists', () => {
  it('creates, fetches, lists and deletes lists', async () => {
    const created = await api.post('/api/lists').send({ name: 'Weekly' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Weekly', items: [] })
    expect((await api.post('/api/lists').send({ name: '' })).status).toBe(400)
    expect((await api.get('/api/lists')).body).toHaveLength(1)
    expect((await api.get('/api/lists/999')).status).toBe(404)
    await api.delete(`/api/lists/${created.body.id}`)
    expect((await api.get('/api/lists')).body).toHaveLength(0)
  })

  it('generates separate Needed Now and Stock Up if On Sale lists from the current inventory', async () => {
    await addItem({ name: 'Milk', quantity: 1, target: 3, max_buy: 4 })
    await addItem({ name: 'Rice', category: 'pantry', quantity: 5, target: 2, max_buy: 8 })
    await addItem({ name: 'Soap', category: 'household', quantity: 2, target: 3, max_buy: 2 })
    const { agent: other } = authenticated(app, db)
    await other.post('/api/items').send({ name: 'Other inventory', target: 2, max_buy: 4 })
    const res = await api.post('/api/lists/from-inventory')
    expect(res.status).toBe(201)
    const { required, optional } = res.body
    expect(required).toMatchObject({ name: expect.stringMatching(/^Needed Now \(\d{4}-\d{2}-\d{2}\)$/), items: [
      { name: 'Milk', list_quantity: 2, purchased: false },
      { name: 'Soap', list_quantity: 1, purchased: false },
    ] })
    expect(optional).toMatchObject({ name: expect.stringMatching(/^Stock Up if On Sale \(\d{4}-\d{2}-\d{2}\)$/), items: [
      { name: 'Milk', list_quantity: 3, purchased: false },
      { name: 'Rice', list_quantity: 3, purchased: false },
    ] })
    expect((await api.get('/api/lists')).body).toMatchObject([
      { id: required.id, name: required.name },
      { id: optional.id, name: optional.name },
    ])
    expect((await other.get(`/api/lists/${optional.id}`)).status).toBe(404)
  })

  it('saves a new pair each time even when both lists are empty', async () => {
    const first = (await api.post('/api/lists/from-inventory')).body
    const second = (await api.post('/api/lists/from-inventory')).body
    expect(second).toMatchObject({ required: { items: [] }, optional: { items: [] } })
    expect((await api.get('/api/lists')).body.map(({ id }) => id)).toEqual([
      second.required.id, second.optional.id, first.required.id, first.optional.id,
    ])
  })

  it('adds and removes list items', async () => {
    const item = await addItem()
    const list = (await api.post('/api/lists').send({ name: 'L' })).body
    const added = await api.post(`/api/lists/${list.id}/items`).send({ item_id: item.id, quantity: 4 })
    expect(added.body.items[0].list_quantity).toBe(4)
    expect((await api.post(`/api/lists/${list.id}/items`).send({ item_id: 999 })).status).toBe(400)
    expect((await api.post(`/api/lists/${list.id}/items`).send({ item_id: item.id, quantity: 0 })).status).toBe(400)
    expect((await api.post('/api/lists/999/items').send({ item_id: item.id })).status).toBe(404)
    await api.delete(`/api/list-items/${added.body.items[0].list_item_id}`)
    expect((await api.get(`/api/lists/${list.id}`)).body.items).toHaveLength(0)
  })

  it('updates inventory when marking purchased and reverts when unmarked', async () => {
    const item = await addItem({ quantity: 1, target: 3 })
    const { required: list } = (await api.post('/api/lists/from-inventory')).body
    const liId = list.items[0].list_item_id

    const bought = await api.put(`/api/list-items/${liId}/purchased`).send({ purchased: true })
    expect(bought.body.items[0]).toMatchObject({ purchased: true, quantity: 3 })
    await api.put(`/api/list-items/${liId}/purchased`).send({ purchased: true })
    expect((await api.get('/api/items')).body[0].quantity).toBe(3)

    await api.put(`/api/list-items/${liId}/purchased`).send({ purchased: false })
    expect((await api.get('/api/items')).body[0]).toMatchObject({ id: item.id, quantity: 1 })
    expect((await api.put('/api/list-items/999/purchased').send({ purchased: true })).status).toBe(404)
  })
})
