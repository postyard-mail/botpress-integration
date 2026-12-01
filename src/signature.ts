import { createHmac, timingSafeEqual } from 'node:crypto'

const TOLERANCE_SECONDS = 5 * 60

/** Standard Webhooks (https://www.standardwebhooks.com): HMAC-SHA256 over `id.timestamp.body`. */
export function isValidDelivery(
  secret: string,
  headers: Record<string, string | undefined>,
  rawBody: string,
  nowSeconds: number
): boolean {
  const header = (name: string) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1]
  const id = header('webhook-id')
  const timestamp = header('webhook-timestamp')
  const signatures = header('webhook-signature')
  if (!id || !timestamp || !signatures || !secret.startsWith('whsec_')) return false
  if (!/^\d{1,15}$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false

  const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
  if (key.length === 0) return false
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest()
  // Two signatures while a rotated secret is still valid.
  return signatures.split(' ').some((value) => {
    if (!value.startsWith('v1,')) return false
    const received = Buffer.from(value.slice('v1,'.length), 'base64')
    return received.length === expected.length && timingSafeEqual(received, expected)
  })
}
