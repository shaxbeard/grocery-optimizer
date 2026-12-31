import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import Lists from './Lists'
import { api } from './api'

vi.mock('./api', async (orig) => {
  const real = await orig()
  return { ...real, api: Object.fromEntries(Object.keys(real.api).map((k) => [k, vi.fn()])) }
})

const li = { list_item_id: 5, list_quantity: 2, purchased: false, id: 1, name: 'Milk', unit: '', best: { store: 'Aldi', price: 3 } }

beforeEach(() => {
  vi.clearAllMocks()
  api.lists.mockResolvedValue([{ id: 1, name: 'Weekly', items: [li] }])
})

it('shows the list with an estimated total', async () => {
  render(<Lists items={[]} refresh={vi.fn()} />)
  expect(await screen.findByText('Milk')).toBeInTheDocument()
  expect(screen.getByText('Estimated total: $6.00')).toBeInTheDocument()
})

it('marking purchased calls the api and refreshes inventory', async () => {
  api.setPurchased.mockResolvedValue({ id: 1, name: 'Weekly', items: [{ ...li, purchased: true }] })
  const refresh = vi.fn()
  render(<Lists items={[]} refresh={refresh} />)
  await userEvent.click(await screen.findByRole('checkbox'))
  expect(api.setPurchased).toHaveBeenCalledWith(5, true)
  expect(refresh).toHaveBeenCalled()
  expect(screen.getByRole('checkbox')).toBeChecked()
})

it('shows both generated lists in order and deletes only the selected card', async () => {
  api.lists.mockResolvedValue([])
  api.generateLists.mockResolvedValue({
    required: { id: 2, name: 'Needed Now', items: [li] },
    optional: { id: 1, name: 'Stock Up if On Sale', items: [] },
  })
  api.deleteList.mockResolvedValue(null)
  let finishSave
  const pendingSave = new Promise((resolve) => { finishSave = resolve })
  render(<Lists items={[]} refresh={vi.fn()} waitForInventorySaves={() => pendingSave} />)
  const generate = screen.getByRole('button', { name: 'Generate from inventory' })
  await waitFor(() => expect(generate).toBeEnabled())
  await userEvent.click(generate)
  expect(generate).toBeDisabled()
  expect(api.generateLists).not.toHaveBeenCalled()
  finishSave()
  const required = await screen.findByRole('region', { name: 'Needed Now' })
  const optional = screen.getByRole('region', { name: 'Stock Up if On Sale' })
  expect(screen.getAllByRole('region')).toEqual([required, optional])
  expect(screen.queryByRole('combobox', { name: 'Select list' })).not.toBeInTheDocument()

  await userEvent.click(within(required).getByRole('button', { name: 'Delete list' }))
  expect(api.deleteList).toHaveBeenCalledWith(2)
  expect(required).not.toBeInTheDocument()
  expect(optional).toBeInTheDocument()
})

it('keeps the card visible and reports a failed deletion', async () => {
  api.deleteList.mockRejectedValue(new Error('Could not delete list'))
  render(<Lists items={[]} refresh={vi.fn()} />)
  const list = await screen.findByRole('region', { name: 'Weekly' })
  await userEvent.click(within(list).getByRole('button', { name: 'Delete list' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete list')
  expect(list).toBeInTheDocument()
})
