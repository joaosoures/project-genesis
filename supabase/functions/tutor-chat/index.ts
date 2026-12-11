import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders, json, MODELS, requireUser } from "../_shared/tutorCommon.ts";
import { buildTutorSystemPrompt } from "../_shared/tutorPrompts.ts";

const MAX_SUMMARY_CHARS = 120_000;
const MAX_HISTORY = 12;
const MAX_MESSAGE_CHARS = 4_000;

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

serve(async (req) => {
  const t0 = Date.now();
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

    const denied = await requireUser(req);
    if (denied) return denied;

    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.messages)) {
      return json({ error: "Payload inválido." }, 400);
    }

    const apiKey = Deno.env.get("ADM_OQIA_KEY")?.trim();
    if (!apiKey) return json({ error: "Serviço de IA indisponível.", code: "AI_KEY_MISSING" }, 503);

    const messages: ChatMessage[] = body.messages
      .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string")
      .slice(-MAX_HISTORY)
      .map((m: ChatMessage) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));

    if (messages.length === 0 || messages[messages.length - 1].role !== "user") {
      return json({ error: "A última mensagem precisa ser do usuário." }, 400);
    }

    const system = buildTutorSystemPrompt({
      summary: String(body.summary ?? "").slice(0, MAX_SUMMARY_CHARS),
      currentSection: typeof body.currentSection === "string" ? body.currentSection.slice(0, 200) : "",
      selectedText: typeof body.selectedText === "string" ? body.selectedText.slice(0, 2_000) : "",
    });

    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "OQ Falta - Tutor de Voz",
      },
      body: JSON.stringify({
        model: MODELS.llm,
        stream: true,
        provider: { sort: "latency" },
        temperature: 0.8, // mais variação de vocabulário; o conteúdo segue preso ao resumo
        max_tokens: 700,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });

    if (!upstream.ok || !upstream.body) {
      console.error("[tutor-chat] falha no OpenRouter", upstream.status);
      return json({ error: "O tutor não respondeu. Tente novamente.", code: "LLM_FAILED" }, 502);
    }

    return new Response(upstream.body, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      },
    });
  } finally {
    console.log(`[tutor-chat] ms=${Date.now() - t0}`);
  }
});
