// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Duck.ai (duck.ai).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "duckai",
  displayName: "Duck.ai",
  user: '[data-testid="user-message"],[data-role="user"]',
  assistant: '[data-testid="assistant-message"],[data-testid="chat-message-assistant"],[data-role="assistant"],[data-testid="ChatsList"] > div:not(:has([data-testid="user-message"]))',
  editor: 'textarea[aria-label="Ask anything privately"],textarea[placeholder*="Ask anything" i],textarea',
  send: 'button[type="submit"][aria-label="Ask"],button[type="submit"],button[aria-label*="Send" i]',
  stop: 'button[aria-label="Stop generating"],button[aria-label*="Stop" i]',
  captcha: '[data-testid^="anomaly-modal"],iframe[src*="challenges.cloudflare.com"],.cf-turnstile',
  freshPaths: ["/"],
});
