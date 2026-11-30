import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function authError(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function authenticateAssistant(
  request: Request,
  signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
): Promise<{ userId: string; supabase: SupabaseClient } | Response> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return authError("请登录后使用阅读助手。", 401);
  const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!project || !key) return authError("请先配置 Supabase 项目。", 503);
  try {
    const supabase = createClient(project, key, {
      auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` }, fetch: (input, init) => fetch(input, { ...init, signal }) },
    });
    const { data, error } = await supabase.auth.getUser(token);
    signal.throwIfAborted();
    if (error && (!error.status || error.status >= 500)) return authError("暂时无法确认登录状态，请重试。", 502);
    if (error || !data.user) return authError("登录已失效，请重新登录。", 401);
    return { userId: data.user.id, supabase };
  } catch {
    return signal.aborted ? authError("验证登录超时，请重试。", 504) : authError("暂时无法确认登录状态，请重试。", 502);
  }
}
