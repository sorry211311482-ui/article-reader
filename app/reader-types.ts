export type WebBlock = { id: string } & (
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: "paragraph" | "code" | "quote"; text: string }
  | { type: "image"; src: string; alt: string }
  | { type: "table"; rows: string[][] }
);

export type DocumentInfo = {
  id: string;
  title: string;
  kind: "pdf" | "web";
  source_url: string | null;
};

export type Position = { kind: "pdf"; page: number } | { kind: "web"; blockId: string };

export type OpenDocument = DocumentInfo & { versionId: string } & (
  | { kind: "pdf"; pdfUrl: string; initialPage: number }
  | { kind: "web"; blocks: WebBlock[]; initialBlock?: string }
);
