import { authenticateAssistant } from "../../../assistant-auth";
import { codexAccount, isLocalCodexRequest, logoutCodex, startCodexLogin } from "../../../assistant-codex";
import type { ChatGPTStatus } from "../../../assistant-types";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const unavailable: ChatGPTStatus = { available: false, connected: false, models: [] };

function respond(data: object, status = 200) {
  return Response.json(data, { status, headers });
}

function failed(error: unknown) {
  if (error instanceof Error && "status" in error && typeof error.status === "number" &&
      error.status >= 400 && error.status <= 599 && error.message.length <= 200) {
    return respond({ error: error.message }, error.status);
  }
  return respond({ error: "无法连接 ChatGPT，请重试。" }, 502);
}

export async function GET(request: Request) {
  const auth = await authenticateAssistant(request);
  if (auth instanceof Response) return auth;
  if (!isLocalCodexRequest(request)) return respond(unavailable);
  try {
    return respond(await codexAccount(auth.userId, request.signal));
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 503) return respond(unavailable);
    return failed(error);
  }
}

export async function POST(request: Request) {
  if (!isLocalCodexRequest(request)) return respond({ error: "请从本机页间连接 ChatGPT。" }, 403);
  const auth = await authenticateAssistant(request);
  if (auth instanceof Response) return auth;
  const action = await request.json().then(value => value?.action).catch(() => undefined);
  try {
    if (action === "login") return respond({ url: await startCodexLogin(auth.userId) });
    if (action === "logout") {
      await logoutCodex(auth.userId);
      return respond({ connected: false });
    }
    return respond({ error: "无法识别该账号操作。" }, 400);
  } catch (error) { return failed(error); }
}
