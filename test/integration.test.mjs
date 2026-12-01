import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { registerHooks } from "node:module";
import { after, beforeEach, test } from "node:test";

// Botpress's generated types and SDK are replaced, so that no build is needed.
const stubs = {
  ".botpress": "export class Integration { constructor(props) { Object.assign(this, props); } }",
  "@botpress/sdk": "export class RuntimeError extends Error {}",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: `stub:${specifier}`, shortCircuit: true };
    if (/^\.\/(api|signature)$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("stub:")) return { format: "module", source: stubs[url.slice(5)], shortCircuit: true };
    return next(url, context);
  },
});
const { default: integration } = await import("../src/index.ts");

const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const MAILBOX = "0197d5c2-0000-7000-8000-000000000001";
const MESSAGE = "0197d5c2-0000-7000-8000-000000000003";
let scopes, folder, requests, state, events, fail, content;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { pathname, searchParams } = new URL(url);
  requests.push({ call: `${init.method} ${pathname}`, query: Object.fromEntries(searchParams), body: init.body && JSON.parse(init.body), auth: init.headers.authorization });
  if (fail) return Response.json({ error: { code: fail.code, message: "nope", request_id: "req_1" } }, { status: fail.status });
  const message = { id: MESSAGE, conversation_id: "c1", mailbox_id: MAILBOX, direction: "inbound", folder, from: "ada@example.org", to: ["support@example.com"], subject: "Hi", preview: "Hello", received_at: "2026-11-30T09:15:00Z" };
  const answers = {
    "GET /v1/me": { scopes },
    "GET /v1/mailboxes": { data: [{ id: MAILBOX, address: "support@example.com", aliases: ["help@example.com"] }] },
    "POST /v1/webhooks": { endpoint: { id: "wh2" }, secret: SECRET },
    [`GET /v1/messages/${MESSAGE}`]: { message, ...content, attachments: [{ name: "a.pdf" }] },
    [`POST /v1/mailboxes/${MAILBOX}/drafts`]: message,
    [`POST /v1/messages/${MESSAGE}/reply-drafts`]: message,
    "GET /v1/conversations": { items: [{ id: "c1", subject: "Hi", participants: [], preview: "Hello", last_message_at: "2026-11-30T09:15:00Z" }] },
    "GET /v1/conversations/c1": { messages: [message] },
  };
  const answer = answers[`${init.method} ${pathname}`];
  return answer ? Response.json(answer) : new Response(null, { status: 204 });
};
after(() => (globalThis.fetch = realFetch));
beforeEach(() => {
  [scopes, folder, requests, state, events, fail] = [["mail.read", "mail.draft", "webhooks.manage"], "inbox", [], undefined, [], undefined];
  content = { text: "Hello", text_is_preview: false, html: "<p>Hello</p>" };
});

const client = {
  getOrSetState: async ({ payload }) => ({ state: { payload: (state ??= payload) } }),
  setState: async ({ payload }) => void (state = payload),
  createEvent: async (event) => void events.push(event),
};
const logger = { forBot: () => ({ warn() {} }) };
const context = (configuration) => ({
  client, logger, webhookUrl: "https://webhook.botpress.cloud/x",
  ctx: { integrationId: "int1", configuration: { apiKey: "py_live_test", receiveEmails: true, includeJunk: false, ...configuration } },
});
const calls = () => requests.map(({ call }) => call);

test("register checks the key and keeps one webhook", async () => {
  await integration.register(context({ mailbox: "Help@example.com" }));
  assert.deepEqual(calls(), ["GET /v1/me", "GET /v1/mailboxes", "POST /v1/webhooks"]);
  assert.deepEqual(requests.at(-1).body, {
    url: "https://webhook.botpress.cloud/x", description: "Botpress", event_types: ["message.received"],
    restriction: { type: "mailboxes", ids: [MAILBOX] },
  });
  assert.deepEqual(state, { id: "wh2", secret: SECRET });
  assert.equal(requests[0].auth, "Bearer py_live_test");

  requests = [];
  await integration.register(context({ receiveEmails: false }));
  assert.deepEqual(calls(), ["GET /v1/me", "DELETE /v1/webhooks/wh2"]);
  assert.deepEqual(state, { id: "", secret: "" });

  await assert.rejects(integration.register(context({ mailbox: "other@example.com" })), /no access to a mailbox/);
  scopes = ["mail.read", "mail.draft"];
  await assert.rejects(integration.register(context()), /cannot receive emails/);
  fail = { status: 401, code: "unauthenticated" };
  await assert.rejects(integration.register(context()), /nope \(unauthenticated, request req_1\)/);
});

test("unregister deletes the webhook and never fails", async () => {
  state = { id: "wh2", secret: SECRET };
  await integration.unregister(context());
  assert.deepEqual(calls(), ["DELETE /v1/webhooks/wh2"]);
  fail = { status: 401, code: "unauthenticated" };
  await integration.unregister(context());
});

const body = JSON.stringify({ id: "evt_1", type: "message.received", data: { message_id: MESSAGE, subject: "Zażółć" } });
function delivery({ secret = SECRET, age = 0, content = body, signedContent = content } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`evt_1.${timestamp}.${signedContent}`).digest("base64");
  return { body: content, headers: { "webhook-id": "evt_1", "webhook-timestamp": timestamp, "webhook-signature": `v1,AAAA v1,${signature}` } };
}
const handle = (req, configuration) => integration.handler({ ...context(configuration), req });

test("the handler accepts signed deliveries only", async () => {
  state = { id: "wh2", secret: SECRET };
  assert.equal((await handle(delivery())).status, 200);
  assert.equal(events[0].type, "emailReceived");
  assert.deepEqual(events[0].payload.attachmentNames, ["a.pdf"]);

  const other = `whsec_${Buffer.from("another secret of 24 byte").toString("base64")}`;
  requests = [];
  for (const req of [delivery({ secret: other }), delivery({ age: 301 }), delivery({ age: -301 }), delivery({ signedContent: "{}" }), { body, headers: {} }]) {
    assert.equal((await handle(req)).status, 401);
  }
  state = { id: "", secret: "" };
  assert.equal((await handle(delivery({ secret: "whsec_" }))).status, 401);
  assert.equal(requests.length, 0);
  assert.equal(events.length, 1);
});

test("the handler skips junk, deleted mail and other events, and lets Postyard retry", async () => {
  state = { id: "wh2", secret: SECRET };
  folder = "junk";
  assert.equal((await handle(delivery())).status, 200);
  assert.equal(events.length, 0);
  await handle(delivery(), { includeJunk: true });
  assert.equal(events.length, 1);
  assert.equal((await handle(delivery({ content: JSON.stringify({ type: "webhook.test", data: {} }) }))).status, 200);
  fail = { status: 404, code: "not_found" };
  assert.equal((await handle(delivery())).status, 200);
  fail = { status: 503, code: "unavailable" };
  await assert.rejects(handle(delivery()), /unavailable/);
  assert.equal(events.length, 1);
});

test("actions send the API's fields", async () => {
  const act = (name, input) => integration.actions[name]({ ...context(), input });
  await act("createDraft", { mailbox: "support@example.com", to: ["ada@example.org"], subject: "Hi", text: "Hello" });
  assert.deepEqual(requests.at(-1).body, { to: ["ada@example.org"], subject: "Hi", text: "Hello" });
  await act("createReplyDraft", { messageId: MESSAGE, text: "Thanks" });
  assert.deepEqual(requests.at(-1).body, { text: "Thanks", reply_all: false });
  assert.deepEqual(await act("markHandled", { messageId: MESSAGE }), {});
  assert.deepEqual(requests.at(-1).body, { handled: true });
  await act("findConversations", { query: " ada ", unreadOnly: true });
  assert.deepEqual(requests.at(-1).query, { limit: "10", include_handled: "false", q: "ada", unread_only: "true" });
  await act("findConversations", { includeHandled: true });
  assert.deepEqual(requests.at(-1).query, { limit: "10", include_handled: "true" });
  assert.equal((await act("getConversation", { conversationId: "c1" })).messages[0].id, MESSAGE);
  const email = await act("getEmail", { messageId: MESSAGE });
  assert.deepEqual([email.text, email.textIsPreview, email.html], ["Hello", false, ""]);
  // HTML only when there is no text part.
  content = { text: "Hel", text_is_preview: true, html: "<p>Hello</p>" };
  const htmlOnly = await act("getEmail", { messageId: MESSAGE });
  assert.deepEqual([htmlOnly.text, htmlOnly.textIsPreview, htmlOnly.html], ["Hel", true, "<p>Hello</p>"]);
  // A value from the bot must not change the route.
  await assert.rejects(act("getEmail", { messageId: ".." }), /ID is missing/);
  await act("markHandled", { messageId: "../me" });
  assert.equal(requests.at(-1).call, "POST /v1/messages/..%2Fme/handled");
});
