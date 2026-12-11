// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Google AI Studio (aistudio.google.com).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "aistudio",
  displayName: "AI Studio",
  user: 'ms-chat-turn:has([data-turn-role="User"]),[data-turn-role="User"],.user-prompt-container',
  assistant: 'ms-chat-turn:has([data-turn-role="Model"]),[data-turn-role="Model"],.model-prompt-container',
  editor: 'textarea[aria-label="Type something"],textarea[placeholder*="Type something" i],textarea',
  send: 'button[aria-label="Run"],button[type="submit"],ms-run-button button',
  stop: 'button[aria-label*="Stop" i]',
  freshPaths: ["/prompts/new_chat", "/app", "/welcome", "/"],
  signInNotice: "Sign in to Google AI Studio and open a chat prompt.",
});
