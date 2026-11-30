import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { DocumentInfo, OpenDocument, Position, WebBlock } from "./reader-types";

const bucket = "reader-pdfs";
const documentFields = "id,title,kind,source_url";

export function connectCloud() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key ? createClient(url, key) : null;
}

export async function listDocuments(client: SupabaseClient): Promise<DocumentInfo[]> {
  const { data, error } = await client.from("documents").select(documentFields).order("created_at", { ascending: false });
  if (error) throw new Error("无法读取文献库，请检查云端连接和数据库迁移。");
  return data as DocumentInfo[];
}

function latestVersion<Fields extends string>(client: SupabaseClient, id: string, fields: Fields) {
  return client.from("document_versions").select(fields).eq("document_id", id)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1);
}

async function signPdf(client: SupabaseClient, path: string) {
  const { data, error } = await client.storage.from(bucket).createSignedUrl(path, 60 * 60);
  if (error) throw new Error("无法读取 PDF 文件，请重新打开文献。");
  return data.signedUrl;
}

export async function getPdfCoverUrl(client: SupabaseClient, documentId: string, signal: AbortSignal) {
  const { data, error } = await latestVersion(client, documentId, "file_path")
    .eq("kind", "pdf").abortSignal(signal).single();
  signal.throwIfAborted();
  if (error || typeof data?.file_path !== "string") throw new Error("无法读取 PDF 封面。");
  return signPdf(client, data.file_path);
}

export async function openDocument(client: SupabaseClient, document: DocumentInfo): Promise<OpenDocument> {
  const [versions, progress] = await Promise.all([
    latestVersion(client, document.id, "id,file_path,web_blocks").single(),
    client.from("reading_progress").select("version_id,page,block_id").eq("document_id", document.id).maybeSingle(),
  ]);
  if (versions.error || progress.error) throw new Error("无法读取内容或阅读进度，请重试。");
  const version = versions.data;
  const saved = progress.data?.version_id === version.id ? progress.data : undefined;
  const common = { ...document, versionId: version.id as string };
  if (document.kind === "web" && Array.isArray(version.web_blocks)) {
    return { ...common, kind: "web", blocks: version.web_blocks as WebBlock[], initialBlock: saved?.block_id ?? undefined };
  }
  if (document.kind === "pdf" && typeof version.file_path === "string") {
    const pdfUrl = await signPdf(client, version.file_path);
    return { ...common, kind: "pdf", pdfUrl, initialPage: saved?.page ?? 1 };
  }
  throw new Error("文献版本缺少可阅读的内容。");
}

async function findImport(client: SupabaseClient, kind: DocumentInfo["kind"], sourceKey: string) {
  const { data, error } = await client.from("documents").select(documentFields)
    .eq("kind", kind).eq("source_key", sourceKey).maybeSingle();
  if (error) throw new Error("无法检查是否重复导入。");
  return data as DocumentInfo | null;
}

export async function importPdf(client: SupabaseClient, owner: string, file: File): Promise<DocumentInfo> {
  if (!file.size || file.size > 25 * 1024 * 1024) throw new Error("请选择不超过 25 MB 的 PDF 文件。");
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF-")) throw new Error("文件没有有效的 PDF 标记。");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sourceKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const previous = await findImport(client, "pdf", sourceKey);
  if (previous) return previous;
  const id = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const title = file.name.replace(/\.pdf$/i, "").trim().slice(0, 500) || "未命名 PDF";
  const path = owner + "/" + id + "/" + versionId + "/original.pdf";
  const upload = await client.storage.from(bucket).upload(path, file, { contentType: "application/pdf", upsert: false });
  if (upload.error) throw new Error("PDF 上传失败，请检查云端文件存储后重试。");
  const { error } = await client.rpc("create_reader_document", {
    document_id: id, version_id: versionId, source_kind: "pdf", document_title: title,
    document_key: sourceKey, pdf_path: path,
  });
  if (error) {
    // Clean up after a definite PostgreSQL rejection. A lost response may follow a commit.
    if (/^[0-9A-Z]{5}$/.test(error.code)) await client.storage.from(bucket).remove([path]);
    const existing = await findImport(client, "pdf", sourceKey);
    if (existing) return existing;
    throw new Error("无法保存 PDF 文献，请重试。");
  }
  return { id, kind: "pdf", title, source_url: null };
}

export async function importWeb(client: SupabaseClient, session: Session, url: string): Promise<DocumentInfo> {
  const response = await fetch("/api/import-web", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify({ url }),
  });
  const article = await response.json().catch(() => null) as { error?: string; url?: string; title?: string; blocks?: WebBlock[] } | null;
  if (!response.ok || !article?.url || !article.title || !Array.isArray(article.blocks)) {
    throw new Error(article?.error ?? "无法导入此网页，请重试。");
  }
  const previous = await findImport(client, "web", article.url);
  if (previous) return previous;
  const id = crypto.randomUUID();
  const { error } = await client.rpc("create_reader_document", {
    document_id: id, version_id: crypto.randomUUID(), source_kind: "web", document_title: article.title,
    document_key: article.url, document_url: article.url, blocks: article.blocks,
  });
  if (error) {
    const existing = await findImport(client, "web", article.url);
    if (existing) return existing;
    throw new Error("网页正文已提取，但保存失败，请重试。");
  }
  return { id, kind: "web", title: article.title, source_url: article.url };
}

export async function savePosition(client: SupabaseClient, owner: string, document: OpenDocument, position: Position) {
  if (document.kind !== position.kind) throw new Error("阅读位置与文献类型不符。");
  const { error } = await client.from("reading_progress").upsert({
    owner_id: owner,
    document_id: document.id,
    version_id: document.versionId,
    kind: position.kind,
    page: position.kind === "pdf" ? position.page : null,
    block_id: position.kind === "web" ? position.blockId : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "owner_id,document_id" }).select("document_id").single();
  if (error) throw new Error("阅读进度同步失败。");
}
