// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for OpenRouter Chat Playground (openrouter.ai/chat).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "openrouter",
  displayName: "OpenRouter",
  user: '[data-message-author-role="user"],[data-role="user"],[data-testid*="user-message"]',
  assistant: '[data-message-author-role="assistant"],[data-role="assistant"],[data-testid*="assistant-message"]',
  editor: 'textarea[placeholder*="Ask anything" i],textarea',
  send: 'button[data-testid="send-button"],button[aria-label="Send message"],button[type="submit"]',
  stop: 'button[aria-label*="Stop" i],button[data-testid*="stop" i]',
  freshPaths: ["/chat", "/chat/"],
  signInNotice: "Sign in to OpenRouter to use Chat Playground.",
});
