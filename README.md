# Postyard for Botpress

> **Status:** 0.1.0, not on Botpress Hub yet. Built with Botpress's CLI and tested with a mock of the API, not in a running bot.

A [Botpress](https://botpress.com) integration for [Postyard](https://postyard.dev), email hosting on your own domains for people and AI agents. Draft-only: no action sends. What users read is [hub.md](hub.md).

| Part | API |
|---|---|
| Event Email Received | `POST /v1/webhooks` when the integration is configured, `GET /v1/messages/{id}` for each delivery |
| Find Conversations, Get Conversation, Get Email | `GET /v1/conversations`, `/v1/conversations/{id}`, `/v1/messages/{id}` |
| Create Draft, Create Reply Draft | `POST /v1/mailboxes/{id}/drafts`, `/v1/messages/{id}/reply-drafts` |
| Mark Handled | `POST /v1/messages/{id}/handled` |

Each delivery is verified over the raw body (Standard Webhooks, 5 minutes, constant time) with the secret Postyard returned, which is kept in the integration's state. Anything else gets 401. Saving the configuration replaces the webhook. One made with another `read_webhooks` key cannot be seen by the new key, so it stays until the old key is revoked or it is deleted in Postyard.

## Develop

```sh
npm ci --ignore-scripts
npm test              # a mock of the API, no build needed
npm run build         # bp build, no account needed
npm run check:type    # after the build
```

Report a security problem as [SECURITY.md](SECURITY.md) says.

## License

[MIT](LICENSE)
