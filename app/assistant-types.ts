export type AssistantModel = { id: string; label: string; vision: boolean };
export type AssistantConfig = { configured: boolean; vision: boolean; models?: AssistantModel[] };
export type AssistantChoice = { provider: "api" | "chatgpt"; model?: string; vision: boolean };
export type ChatGPTStatus = {
  available: boolean;
  connected: boolean;
  models: AssistantModel[];
  plan?: string;
  pending?: boolean;
};

export type ReadingLocation =
  | { kind: "pdf"; page: number }
  | { kind: "web"; blockId?: string };

export type PdfReadingContext = {
  kind: "pdf";
  page: number;
  text: string;
  captureImage?: () => string | undefined;
};

export type ReadingContext = PdfReadingContext | { kind: "web"; blockId?: string };
export type ReadingQuote = { text: string; source: ReadingContext };

export type AssistantMessage = { role: "user" | "assistant"; content: string };
export type AssistantContext =
  | { kind: "pdf"; page: number; text: string; image?: string }
  | { kind: "web"; blockId?: string };

export type AssistantRequest = {
  documentId: string;
  versionId: string;
  messages: AssistantMessage[];
  context: AssistantContext;
  quote?: string;
  provider?: AssistantChoice["provider"];
  model?: string;
};
