// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Microsoft Copilot (copilot.microsoft.com / copilot.com).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "copilot",
  displayName: "Copilot",
  user: '[data-content="user-message"],[data-testid*="user-message"],[data-author="user"]',
  assistant: '[data-content="ai-message"],[data-testid*="ai-message"],[data-author="assistant"]',
  editor: 'textarea#userInput,textarea[placeholder*="Message Copilot" i],textarea,[contenteditable="true"][role="textbox"]',
  send: 'button[data-testid="submit-button"],button[aria-label*="Submit" i],button[aria-label*="Send" i],button[type="submit"]',
  stop: 'button[data-testid="stop-button"],button[aria-label*="Stop" i]',
  freshPaths: ["/", "/chats"],
  signInNotice: "Sign in to Microsoft Copilot to start a chat.",
});
