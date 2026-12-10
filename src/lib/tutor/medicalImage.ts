export interface MedicalImage {
  thumb: string;  // versão redimensionada para o card
  full: string;   // original, para ampliar
  title: string;  // nome legível da imagem
}

const IMAGE_EXT_RE = /\.(jpe?g|png|svg|webp|gif)$/i;

/** Páginas da API vêm num objeto sem ordem; `index` é a posição na busca. */
function byRank(pages: any[]) {
  return [...pages].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
}

function prettyTitle(raw: string) {
  return raw
    .replace(/^File:/, "")
    .replace(IMAGE_EXT_RE, "")
    .replace(/[_-]+/g, " ")
    .trim();
}

/** 1) Wikimedia Commons: diagramas e fotos médicas, sem chave. */
async function searchCommons(query: string, signal?: AbortSignal): Promise<MedicalImage | null> {
  const url =
    "https://commons.wikimedia.org/w/api.php" +
    `?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
    "&gsrnamespace=6&gsrlimit=10&prop=imageinfo&iiprop=url&iiurlwidth=800" +
    "&format=json&origin=*";

  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = byRank(Object.values<any>(data?.query?.pages ?? {}));
  const hit = pages.find((p) => IMAGE_EXT_RE.test(p.title) && p.imageinfo?.[0]?.thumburl);
  if (!hit) return null;
  return {
    thumb: hit.imageinfo[0].thumburl,
    full: hit.imageinfo[0].url,
    title: prettyTitle(String(hit.title)),
  };
}

/** 2) Plano B: imagem principal do artigo da Wikipedia mais relevante. */
async function searchWikipedia(query: string, signal?: AbortSignal): Promise<MedicalImage | null> {
  const url =
    "https://en.wikipedia.org/w/api.php" +
    `?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
    "&gsrlimit=5&prop=pageimages&piprop=thumbnail%7Coriginal&pithumbsize=800" +
    "&format=json&origin=*";

  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = byRank(Object.values<any>(data?.query?.pages ?? {}));
  const hit = pages.find((p) => p?.thumbnail?.source);
  if (!hit) return null;
  return {
    thumb: hit.thumbnail.source,
    full: hit.original?.source ?? hit.thumbnail.source,
    title: String(hit.title),
  };
}

/**
 * Busca a imagem mais útil para o termo pedido pelo tutor.
 * Tenta a Commons e, se não houver resultado, a Wikipedia.
 */
export async function searchMedicalImage(query: string, signal?: AbortSignal): Promise<MedicalImage | null> {
  const fromCommons = await searchCommons(query, signal).catch(() => null);
  if (fromCommons) return fromCommons;
  if (signal?.aborted) return null;
  return searchWikipedia(query, signal).catch(() => null);
}
