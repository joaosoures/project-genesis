import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders, json, MODELS, requireUser } from "../_shared/tutorCommon.ts";

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // ~10 MB cobre bem uma pergunta falada

serve(async (req) => {
  const t0 = Date.now();
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

    const denied = await requireUser(req);
    if (denied) return denied;

    const form = await req.formData().catch(() => null);
    const audio = form?.get("audio");
    if (!(audio instanceof File)) return json({ error: "Envie o áudio no campo 'audio'." }, 400);
    if (audio.size === 0) return json({ error: "Áudio vazio." }, 400);
    if (audio.size > MAX_AUDIO_BYTES) return json({ error: "Áudio muito longo." }, 413);

    const key = Deno.env.get("ADM_OQIA_KEY")?.trim();
    if (!key) return json({ error: "Transcrição indisponível.", code: "AI_KEY_MISSING" }, 503);

    const out = new FormData();
    out.append("file", audio, "fala.webm");
    out.append("model", MODELS.stt);
    out.append("response_format", "json");

    const res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "X-Title": "OQ Falta - Tutor de Voz" },
      body: out,
    });

    if (!res.ok) {
      console.error("[tutor-stt] falha OpenRouter", res.status);
      return json({ error: "Não consegui entender o áudio.", code: "STT_FAILED" }, 502);
    }

    const data = await res.json();
    // Remove eventos de áudio que o Scribe marca entre colchetes/parênteses,
    // ex.: "[instrumental music]", "(risos)". Sobrando só isso, conta como silêncio.
    const text = String(data?.text ?? "")
      .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return json({ text });
  } finally {
    console.log(`[tutor-stt] ms=${Date.now() - t0}`);
  }
});
