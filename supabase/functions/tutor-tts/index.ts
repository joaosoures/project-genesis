import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders, DEFAULT_VOICE, json, MODELS, requireUser, VOICES } from "../_shared/tutorCommon.ts";

const MAX_TEXT_CHARS = 900; // frases agrupadas (até ~2-3 frases)

serve(async (req) => {
  const t0 = Date.now();
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

    const denied = await requireUser(req);
    if (denied) return denied;

    const body = await req.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, MAX_TEXT_CHARS) : "";
    if (!text) return json({ error: "Texto vazio." }, 400);

    const key = Deno.env.get("ADM_OQIA_KEY")?.trim();
    if (!key) return json({ error: "Voz indisponível.", code: "AI_KEY_MISSING" }, 503);

    // Voz: só aceita as da lista; senão usa a padrão
    const requested = typeof body?.voice === "string" ? body.voice.trim().toLowerCase() : "";
    const fallback = Deno.env.get("TUTOR_VOICE")?.trim().toLowerCase() || DEFAULT_VOICE;
    const voice = (VOICES as readonly string[]).includes(requested) ? requested : fallback;

    const expressive = body?.style === "expressiva";
    const payload: Record<string, unknown> = {
      model: expressive ? MODELS.ttsExpressive : MODELS.tts,
      input: text,
      voice,
      response_format: "mp3",
    };
    if (expressive) {
      // Menos estabilidade + mais estilo = entonação mais variada
      payload.provider = { options: { elevenlabs: { voice_settings: { stability: 0.35, style: 0.55 } } } };
    }

    const res = await fetch("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "X-Title": "OQ Falta - Tutor de Voz",
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok || !res.body) {
      console.error("[tutor-tts] falha OpenRouter", res.status, voice, expressive ? "expressiva" : "rapida");
      return json({ error: "Não consegui gerar a voz.", code: "TTS_FAILED" }, 502);
    }

    return new Response(res.body, {
      headers: { ...corsHeaders, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } finally {
    console.log(`[tutor-tts] ms=${Date.now() - t0}`);
  }
});
