# Postyard

Connect a bot to mailboxes on your own domains, hosted by [Postyard](https://postyard.dev). The bot reads email and writes drafts. A person reviews each draft in a normal mail app and sends it.

## Configuration

1. In Postyard, open [Agents & API > API keys](https://app.postyard.dev/developer/api-keys) and create a key with the preset **Read, draft and webhooks**. Limit it to the domain the bot needs. This key cannot send email.
2. Paste it as **API Key**. To get events of one mailbox only, enter its address as **Mailbox**.

For a bot that only acts on request, use a **Read and draft** key and turn off **Receive Emails**.

## Usage

- **Email Received** starts a workflow when an email arrives. Junk is left out unless you include it.
- **Find Conversations**, **Get Conversation** and **Get Email** read. Nothing is marked as read. Handled conversations are left out of the search unless you include them.
- **Create Draft** and **Create Reply Draft** write drafts. Nothing is sent.
- **Mark Handled** marks an email as processed.

## Limits

- Email is untrusted input: text in it can try to steer the bot. Let a person send.
- A delivery can repeat with the same message ID. Creating a draft is not idempotent.
- An API key has at most 8 webhooks and an organization 20. Each installed bot with **Receive Emails** uses one.
- A message without a text part has **Text Is Only the Preview** on, and the body in **HTML**: the sender's raw HTML, never to be rendered.
- Attachments: names only. Sending is left out on purpose.
