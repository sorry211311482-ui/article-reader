import { Resolver } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { checkServerIdentity } from "node:tls";
import { Readability } from "@mozilla/readability";
import { createClient } from "@supabase/supabase-js";
import ipaddr from "ipaddr.js";
import { JSDOM, VirtualConsole } from "jsdom";
import type { WebBlock } from "../../reader-types";

export const runtime = "nodejs";
const maxBytes = 3 * 1024 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);

class ImportError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function publicUrl(value: string, base?: URL) {
  try {
    const url = new URL(value, base);
    const host = url.hostname.replace(/\.$/, "");
    if (url.href.length > 2048 || url.protocol !== "https:" || url.username ||
      url.password || url.port || !host.includes(".") || ipaddr.isValid(host) ||
      !/^[a-z0-9.-]+$/i.test(host)) throw new Error();
    url.hostname = host;
    url.hash = "";
    return url;
  } catch {
    throw new ImportError(400, "请输入公开网站的 HTTPS 文章地址。");
  }
}

const reservedIpv4 = ["192.0.0.0", "192.88.99.0"].map(address => ipaddr.IPv4.parse(address));
const globalIpv6 = ipaddr.IPv6.parse("2000::");
const protocolIpv6 = ipaddr.IPv6.parse("2001::");
const documentationIpv6 = ipaddr.IPv6.parse("3fff::");

function isPublicAddress(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== "unicast") return false;
  if (ip instanceof ipaddr.IPv4) return reservedIpv4.every(range => !ip.match(range, 24));
  return ip.match(globalIpv6, 3) && !ip.match(protocolIpv6, 23) && !ip.match(documentationIpv6, 20);
}

async function resolveAddress(host: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const resolver = new Resolver({ timeout: 1500, tries: 2 });
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    signal.throwIfAborted();
    const addresses = answers.flatMap(answer => answer.status === "fulfilled" ? answer.value : []);
    if (!addresses.length || !addresses.every(isPublicAddress)) {
      throw new ImportError(422, "该网站无法解析到公开网络地址。");
    }
    return addresses[0];
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function getResponse(url: URL, address: string, signal: AbortSignal) {
  // Connect to the checked address while preserving certificate validation for the URL host.
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = httpsRequest({
      hostname: address,
      port: 443,
      servername: url.hostname,
      checkServerIdentity: (_, certificate) => checkServerIdentity(url.hostname, certificate),
      path: url.pathname + url.search,
      agent: false,
      signal,
      maxHeaderSize: 32 * 1024,
      headers: { Host: url.host, Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "identity", "User-Agent": "ArticleReader/1.0" },
    }, resolve);
    request.once("error", reject);
    request.end();
  });
}

async function fetchArticle(input: URL, signal: AbortSignal) {
  let url = input;
  for (let hop = 0; hop <= 4; hop++) {
    const response = await getResponse(url, await resolveAddress(url.hostname, signal), signal);
    try {
      const status = response.statusCode ?? 0;
      if (redirects.has(status)) {
        const location = response.headers.location;
        if (hop === 4 || !location) throw new ImportError(422, "原网页重定向过多或缺少目标地址。");
        url = publicUrl(location, url);
        continue;
      }
      if (status < 200 || status >= 300) throw new ImportError(422, "原站没有返回可读取的网页。");
      const contentType = response.headers["content-type"] ?? "";
      if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType) ||
          !/^(identity)?$/i.test(response.headers["content-encoding"] ?? "")) {
        throw new ImportError(415, "原站返回了暂不支持的网页格式。");
      }
      if (Number(response.headers["content-length"]) > maxBytes) throw new ImportError(413, "网页过大。");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > maxBytes) throw new ImportError(413, "网页过大。");
        chunks.push(chunk);
      }
      return { url, contentType, html: Buffer.concat(chunks) };
    } finally {
      response.destroy();
    }
  }
  throw new ImportError(422, "无法跟随网页重定向。");
}

function textOf(node: Element) { return (node.textContent ?? "").replace(/\s+/g, " ").trim(); }

function extract({ url, contentType, html }: Awaited<ReturnType<typeof fetchArticle>>) {
  const dom = new JSDOM(html, { url: url.href, contentType, virtualConsole: new VirtualConsole() });
  try {
    const article = new Readability(dom.window.document, { maxElemsToParse: 30000 }).parse();
    const title = article?.title?.replace(/\s+/g, " ").trim().slice(0, 500);
    if (!article?.content || !title) throw new ImportError(422, "没有找到可阅读的正文。");
    const fragment = JSDOM.fragment(article.content);
    fragment.querySelectorAll("script,style,form,iframe,object,embed,svg,template,noscript").forEach(node => node.remove());
    const blocks: WebBlock[] = [];
    const id = () => "b" + (blocks.length + 1);
    const addImage = (element: Element) => {
      for (const attribute of ["src", "data-src"]) {
        const value = element.getAttribute(attribute);
        if (!value) continue;
        try {
          blocks.push({ id: id(), type: "image", src: publicUrl(value, url).href, alt: element.getAttribute("alt") ?? "" });
          return;
        } catch (error) {
          if (!(error instanceof ImportError)) throw error;
        }
      }
    };
    const todo = Array.from(fragment.children).reverse();
    while (todo.length) {
      const node = todo.pop()!;
      const tag = node.localName.toLowerCase();
      const text = tag === "pre" ? node.textContent ?? "" : textOf(node);
      if (/^h[1-6]$/.test(tag)) {
        if (text) blocks.push({ id: id(), type: "heading", level: Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6, text });
      } else if (tag === "img") {
        addImage(node);
      } else if (tag === "table") {
        const rows = Array.from((node as HTMLTableElement).rows, row => Array.from(row.cells, textOf));
        if (rows.length) blocks.push({ id: id(), type: "table", rows });
      } else if (tag === "pre" || ["p", "li", "blockquote", "figcaption", "dt", "dd"].includes(tag)) {
        const type = tag === "pre" ? "code" : tag === "blockquote" ? "quote" : "paragraph";
        if (text.trim()) blocks.push({ id: id(), type, text });
        node.querySelectorAll("img").forEach(addImage);
      } else {
        const children = Array.from(node.children);
        if (children.length) todo.push(...children.reverse());
        else if (text && ["div", "section", "article"].includes(tag)) blocks.push({ id: id(), type: "paragraph", text });
      }
      if (blocks.length > 2000) throw new ImportError(413, "文章段落数量超出上限。");
    }
    if (!blocks.some(block => block.type === "paragraph" || block.type === "code" || block.type === "table" || block.type === "quote")) {
      throw new ImportError(422, "没有找到可阅读的正文。");
    }
    return { url: url.href, title, blocks };
  } finally {
    dom.window.close();
  }
}

async function readUrl(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ImportError(400, "请提供网页地址。");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) {
        void reader.cancel().catch(() => undefined);
        throw new ImportError(413, "导入请求过大。");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { url?: unknown } | null;
    if (typeof body?.url === "string") return publicUrl(body.url.trim());
  } catch (error) {
    if (error instanceof ImportError) throw error;
  }
  throw new ImportError(400, "请提供有效的网页地址。");
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!project || !key) return json({ error: "请先配置 Supabase 项目。" }, 503);
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return json({ error: "请登录后导入文章。" }, 401);
  const deadline = AbortSignal.timeout(12000);
  const signal = AbortSignal.any([request.signal, deadline]);
  try {
    const supabase = createClient(project, key, {
      auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal }) },
    });
    const { data, error } = await supabase.auth.getUser(token);
    signal.throwIfAborted();
    if (error || !data.user) return json({ error: "请重新登录后导入文章。" }, 401);
    return json(extract(await fetchArticle(await readUrl(request), signal)));
  } catch (error) {
    if (error instanceof ImportError) return json({ error: error.message }, error.status);
    if (deadline.aborted) return json({ error: "导入超时，请重试。" }, 504);
    return json({ error: "暂时无法导入网页，请检查链接或稍后重试。" }, 422);
  }
}
