import { RuntimeError } from '@botpress/sdk'

const API = 'https://api.postyard.dev'
const MAX_TEXT = 100_000

type Message = {
  id: string
  conversation_id: string
  mailbox_id: string
  direction: string
  folder: string
  from?: string | null
  from_name?: string | null
  to: string[]
  subject: string
  preview: string
  received_at: string
}
type MessageDetail = {
  message: Message
  text?: string | null
  text_is_preview?: boolean
  html?: string | null
  attachments: { name?: string | null }[]
}
type Conversation = {
  id: string
  subject: string
  participants: string[]
  preview: string
  last_message_at: string
}
type Mailbox = { id: string; address: string; aliases: string[] }

/** An error of the API. `RuntimeError` shows its message to the user in the Studio. */
export class ApiError extends RuntimeError {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export class PostyardApi {
  private readonly apiKey: string

  constructor(apiKey: string) {
    this.apiKey = apiKey
  }

  /** Needs no permission, so any valid key passes. */
  me = () => this.request<{ scopes: string[] }>('GET', '/v1/me')

  async mailboxId(address: string): Promise<string> {
    const wanted = address.trim().toLowerCase()
    const { data } = await this.request<{ data: Mailbox[] }>('GET', '/v1/mailboxes')
    const found = data.find((m) => m.address === wanted || m.aliases.includes(wanted))
    if (!found) throw new RuntimeError(`The API key has no access to a mailbox ${address}`)
    return found.id
  }

  createWebhook = (url: string, mailboxId: string | undefined) =>
    this.request<{ endpoint: { id: string }; secret: string }>('POST', '/v1/webhooks', {
      url,
      description: 'Botpress',
      event_types: ['message.received'],
      ...(mailboxId ? { restriction: { type: 'mailboxes', ids: [mailboxId] } } : {}),
    })

  /** One that is already gone is fine. */
  async deleteWebhook(id: string): Promise<void> {
    try {
      await this.request('DELETE', path`/v1/webhooks/${id}`)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }

  async findConversations(query?: string, unreadOnly?: boolean, includeHandled?: boolean) {
    const params = new URLSearchParams({ limit: '10', include_handled: String(includeHandled ?? false) })
    if (query?.trim()) params.set('q', query.trim())
    if (unreadOnly) params.set('unread_only', 'true')
    const { items } = await this.request<{ items: Conversation[] }>('GET', `/v1/conversations?${params}`)
    return items.map((c) => ({
      id: c.id,
      subject: c.subject,
      participants: c.participants,
      preview: c.preview,
      lastMessageAt: c.last_message_at,
    }))
  }

  async getConversation(id: string) {
    const { messages } = await this.request<{ messages: Message[] }>('GET', path`/v1/conversations/${id}`)
    return messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      from: m.from ?? '',
      preview: m.preview,
      receivedAt: m.received_at,
    }))
  }

  async getEmail(id: string) {
    const detail = await this.request<MessageDetail>('GET', path`/v1/messages/${id}`)
    const { message, text, html, attachments } = detail
    const textIsPreview = detail.text_is_preview ?? false
    return {
      id: message.id,
      conversationId: message.conversation_id,
      mailboxId: message.mailbox_id,
      from: message.from ?? '',
      fromName: message.from_name ?? '',
      to: message.to,
      subject: message.subject,
      text: (text ?? '').slice(0, MAX_TEXT),
      textIsPreview,
      // The sender's raw HTML is only worth its risk when there is no text to use.
      html: textIsPreview || !text ? (html ?? '').slice(0, MAX_TEXT) : '',
      folder: message.folder,
      receivedAt: message.received_at,
      attachmentNames: attachments.flatMap(({ name }) => (name ? [name] : [])),
    }
  }

  async createDraft(mailboxId: string, draft: { to: string[]; subject: string; text: string }) {
    return draftOutput(await this.request<Message>('POST', path`/v1/mailboxes/${mailboxId}/drafts`, draft))
  }

  async createReplyDraft(messageId: string, text: string, replyAll: boolean) {
    return draftOutput(
      await this.request<Message>('POST', path`/v1/messages/${messageId}/reply-drafts`, { text, reply_all: replyAll })
    )
  }

  markHandled = (messageId: string) =>
    this.request('POST', path`/v1/messages/${messageId}/handled`, { handled: true })

  private async request<T>(method: string, route: string, body?: object): Promise<T> {
    const response = await fetch(API + route, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey.trim()}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
    })
    const answer = await response.text()
    if (response.ok) return (answer ? JSON.parse(answer) : undefined) as T

    let error: { code?: string; message?: string; request_id?: string } = {}
    try {
      error = JSON.parse(answer).error ?? {}
    } catch {
      // Not the API's answer.
    }
    const details = [error.code, error.request_id && `request ${error.request_id}`].filter(Boolean).join(', ')
    throw new ApiError(
      `Postyard: ${error.message ?? `HTTP ${response.status}`}${details && ` (${details})`}`,
      response.status
    )
  }
}

const draftOutput = (m: Message) => ({
  id: m.id,
  conversationId: m.conversation_id,
  mailboxId: m.mailbox_id,
  to: m.to,
  subject: m.subject,
})

/** A path whose values cannot change the route: they come from the bot. */
function path(parts: TemplateStringsArray, ...ids: string[]): string {
  return parts.reduce((route, part, i) => {
    const id = (ids[i - 1] ?? '').trim()
    if (!id || id === '.' || id === '..') throw new RuntimeError('An ID is missing')
    return route + encodeURIComponent(id) + part
  })
}
