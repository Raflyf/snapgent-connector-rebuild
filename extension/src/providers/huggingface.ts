// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for HuggingChat (huggingface.co/chat).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "huggingface",
  displayName: "HuggingChat",
  user: '[data-message-role="user"],[data-testid*="user-message"],[data-role="user"]',
  assistant: '[data-message-role="assistant"],[data-testid*="assistant-message"],[data-role="assistant"]',
  editor: 'textarea[placeholder*="Ask anything" i],textarea',
  send: 'button[type="submit"][aria-label="Send message"],button[type="submit"]',
  stop: 'button[aria-label*="Stop" i]',
  freshPaths: ["/chat", "/chat/"],
  signInNotice: "Sign in to HuggingChat if required to start a chat.",
});
