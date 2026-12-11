// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for T3 Chat (t3.chat).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "t3chat",
  displayName: "T3 Chat",
  user: '[data-role="user"],[data-testid*="user-message"],[aria-label="Your message"]',
  assistant: '[data-role="assistant"],[data-testid*="assistant-message"],[aria-label="Assistant message"]',
  editor: 'textarea#chat-input,textarea[aria-label="Message input"],textarea[placeholder*="Type your message" i]',
  send: 'button[type="submit"],button[aria-label*="Send" i]',
  stop: 'button[aria-label*="Stop" i]',
  freshPaths: ["/", "/chat"],
  signInNotice: "Sign in to T3 Chat to start a chat.",
});
