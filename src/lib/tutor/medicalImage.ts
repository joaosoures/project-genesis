export interface MedicalImage {
  thumb: string;  // versão redimensionada para o card
  full: string;   // original, para ampliar
  title: string;  // nome do arquivo na Wikimedia Commons
}

const IMAGE_EXT_RE = /\.(jpe?g|png|svg|webp)$/i;

/**
 * Busca a primeira imagem útil na Wikimedia Commons (API pública, sem chave).
 * `origin=*` libera o CORS para chamadas do navegador.
 */
export async function searchMedicalImage(query: string, signal?: AbortSignal): Promise<MedicalImage | null> {
  const url =
    "https://commons.wikimedia.org/w/api.php" +
    `?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
    "&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=800" +
    "&format=json&origin=*";

  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = Object.values<any>(data?.query?.pages ?? {});

  const hit = pages.find((p) => IMAGE_EXT_RE.test(p.title) && p.imageinfo?.[0]?.thumburl);
  if (!hit) return null;

  return {
    thumb: hit.imageinfo[0].thumburl,
    full: hit.imageinfo[0].url,
    title: String(hit.title).replace(/^File:/, ""),
  };
}
