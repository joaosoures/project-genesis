export interface MedicalImage {
  thumb: string;   // versão redimensionada para o card
  full: string;    // original, para ampliar
  title: string;   // nome legível da imagem
  source: "Wikipedia" | "Wikimedia Commons";
}

/*
 * Busca de imagens 100% no navegador, sem chave e sem salvar nada.
 * Fontes abertas da Wikimedia, chamadas com origin=* (CORS liberado).
 *
 * Estratégia:
 *  1. O tutor manda "termo específico | termo geral".
 *  2. Para cada termo, gera variações mais curtas (sem palavras vazias).
 *  3. Em cada variação, consulta em paralelo:
 *     - imagem principal do artigo da Wikipedia mais relevante;
 *     - imagens de dentro desse artigo (anatomia, exames);
 *     - arquivos da Wikimedia Commons.
 *  4. Para quando juntar `max` imagens ou o tempo acabar.
 */

const WIKI_API = "https://en.wikipedia.org/w/api.php";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const TIME_BUDGET_MS = 6000;

const IMAGE_EXT_RE = /\.(jpe?g|png|svg|webp|gif)$/i;
const IMAGE_MIME_RE = /^image\/(jpeg|png|svg\+xml|webp|gif)$/;
/** Ícones, logos e selos que aparecem em artigos e não ajudam a estudar. */
/** Só palavras inteiras: "sound" não pode bloquear "ultrasound", nem "icon" bloquear "silicone". */
const NOISE_RE =
  /(^|[\s_\-:./(])(logo|icon|icons|symbol|flag|wiki|wikipedia|wiktionary|commons|question|ambox|portal|disambig|padlock|stub|nuvola|crystal|edit-clear|text-x|folder|speaker|loudspeaker|sound-icon|locator|barnstar|emblem|cc-by|copyright|signature)(?=[\s_\-./)]|$)/i;

const STOP_WORDS = new Set([
  "a", "an", "the", "of", "and", "or", "in", "on", "with", "for", "to", "by", "at", "from",
  "de", "da", "do", "das", "dos", "e", "em", "na", "no", "com", "para", "por",
]);

/* ---------- utilitários ---------- */

function prettyTitle(raw: string) {
  return raw
    .replace(/^(File|Arquivo|Ficheiro):/i, "")
    .replace(IMAGE_EXT_RE, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Páginas da API vêm num objeto sem ordem; `index` é a posição na busca. */
function byRank<T extends { index?: number }>(pages: T[]) {
  return [...pages].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
}

function words(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w));
}

/** "hepatocystic triangle critical view of safety" → variações do mais longo ao mais curto. */
export function queryVariants(query: string): string[] {
  const terms = query.split("|").map((t) => t.trim()).filter(Boolean);
  const out: string[] = [];
  const push = (v: string) => {
    const clean = v.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  for (const term of terms) {
    const w = words(term);
    push(term);
    if (w.length > 3) push(w.slice(0, 3).join(" "));
    if (w.length > 2) push(w.slice(0, 2).join(" "));
  }
  // Último recurso: as duas palavras mais longas do primeiro termo
  const first = words(terms[0] ?? "");
  if (first.length > 2) push([...first].sort((a, b) => b.length - a.length).slice(0, 2).join(" "));
  return out.slice(0, 6);
}

/** Relevância simples: quantas palavras do termo aparecem no nome do arquivo. */
function relevance(title: string, query: string) {
  const name = title.toLowerCase();
  return words(query).reduce((score, w) => score + (name.includes(w) ? 1 : 0), 0);
}

async function getJson(url: string, signal?: AbortSignal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const qs = (params: Record<string, string | number>) =>
  "?" + Object.entries({ ...params, format: "json", origin: "*" })
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

/* ---------- fontes ---------- */

/** Títulos dos artigos mais relevantes da Wikipedia. */
async function wikiArticles(query: string, signal?: AbortSignal): Promise<string[]> {
  const data = await getJson(WIKI_API + qs({ action: "query", list: "search", srsearch: query, srlimit: 2, srnamespace: 0 }), signal);
  return (data?.query?.search ?? []).map((r: { title: string }) => r.title);
}

/** Imagem principal (a do topo) dos artigos. */
async function wikiLeadImages(titles: string[], signal?: AbortSignal): Promise<MedicalImage[]> {
  if (!titles.length) return [];
  const data = await getJson(
    WIKI_API + qs({ action: "query", titles: titles.join("|"), prop: "pageimages", piprop: "thumbnail|original", pithumbsize: 800 }),
    signal,
  );
  const pages = Object.values<any>(data?.query?.pages ?? {});
  return titles
    .map((t) => pages.find((p) => p.title === t))
    .filter((p) => p?.thumbnail?.source && !NOISE_RE.test(p.thumbnail.source))
    .map((p) => ({
      thumb: p.thumbnail.source,
      full: p.original?.source ?? p.thumbnail.source,
      title: String(p.title),
      source: "Wikipedia" as const,
    }));
}

/** Imagens de dentro do artigo (anatomia, ultrassom, TC...). */
async function wikiArticleImages(titles: string[], query: string, signal?: AbortSignal): Promise<MedicalImage[]> {
  if (!titles.length) return [];
  const data = await getJson(
    WIKI_API + qs({
      action: "query",
      titles: titles[0],
      generator: "images",
      gimlimit: 40,
      prop: "imageinfo",
      iiprop: "url|size|mime",
      iiurlwidth: 800,
    }),
    signal,
  );
  return Object.values<any>(data?.query?.pages ?? {})
    .map((p) => ({ title: String(p.title), info: p.imageinfo?.[0] }))
    .filter(({ title, info }) =>
      info?.thumburl &&
      IMAGE_MIME_RE.test(info.mime ?? "") &&
      !NOISE_RE.test(title) &&
      (info.width ?? 0) >= 220 &&
      (info.height ?? 0) >= 160,
    )
    .sort((a, b) => relevance(b.title, query) - relevance(a.title, query))
    .slice(0, 4)
    .map(({ title, info }) => ({
      thumb: info.thumburl,
      full: info.url,
      title: prettyTitle(title),
      source: "Wikipedia" as const,
    }));
}

/** Arquivos da Wikimedia Commons. */
async function commonsImages(query: string, signal?: AbortSignal): Promise<MedicalImage[]> {
  const data = await getJson(
    COMMONS_API + qs({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: 6,
      gsrlimit: 12,
      prop: "imageinfo",
      iiprop: "url|mime",
      iiurlwidth: 800,
    }),
    signal,
  );
  return byRank(Object.values<any>(data?.query?.pages ?? {}))
    .filter((p) => IMAGE_EXT_RE.test(p.title) && p.imageinfo?.[0]?.thumburl && !NOISE_RE.test(p.title))
    .slice(0, 4)
    .map((p) => ({
      thumb: p.imageinfo[0].thumburl,
      full: p.imageinfo[0].url,
      title: prettyTitle(String(p.title)),
      source: "Wikimedia Commons" as const,
    }));
}

/** Todas as fontes de uma variação, em paralelo. Falha de uma não derruba as outras. */
async function searchVariant(query: string, signal?: AbortSignal): Promise<MedicalImage[]> {
  const settle = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const articlesP = settle(wikiArticles(query, signal));
  const [lead, inside, commons] = await Promise.all([
    articlesP.then((titles) => settle(wikiLeadImages(titles, signal))),
    articlesP.then((titles) => settle(wikiArticleImages(titles, query, signal))),
    settle(commonsImages(query, signal)),
  ]);
  // Ordem: foto principal do artigo, melhor da Commons, depois o resto intercalado
  const ordered: MedicalImage[] = [];
  const queues = [lead, commons, inside];
  while (queues.some((q) => q.length)) {
    for (const q of queues) {
      const next = q.shift();
      if (next) ordered.push(next);
    }
  }
  return ordered;
}

/* ---------- API pública ---------- */

/** Até `max` imagens úteis para o termo pedido pelo tutor. */
export async function searchMedicalImages(query: string, signal?: AbortSignal, max = 3): Promise<MedicalImage[]> {
  const found: MedicalImage[] = [];
  const seen = new Set<string>();
  const deadline = Date.now() + TIME_BUDGET_MS;

  for (const variant of queryVariants(query)) {
    if (signal?.aborted || Date.now() > deadline) break;
    for (const img of await searchVariant(variant, signal)) {
      const key = img.full.split("?")[0];
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(img);
      if (found.length >= max) return found;
    }
    // Já achou algo bom e a próxima variação seria mais genérica: para aqui
    if (found.length >= 2) break;
  }
  return found;
}

/** Compatibilidade: só a primeira imagem. */
export async function searchMedicalImage(query: string, signal?: AbortSignal): Promise<MedicalImage | null> {
  const [first] = await searchMedicalImages(query, signal, 1);
  return first ?? null;
}
