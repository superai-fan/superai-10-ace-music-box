import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { defaultBridge } from './live'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function live() {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: '中文 / EN' }))
  fireEvent.click(screen.getByRole('button', { name: 'Live' }))
}
it('falls back to Demo when health is unreachable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError()))
  live()
  await screen.findByText(/switched to Demo/)
  expect(screen.getByRole('button', { name: 'Demo' }).getAttribute('aria-pressed')).toBe('true')
})
it('submits the current batch to the loopback bridge and closes SSE on cancellation', async () => {
  const close = vi.fn()
  class Events extends EventTarget { close = close }
  vi.stubGlobal('EventSource', Events)
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'ok', upstream: 'mock' }))
    .mockResolvedValueOnce(Response.json({ id: 'batch' })).mockResolvedValueOnce(Response.json({ status: 'cancelled' }))
  vi.stubGlobal('fetch', fetcher)
  live()
  await screen.findByText('Mock bridge')
  fireEvent.change(screen.getByLabelText('Batch size'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Live · Generate Track' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[1][0]).toBe(defaultBridge + '/api/jobs')
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ type: 'generate', params: { batch_size: 2, time_signature: '4' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel job' }))
  expect(close).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls[2][0]).toBe(defaultBridge + '/api/jobs/batch/cancel')
})
