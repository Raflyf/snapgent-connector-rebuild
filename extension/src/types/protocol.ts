export interface BridgeServerStatus {
  id: string;
  alive: boolean;
  tools: number;
}

export interface BridgeToolDefinition {
  name: string;
  bare_name: string;
  server: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface BridgeStatusPayload {
  connected: boolean;
  mcpAlive?: boolean;
  tools?: number;
  servers?: BridgeServerStatus[];
  bridgeVersion?: string | null;
  studio?: boolean | null;
  studioApp?: boolean | null;
  studioProc?: boolean | null;
  hasToken?: boolean;
  authRequired?: boolean;
}

export interface BridgeToolResult {
  type: "tool_result";
  id?: string | number | null;
  ok: boolean;
  kind?: string;
  text?: string;
  images?: Array<{ data: string; mimeType: string }>;
  error?: string;
  duplicate?: boolean;
}
