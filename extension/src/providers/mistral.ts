// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Mistral Le Chat / Vibe Code (chat.mistral.ai).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "mistral",
  displayName: "Mistral",
  user: '[data-message-author-role="user"],[data-testid*="user-message"],[data-testid*="user-turn"],[data-role="user"]',
  assistant: '[data-message-author-role="assistant"],[data-testid*="assistant-message"],[data-testid*="assistant-turn"],[data-role="assistant"]',
  editor: 'div.ProseMirror[contenteditable="true"],textarea[placeholder*="Ask" i],textarea[placeholder*="Message" i],textarea,[contenteditable="true"][role="textbox"]',
  freshPaths: ["/", "/chat", "/code", "/code/"],
  signInNotice: "Sign in to Mistral to use Le Chat / Vibe Code.",
});
