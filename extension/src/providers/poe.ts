// SPDX-License-Identifier: GPL-3.0-or-later
// Provider for Poe (poe.com).
// eslint-disable-next-line no-unused-vars
var ZSProvider: ZSProviderAPI = ZSGenericProvider.create({
  id: "poe",
  displayName: "Poe",
  user: '[class*="Message_rightSideMessage"],[data-testid*="user-message"],[data-role="user"]',
  assistant: '[class*="Message_leftSideMessage"],[class*="ChatMessage_messageRow"]:not([class*="rightSideMessage"]),[data-role="assistant"]',
  editor: 'textarea[class*="GrowingTextArea"],textarea[placeholder*="Talk to" i],textarea',
  send: 'button[class*="ChatMessageSendButton"],button[aria-label*="Send" i],button[type="submit"]',
  stop: 'button[class*="StopGenerating"],button[aria-label*="Stop" i]',
  freshPaths: ["/"],
  signInNotice: "Sign in to Poe to start a chat.",
});
