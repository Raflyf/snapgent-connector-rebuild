// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Perplexity (www.perplexity.ai).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "perplexity",
  displayName: "Perplexity",
  user: '[data-testid="user-query"],[class*="group/query"],[data-message-author-role="user"]',
  assistant: '[data-testid="answer"],[class*="prose"]:not([class*="group/query"] *),[data-message-author-role="assistant"]',
  editor: 'div[contenteditable="true"][role="textbox"],#ask-input,textarea[placeholder*="Ask anything" i],textarea',
  send: 'button[aria-label*="Submit" i],button[aria-label*="Send" i],button[data-testid*="submit" i],button[type="submit"]',
  stop: 'button[aria-label*="Stop" i]',
  freshPaths: ["/", "/search"],
  signInNotice: "Sign in or open a Perplexity chat to use snapgentV4.",
});
