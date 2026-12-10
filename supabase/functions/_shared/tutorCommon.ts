import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Modelos usados pelo tutor. Todos passam pela OpenRouter, com a chave ADM_OQIA_KEY.
export const MODELS = {
  llm: "google/gemini-3.5-flash-lite",
  stt: "elevenlabs/scribe-v2-medical",
  tts: "elevenlabs/eleven-v4-turbo",               // estilo "rápida"
  ttsExpressive: "elevenlabs/eleven-v3-conversational", // estilo "expressiva"
};

// As 21 vozes que a OpenRouter aceita para os modelos ElevenLabs.
export const VOICES = [
  "george", "sarah", "adam", "alice", "bella", "bill", "brian", "callum", "charlie", "chris", "daniel",
  "eric", "harry", "jessica", "laura", "liam", "lily", "matilda", "river", "roger", "will",
] as const;

// Nome de voz premade da OpenRouter (ex.: "george"). Pode ser trocado por TUTOR_VOICE.
export const DEFAULT_VOICE = "george";

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Valida o JWT do usuário logado. Retorna uma Response de erro, ou null se estiver ok. */
export async function requireUser(req: Request): Promise<Response | null> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Autenticação obrigatória.", code: "UNAUTHORIZED" }, 401);
  }
  const token = authHeader.replace("Bearer ", "");
  const client = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    return json({ error: "Sessão inválida.", code: "UNAUTHORIZED" }, 401);
  }
  return null;
}
