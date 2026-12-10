/** Tag que o tutor usa para pedir uma imagem. Nunca é lida em voz alta. */
const IMG_TAG_RE = /\[IMG:\s*([^\]]+)\]/gi;

/** Fim de frase: pontuação seguida de espaço, ou parágrafo. */
const SENTENCE_END_RE = /^[\s\S]*?(?:[.!?…]+["”»)]?\s+|\n{2,})/;

/** Mínimo de caracteres para não gerar áudio de uma palavra solta ("Sim."). */
const MIN_SPEECH_CHARS = 28;

/** Remove markdown e tags para o texto ficar natural na voz. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[IMG:[^\]]*\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/\|/g, " ")
    .replace(/[*_`~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Texto para exibir no chat: sem a tag de imagem. */
export function cleanForDisplay(text: string): string {
  return text.replace(IMG_TAG_RE, "").replace(/\n{3,}/g, "\n\n").trimEnd();
}

/** Termos de imagem pedidos pelo tutor, sem repetição. */
export function extractImageQueries(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(IMG_TAG_RE)) {
    const q = match[1].trim();
    if (q && !found.includes(q)) found.push(q);
  }
  return found;
}

export interface SentenceChunk {
  /** Frases completas, já limpas e prontas para o TTS. */
  sentences: string[];
  /** Texto ainda incompleto, que deve ser guardado para a próxima chunk. */
  rest: string;
}

/**
 * Quebra o buffer do stream em frases completas.
 * Frases muito curtas são juntadas com a seguinte, para o áudio não ficar picotado.
 * Com `final = true`, devolve tudo que sobrou.
 */
export function takeSentences(buffer: string, final = false): SentenceChunk {
  const sentences: string[] = [];
  let rest = buffer;
  let pending = "";

  for (;;) {
    const match = rest.match(SENTENCE_END_RE);
    if (!match) break;
    pending += match[0];
    rest = rest.slice(match[0].length);
    if (cleanForSpeech(pending).length >= MIN_SPEECH_CHARS) {
      sentences.push(pending);
      pending = "";
    }
  }

  if (final) {
    pending += rest;
    rest = "";
    if (cleanForSpeech(pending)) sentences.push(pending);
    pending = "";
  }

  return {
    sentences: sentences.map(cleanForSpeech).filter(Boolean),
    rest: pending + rest,
  };
}
