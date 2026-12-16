// Shared TypeScript contract for MV3 content scripts and service worker.
// Scripts load in manifest.json order inside Chrome/Firefox isolated world:
//   core/config.js -> core/antislop-data.js -> core/parser.js -> core/guard.js -> [core/generic-provider.js] -> providers/<site>.js -> core/camouflage.js -> core/overlay.js -> core/main.js

type DiagFn = (event?: string, data?: Record<string, any>) => void;

interface ProviderInitOpts {
  diag?: DiagFn;
}

interface SystemPromptOpts {
  siteName?: string;
  customPrompt?: string;
  providerNotes?: string;
  targetServer?: string;
  targetName?: string;
  skills?: Array<{ name: string; description?: string; path?: string }>;
  globalSkills?: Array<{ name: string; description?: string; path?: string }>;
  workspaceInfo?: { name?: string; path?: string; is_git_repository?: boolean } | null;
  globalRules?: string;
  workspaceRules?: string;
  connectedServers?: Array<{ id: string; tools?: number; alive?: boolean }>;
  maxSystemPromptChars?: number;
  antislopRules?: string;
}

interface BridgeReply {
  ok?: boolean;
  kind?: string;
  sent?: boolean;
  text?: string;
  images?: Array<{ data: string; mimeType: string }>;
  tools?: any[];
  servers?: any[];
  studio?: boolean | null;
  studioApp?: boolean | null;
  studioProc?: boolean | null;
  alive?: boolean;
  error?: string;
  [key: string]: any;
}

interface ZSProviderAPI {
  id: string;
  displayName: string;
  supportsVision?: boolean;
  timings: Record<string, number>;
  thinkingSel?: string;
  chipAtItemLevel?: boolean;
  chipAlignToReply?: boolean;
  coverPad?: number;
  coverOffsetY?: number;
  reliableCounts?: boolean;
  unstableWarning?: string;
  resendSystemEvery?: number;
  resendSystemEveryResults?: number;
  sendCharBudget?: number;
  maxSystemPromptChars?: number;
  sendRetryLimit?: number;
  promptExtra?: string;
  init?: (opts?: ProviderInitOpts) => void;
  [key: string]: any;
}

declare var ZS: Record<string, any>;
declare var ZS_ANTISLOP: Record<string, any>;
declare var ZSParse: Record<string, any>;
declare var ZSGuard: Record<string, any>;
declare var ZSGenericProvider: Record<string, any>;
declare var ZSCamouflage: Record<string, any>;
declare var ZSOverlay: Record<string, any>;
declare var ZSProvider: ZSProviderAPI;
declare function importScripts(...urls: string[]): void;

interface Window {
  __zsDiag?: unknown[];
  __zsBridge?: unknown;
  __zsQwenNet?: any;
  __zsChatgptCm?: any;
}
