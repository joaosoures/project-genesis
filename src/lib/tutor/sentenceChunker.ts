/** Tag que o tutor usa para pedir uma imagem. Nunca é lida em voz alta. */
const IMG_TAG_RE = /\[IMG:\s*([^\]]+)\]/gi;
const SENTENCE_END_RE = /^[\s\S]*?(?:[.!?…]+["”»)]?\s+|\n{2,})/;
const FIRST_SOFT_END_RE = /^[\s\S]{40,}?(?:,|:)\s+/;
const MIN_SPEECH_CHARS = 28;
const FIRST_MIN_SPEECH_CHARS = 12;

export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[IMG:[^\]]*\]/gi, " ")
    .replace(/\[IMG[^\]]*$/i, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/\|/g, " ")
    .replace(/[*_`~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Início de tag ainda incompleto no fim do texto: "[", "[I", "[IMG", "[IMG: vesi…". */
const PARTIAL_TAG_RE = /\[(?:I(?:M(?:G(?::[^\]]*)?)?)?)?$/i;

export function cleanForDisplay(text: string): string {
  return text
    .replace(IMG_TAG_RE, "")
    .replace(PARTIAL_TAG_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

export function extractImageQueries(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(IMG_TAG_RE)) {
    const q = match[1].trim();
    if (q && !found.includes(q)) found.push(q);
  }
  return found;
}

export interface SentenceChunk {
  sentences: string[];
  rest: string;
}

export function takeSentences(buffer: string, isFirst = false, final = false): SentenceChunk {
  const sentences: string[] = [];
  let rest = buffer;
  let pending = "";

  for (;;) {
    const regularMatch = rest.match(SENTENCE_END_RE);
    const softMatch = isFirst ? rest.match(FIRST_SOFT_END_RE) : null;
    const useSoft = !!softMatch && (!regularMatch || softMatch[0].length < regularMatch[0].length);
    const match = useSoft ? softMatch : regularMatch;
    if (!match) break;
    pending += match[0];
    rest = rest.slice(match[0].length);
    const minimum = useSoft ? FIRST_MIN_SPEECH_CHARS : MIN_SPEECH_CHARS;
    if (cleanForSpeech(pending).length >= minimum) {
      sentences.push(pending);
      pending = "";
      isFirst = false;
    }
  }

  if (final) {
    pending += rest;
    rest = "";
    if (cleanForSpeech(pending)) sentences.push(pending);
    pending = "";
  }
  return { sentences: sentences.map(cleanForSpeech).filter(Boolean), rest: pending + rest };
}
