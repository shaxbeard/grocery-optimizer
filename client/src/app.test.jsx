import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import Dashboard from './Dashboard'
import Onboarding from './Onboarding'
import DealChecker from './DealChecker'
import { api } from './api'

vi.mock('./api', async (orig) => {
  const real = await orig()
  return { ...real, api: Object.fromEntries(Object.keys(real.api).map((k) => [k, vi.fn()])) }
})

const item = (o) => ({ id: 1, name: 'Milk', category: 'fridge', unit: '', quantity: 1, target: 3, prices: [], best: null, ...o })

beforeEach(() => vi.clearAllMocks())

describe('Adding items', () => {
  it.each([
    ['onboarding', Onboarding],
    ['inventory', Dashboard],
  ])('reveals the fields only after clicking Add new item in %s', async (_view, Component) => {
    render(<Component items={[item()]} refresh={vi.fn()} />)
    const checker = screen.getByRole('button', { name: 'Deal Checker', exact: true })
    expect(checker).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Deal price')).not.toBeInTheDocument()
    await userEvent.click(checker)
    expect(checker).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Deal price')).toBeVisible()
    expect(screen.queryByLabelText('New item name')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add item', exact: true })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add new item', exact: true }))
    expect(screen.getByLabelText('New item name')).toBeVisible()
    expect(screen.getByLabelText('New item category')).toBeVisible()
    expect(screen.getByLabelText('Package size, optional')).toBeVisible()
    expect(screen.getByLabelText('Package unit', { exact: true })).toBeVisible()
    expect(screen.getByLabelText('Package price (optional)')).toBeVisible()
    expect(screen.getByLabelText('Store (required with price)')).toBeVisible()
    await userEvent.click(checker)
    expect(screen.queryByLabelText('Deal price')).not.toBeInTheDocument()
    expect(screen.getByLabelText('New item name')).toBeVisible()
    expect(api.addItem).not.toHaveBeenCalled()
  })
})

describe('Deal Checker', () => {
  it.each([
    ['g', '500', '$0.80 / 100 g'],
    ['kg', '0.5', '$0.80 / 100 g'],
    ['mL', '250', '$1.60 / 100 mL'],
    ['L', '0.25', '$1.60 / 100 mL'],
    ['g', '300', '$1.33 / 100 g'],
    ['mL', '150', '$2.67 / 100 mL'],
    ['count', '8', '$0.50 each'],
  ])('calculates the live unit price for %s without saving', async (unit, quantity, expected) => {
    render(<DealChecker />)
    await userEvent.type(screen.getByLabelText('Deal price'), '4')
    await userEvent.selectOptions(screen.getByLabelText('Deal unit'), unit)
    await userEvent.type(screen.getByLabelText('Deal quantity'), quantity)
    expect(screen.getByRole('status')).toHaveTextContent(expected)
    await userEvent.clear(screen.getByLabelText('Deal price'))
    expect(screen.getByRole('status')).not.toHaveTextContent(expected)
    expect(api.addItem).not.toHaveBeenCalled()
    expect(api.setPrice).not.toHaveBeenCalled()
  })

  it('rejects zero or negative quantities and negative prices, but accepts a free item', async () => {
    render(<DealChecker />)
    const price = screen.getByLabelText('Deal price')
    const quantity = screen.getByLabelText('Deal quantity')
    await userEvent.type(price, '-1')
    await userEvent.type(quantity, '0')
    expect(screen.getByRole('alert')).toHaveTextContent('Quantity must be greater than zero.')
    expect(screen.getByRole('status')).not.toHaveTextContent('$')
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '-2')
    expect(screen.getByRole('status')).not.toHaveTextContent('$')
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '500')
    expect(screen.getByRole('alert')).toHaveTextContent('Price must be zero or more.')
    await userEvent.clear(price)
    await userEvent.type(price, '0')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('$0.00 / 100 g')
  })
})

describe('Onboarding', () => {
  it.each(['regular', 'sale'])('adds an initial %s price and resets the price type', async (price_type) => {
    api.addItem.mockResolvedValue({})
    render(<Onboarding refresh={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Add new item', exact: true }))
    await userEvent.type(screen.getByLabelText('New item name'), 'Milk')
    await userEvent.type(screen.getByLabelText('Package price (optional)'), '3.50')
    await userEvent.type(screen.getByLabelText('Store (required with price)'), 'Costco')
    const type = screen.getByLabelText('New item price type')
    expect(type).toHaveValue('regular')
    await userEvent.selectOptions(type, price_type)
    await userEvent.click(screen.getByRole('button', { name: 'Add item', exact: true }))
    expect(api.addItem).toHaveBeenCalledWith(expect.objectContaining({
      initial_price: { store: 'Costco', price: 3.5, price_type },
    }))
    await waitFor(() => expect(type).toHaveValue('regular'))
  })

  it('adds an item with a name, category and package volume', async () => {
    api.addItem.mockResolvedValue({})
    const refresh = vi.fn()
    render(<Onboarding refresh={refresh} />)
    await userEvent.click(screen.getByRole('button', { name: 'Add new item', exact: true }))
    await userEvent.type(screen.getByLabelText('New item name'), 'Milk')
    await userEvent.selectOptions(screen.getByLabelText('New item category'), 'fridge')
    await userEvent.type(screen.getByLabelText('Package size, optional'), '500')
    await userEvent.selectOptions(screen.getByLabelText('Package unit', { exact: true }), 'mL')
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }))
    expect(api.addItem).toHaveBeenCalledWith({ name: 'Milk', category: 'fridge', package_amount: 500, package_unit: 'mL' })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })
})

describe('App', () => {
  it('shows sign-in and does not fetch inventory without a session', async () => {
    api.session.mockResolvedValue({ user: null })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(api.items).not.toHaveBeenCalled()
  })

  it('shows onboarding when there are no items', async () => {
    api.session.mockResolvedValue({ user: { id: 1, username: 'user' } })
    api.items.mockResolvedValue([])
    render(<App />)
    expect(await screen.findByText(/set up your groceries/)).toBeInTheDocument()
  })

  it('shows the dashboard when items exist', async () => {
    api.session.mockResolvedValue({ user: { id: 1, username: 'user' } })
    api.items.mockResolvedValue([item()])
    render(<App />)
    expect(await screen.findByText('Milk')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Shopping Lists' })).toBeInTheDocument()
  })
})

describe('Dashboard', () => {
  const items = [
    item(),
    item({ id: 2, name: 'Apples', category: 'produce', best: { store: 'Aldi', price: 1.5 }, prices: [{ id: 9, store: 'Aldi', price: 1.5 }] }),
  ]

  it('filters by category and shows best price', async () => {
    render(<Dashboard items={items} refresh={vi.fn()} />)
    expect(screen.getByText('$1.50 at Aldi')).toBeInTheDocument()
    expect(screen.queryByText(/\/ 100 g/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'produce' }))
    expect(screen.queryByText('Milk')).not.toBeInTheDocument()
    expect(screen.getByText('Apples')).toBeInTheDocument()
  })

  it('filters by the best price type, not other store prices, and restores unpriced items with All prices', async () => {
    render(<Dashboard items={[
      item({ name: 'Milk', best: { store: 'Market', price: 2, price_type: 'sale' } }),
      item({ id: 2, name: 'Rice', best: { store: 'Market', price: 3, price_type: 'regular' }, prices: [{ store: 'Other', price: 4, price_type: 'sale' }] }),
      item({ id: 3, name: 'Eggs' }),
    ]} refresh={vi.fn()} />)
    const filter = screen.getByRole('combobox', { name: 'Price type filter' })
    expect(filter).toHaveValue('all')
    await userEvent.selectOptions(filter, 'sale')
    expect(screen.getByText('Milk')).toBeVisible()
    expect(screen.queryByText('Rice')).not.toBeInTheDocument()
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()
    await userEvent.selectOptions(filter, 'regular')
    expect(screen.getByText('Rice')).toBeVisible()
    expect(screen.queryByText('Milk')).not.toBeInTheDocument()
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()
    await userEvent.selectOptions(filter, 'all')
    expect(screen.getByText('Milk')).toBeVisible()
    expect(screen.getByText('Rice')).toBeVisible()
    expect(screen.getByText('Eggs')).toBeVisible()
  })

  it('combines price type with search, category and weekly filters', async () => {
    const best = { store: 'Market', price: 2, price_type: 'sale' }
    render(<Dashboard items={[
      item({ name: 'Oat milk', weekly: 1, best }),
      item({ id: 2, name: 'Almond milk', category: 'pantry', weekly: 1, best }),
      item({ id: 3, name: 'Milk chocolate', best }),
      item({ id: 4, name: 'Eggs', weekly: 1, best }),
      item({ id: 5, name: 'Regular milk', weekly: 1, best: { ...best, price_type: 'regular' } }),
    ]} refresh={vi.fn()} />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Price type filter' }), 'sale')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search items' }), 'milk')
    await userEvent.click(screen.getByRole('button', { name: 'fridge', exact: true }))
    await userEvent.click(screen.getByRole('button', { name: 'weekly purchases' }))
    expect(screen.getByText('Oat milk')).toBeVisible()
    for (const name of ['Almond milk', 'Milk chocolate', 'Eggs', 'Regular milk']) {
      expect(screen.queryByText(name)).not.toBeInTheDocument()
    }
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Price type filter' }), 'regular')
    expect(screen.getByText('Regular milk')).toBeVisible()
    expect(screen.queryByText('Oat milk')).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search items' }), ' missing')
    expect(screen.getByText('No items match your filters.')).toBeVisible()
  })

  it('matches partial names regardless of case and combines search with the other filters', async () => {
    render(<Dashboard items={[
      item({ name: 'Oat milk', weekly: 1 }),
      item({ id: 2, name: 'Almond milk', category: 'pantry', weekly: 1 }),
      item({ id: 3, name: 'Milk chocolate' }),
      item({ id: 4, name: 'Eggs', weekly: 1 }),
    ]} refresh={vi.fn()} />)
    const search = screen.getByRole('searchbox', { name: 'Search items' })
    await userEvent.type(search, ' MIL ')
    expect(screen.getByText('Oat milk')).toBeInTheDocument()
    expect(screen.getByText('Almond milk')).toBeInTheDocument()
    expect(screen.getByText('Milk chocolate')).toBeInTheDocument()
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'fridge' }))
    await userEvent.click(screen.getByRole('button', { name: 'weekly purchases' }))
    expect(screen.getByText('Oat milk')).toBeInTheDocument()
    expect(screen.queryByText('Almond milk')).not.toBeInTheDocument()
    expect(screen.queryByText('Milk chocolate')).not.toBeInTheDocument()
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()

    await userEvent.clear(search)
    expect(screen.getByText('Eggs')).toBeInTheDocument()
    expect(screen.queryByText('Almond milk')).not.toBeInTheDocument()
  })

  it('updates inventory quantity on blur', async () => {
    const saveItem = vi.fn().mockResolvedValue(undefined)
    render(<Dashboard items={[item()]} refresh={vi.fn()} saveItem={saveItem} />)
    const input = screen.getByLabelText('Milk quantity')
    await userEvent.clear(input)
    await userEvent.type(input, '5')
    await userEvent.tab()
    expect(saveItem).toHaveBeenCalledWith(1, { quantity: 5 })
  })

  it('shows Max Buy only when enabled in Edit and keeps a failed save available for retry', async () => {
    api.updateItem
      .mockRejectedValueOnce(new Error('Could not save Max Buy'))
      .mockResolvedValueOnce(undefined)
    render(<Dashboard items={[item({ max_buy: 0 })]} refresh={vi.fn()} />)
    expect(screen.queryByRole('columnheader', { name: 'Max Buy' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const stockUp = screen.getByRole('checkbox', { name: 'Stock Up if On Sale?' })
    expect(stockUp).not.toBeChecked()
    expect(screen.queryByLabelText('Max Buy')).not.toBeInTheDocument()
    await userEvent.click(stockUp)
    const input = screen.getByLabelText('Max Buy')
    const save = screen.getByRole('button', { name: 'Save item' })
    await userEvent.type(input, '0')
    await userEvent.click(save)
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a Max Buy greater than zero')
    expect(api.updateItem).not.toHaveBeenCalled()
    await userEvent.clear(input)
    await userEvent.type(input, '4')
    expect(api.updateItem).not.toHaveBeenCalled()
    await userEvent.click(save)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save Max Buy')
    expect(input).toHaveValue(4)

    await userEvent.click(save)
    expect(api.updateItem).toHaveBeenCalledTimes(2)
    expect(api.updateItem).toHaveBeenLastCalledWith(1, expect.objectContaining({ max_buy: 4 }))
    expect(input).not.toBeInTheDocument()
  })

  it('preselects stock-up for a saved limit and only clears it when the edit is saved', async () => {
    api.updateItem.mockResolvedValue({})
    render(<Dashboard items={[item({ max_buy: 2.5 })]} refresh={vi.fn()} />)
    const openEdit = () => userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const stockUp = () => screen.getByRole('checkbox', { name: 'Stock Up if On Sale?' })
    await openEdit()
    expect(stockUp()).toBeChecked()
    expect(screen.getByLabelText('Max Buy')).toHaveValue(2.5)
    await userEvent.click(stockUp())
    expect(screen.queryByLabelText('Max Buy')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.updateItem).not.toHaveBeenCalled()
    await openEdit()
    expect(stockUp()).toBeChecked()
    await userEvent.click(stockUp())
    await userEvent.click(screen.getByRole('button', { name: 'Save item' }))
    expect(api.updateItem).toHaveBeenCalledWith(1, expect.objectContaining({ max_buy: 0 }))
  })

  it('still shows a price per 100 g for an item measured in grams', () => {
    render(<Dashboard items={[item({ name: 'Hummus', package_amount: 500, package_unit: 'g', best: { price: 4, store: 'Market' } })]} refresh={vi.fn()} />)
    expect(screen.getByText('$0.80 / 100 g')).toBeInTheDocument()
  })

  it.each([
    [250, 'mL'],
    [0.25, 'L'],
  ])('shows a price per 100 mL for a %s %s package', (package_amount, package_unit) => {
    render(<Dashboard items={[item({ name: 'Salad dressing', package_amount, package_unit, best: { price: 4, store: 'Market' } })]} refresh={vi.fn()} />)
    expect(screen.getByText('$1.60 / 100 mL')).toBeInTheDocument()
  })

  it('opens item details and prices from Edit and saves a price without closing the editor', async () => {
    api.setPrice.mockResolvedValue({})
    render(<Dashboard items={[item()]} refresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Prices' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }))
    expect(screen.getByLabelText('Edit name')).toHaveValue('Milk')
    await userEvent.type(screen.getByLabelText('Store'), 'Costco')
    await userEvent.type(screen.getByLabelText('Price'), '2.99')
    expect(screen.getByLabelText('Price type')).toHaveValue('regular')
    await userEvent.selectOptions(screen.getByLabelText('Price type'), 'sale')
    await userEvent.click(screen.getByRole('button', { name: 'Save price' }))
    expect(api.setPrice).toHaveBeenCalledWith(1, 'Costco', 2.99, 'sale')
    expect(screen.getByLabelText('Price type')).toHaveValue('regular')
    expect(api.updateItem).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Edit name')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Store prices')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Edit name')).not.toBeInTheDocument()
  })

  it.each(['regular', 'sale'])('labels the best %s price and lets its type be changed in Edit', async (price_type) => {
    api.setPrice.mockResolvedValue({})
    const refresh = vi.fn()
    const price = { id: 1, store: 'Market', price: 4, price_type }
    render(<Dashboard items={[item({ best: price, prices: [price] })]} refresh={refresh} />)
    expect(screen.getByText(price_type === 'sale' ? 'Sale price' : 'Regular price')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }))
    expect(screen.getByLabelText('Market price type')).toHaveValue(price_type)
    const changed = price_type === 'sale' ? 'regular' : 'sale'
    await userEvent.selectOptions(screen.getByLabelText('Market price type'), changed)
    expect(api.setPrice).toHaveBeenCalledWith(1, 'Market', 4, changed)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('shows a price-save error without clearing the attempted values', async () => {
    api.setPrice.mockRejectedValue(new Error('Price could not be saved'))
    render(<Dashboard items={[item()]} refresh={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }))
    await userEvent.type(screen.getByLabelText('Store'), 'Market')
    await userEvent.type(screen.getByLabelText('Price'), '4')
    await userEvent.selectOptions(screen.getByLabelText('Price type'), 'sale')
    await userEvent.click(screen.getByRole('button', { name: 'Save price' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Price could not be saved')
    expect(screen.getByLabelText('Price')).toHaveValue(4)
    expect(screen.getByLabelText('Price type')).toHaveValue('sale')
  })

  it('edits an item name and category and can clear its package size', async () => {
    api.updateItem.mockResolvedValue({})
    render(<Dashboard items={[item({ package_amount: 0.5, package_unit: 'L' })]} refresh={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await userEvent.clear(screen.getByLabelText('Edit name'))
    await userEvent.type(screen.getByLabelText('Edit name'), 'Oat milk')
    await userEvent.selectOptions(screen.getByLabelText('Edit category'), 'pantry')
    expect(screen.getByLabelText('Edit package size')).toHaveValue(0.5)
    expect(screen.getByLabelText('Edit package unit')).toHaveValue('L')
    await userEvent.clear(screen.getByLabelText('Edit package size'))
    await userEvent.click(screen.getByRole('button', { name: 'Save item' }))
    expect(api.updateItem).toHaveBeenCalledWith(1, { name: 'Oat milk', category: 'pantry', package_amount: null, package_unit: 'L', max_buy: 0, weekly: false })
  })

  it('deletes an item', async () => {
    api.deleteItem.mockResolvedValue(null)
    render(<Dashboard items={[item()]} refresh={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(api.deleteItem).toHaveBeenCalledWith(1)
  })

  it('updates weekly status through the item editor only when saved', async () => {
    api.updateItem.mockResolvedValue({})
    render(<Dashboard items={[item({ weekly: 1 })]} refresh={vi.fn()} />)
    expect(screen.queryByRole('columnheader', { name: 'Weekly', exact: true })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Weekly Purchase?' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const weekly = screen.getByRole('checkbox', { name: 'Weekly Purchase?' })
    expect(weekly).toBeChecked()
    await userEvent.click(weekly)
    expect(api.updateItem).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Save item' }))
    expect(api.updateItem).toHaveBeenCalledWith(1, expect.objectContaining({ weekly: false }))
  })

  it('shows a per week input for every item, weekly or not', () => {
    render(<Dashboard items={[item({ weekly: 0, per_week: 0 })]} refresh={vi.fn()} />)
    expect(screen.getByLabelText('Milk per week')).toHaveValue(0)
  })
})
