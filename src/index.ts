import { RuntimeError } from '@botpress/sdk'
import { ApiError, PostyardApi } from './api'
import { isValidDelivery } from './signature'
import * as bp from '.botpress'

const api = (ctx: bp.Context) => new PostyardApi(ctx.configuration.apiKey)

const webhookState = (ctx: bp.Context) => ({ type: 'integration', name: 'webhook', id: ctx.integrationId }) as const

async function storedWebhook(client: bp.Client, ctx: bp.Context) {
  const { state } = await client.getOrSetState({ ...webhookState(ctx), payload: { id: '', secret: '' } })
  return state.payload
}

export default new bp.Integration({
  /** Runs each time the configuration is saved. */
  register: async ({ client, ctx, webhookUrl }) => {
    const { receiveEmails, mailbox } = ctx.configuration
    const { scopes } = await api(ctx).me()
    const mailboxId = mailbox?.trim() ? await api(ctx).mailboxId(mailbox) : undefined
    if (receiveEmails && !scopes.includes('webhooks.manage')) {
      throw new RuntimeError(
        'This API key cannot receive emails. Create one with the preset "Read, draft and webhooks", or turn off Receive Emails.'
      )
    }

    // What an earlier configuration left behind would count towards the key's 8 webhooks.
    const earlier = await storedWebhook(client, ctx)
    if (earlier.id && scopes.includes('webhooks.manage')) await api(ctx).deleteWebhook(earlier.id)
    const payload = { id: '', secret: '' }
    if (receiveEmails) {
      const { endpoint, secret } = await api(ctx).createWebhook(webhookUrl, mailboxId)
      Object.assign(payload, { id: endpoint.id, secret })
    }
    await client.setState({ ...webhookState(ctx), payload })
  },

  unregister: async ({ client, ctx, logger }) => {
    const { id } = await storedWebhook(client, ctx)
    if (!id) return
    try {
      await api(ctx).deleteWebhook(id)
    } catch (error) {
      // Removing the integration must not depend on the API, for example with a revoked key.
      logger.forBot().warn(`The webhook ${id} could not be deleted in Postyard: ${(error as Error).message}`)
    }
  },

  handler: async ({ client, ctx, req }) => {
    const { secret } = await storedWebhook(client, ctx)
    const body = req.body ?? ''
    if (!isValidDelivery(secret, req.headers, body, Date.now() / 1000)) return { status: 401, body: 'Invalid signature' }

    // Parsed from the signed body, so what was verified is what is used.
    const event = JSON.parse(body) as { type: string; data: { message_id: string } }
    if (event.type !== 'message.received') return { status: 200 }

    let email
    try {
      email = await api(ctx).getEmail(event.data.message_id)
    } catch (error) {
      // Deleted, or out of the key's reach. Other errors throw: Postyard delivers the event again later.
      if (error instanceof ApiError && error.status === 404) return { status: 200 }
      throw error
    }
    if (email.folder === 'junk' && !ctx.configuration.includeJunk) return { status: 200 }
    await client.createEvent({ type: 'emailReceived', payload: email })
    return { status: 200 }
  },

  actions: {
    findConversations: async ({ ctx, input }) => ({
      conversations: await api(ctx).findConversations(input.query, input.unreadOnly, input.includeHandled),
    }),
    getConversation: async ({ ctx, input }) => ({ messages: await api(ctx).getConversation(input.conversationId) }),
    getEmail: async ({ ctx, input }) => api(ctx).getEmail(input.messageId),
    createDraft: async ({ ctx, input: { mailbox, to, subject, text } }) =>
      api(ctx).createDraft(await api(ctx).mailboxId(mailbox), { to, subject, text }),
    createReplyDraft: async ({ ctx, input }) =>
      api(ctx).createReplyDraft(input.messageId, input.text, input.replyAll ?? false),
    markHandled: async ({ ctx, input }) => {
      await api(ctx).markHandled(input.messageId)
      return {}
    },
  },
  channels: {},
})
