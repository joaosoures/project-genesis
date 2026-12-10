import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders, DEFAULT_VOICE, json, MODELS, requireUser } from "../_shared/tutorCommon.ts";

const MAX_TEXT_CHARS = 600; // cada chamada é uma frase curta

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const denied = await requireUser(req);
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, MAX_TEXT_CHARS) : "";
  if (!text) return json({ error: "Texto vazio." }, 400);

  const key = Deno.env.get("ADM_OQIA_KEY")?.trim();
  if (!key) return json({ error: "Voz indisponível.", code: "AI_KEY_MISSING" }, 503);

  const voice = Deno.env.get("TUTOR_VOICE")?.trim() || DEFAULT_VOICE;

  // Síntese pela OpenRouter (POST /audio/speech). Com response_format "mp3" o corpo já é um MP3 tocável.
  const res = await fetch("https://openrouter.ai/api/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "X-Title": "OQ Falta - Tutor de Voz",
    },
    body: JSON.stringify({
      model: MODELS.tts,
      input: text,
      voice,
      response_format: "mp3",
    }),
  });

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    console.error("[tutor-tts] falha OpenRouter", res.status, detail.slice(0, 300));
    return json({ error: "Não consegui gerar a voz.", code: "TTS_FAILED" }, 502);
  }

  return new Response(res.body, {
    headers: { ...corsHeaders, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
  });
});
