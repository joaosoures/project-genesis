import { afterEach, describe, expect, it, vi } from "vitest";
import { queryVariants, searchMedicalImage, searchMedicalImages } from "@/lib/tutor/medicalImage";

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = (data: unknown) => ({ ok: true, json: async () => data });
const empty = { query: { pages: {}, search: [] } };

/** Simula as três chamadas da Wikimedia pelo formato da URL. */
function mockWikimedia(handlers: {
  search?: (q: string) => { title: string }[];
  lead?: unknown;
  inside?: unknown;
  commons?: (q: string) => unknown;
}) {
  return vi.fn(async (url: string) => {
    const u = new URL(url);
    const p = u.searchParams;
    if (u.hostname === "commons.wikimedia.org") return ok(handlers.commons?.(p.get("gsrsearch") ?? "") ?? empty);
    if (p.get("list") === "search") return ok({ query: { search: handlers.search?.(p.get("srsearch") ?? "") ?? [] } });
    if (p.get("prop") === "pageimages") return ok(handlers.lead ?? empty);
    if (p.get("generator") === "images") return ok(handlers.inside ?? empty);
    return ok(empty);
  });
}

describe("queryVariants", () => {
  it("gera variações do termo específico ao geral, sem palavras vazias", () => {
    const v = queryVariants("hepatocystic triangle critical view of safety | gallbladder anatomy");
    expect(v[0]).toBe("hepatocystic triangle critical view of safety");
    expect(v).toContain("hepatocystic triangle critical");
    expect(v).toContain("hepatocystic triangle");
    expect(v).toContain("gallbladder anatomy");
  });
});

describe("filtro de ícones", () => {
  it("não descarta imagens médicas com palavras parecidas", async () => {
    vi.stubGlobal("fetch", mockWikimedia({
      commons: () => ({
        query: {
          pages: {
            1: { index: 1, title: "File:Commons-logo.svg", imageinfo: [{ thumburl: "https://img.test/logo", url: "https://img.test/logo-full" }] },
            2: { index: 2, title: "File:Silicone_breast_implant.jpg", imageinfo: [{ thumburl: "https://img.test/si", url: "https://img.test/si-full" }] },
            3: { index: 3, title: "File:Ultrasound_gallbladder.jpg", imageinfo: [{ thumburl: "https://img.test/us", url: "https://img.test/us-full" }] },
          },
        },
      }),
    }));
    const images = await searchMedicalImages("implant ultrasound");
    expect(images.map((i) => i.full)).toEqual(["https://img.test/si-full", "https://img.test/us-full"]);
  });
});

describe("searchMedicalImages", () => {
  it("junta a imagem do artigo, a da Commons e as de dentro do artigo, filtrando ícones", async () => {
    vi.stubGlobal("fetch", mockWikimedia({
      search: () => [{ title: "Cholecystitis" }],
      lead: { query: { pages: { 1: { title: "Cholecystitis", thumbnail: { source: "https://img.test/lead.jpg" }, original: { source: "https://img.test/lead-full.jpg" } } } } },
      inside: {
        query: {
          pages: {
            2: { title: "File:Commons-logo.svg", imageinfo: [{ thumburl: "https://img.test/logo", url: "https://img.test/logo-full", mime: "image/svg+xml", width: 1024, height: 1376 }] },
            3: { title: "File:Cholecystitis_ultrasound.jpg", imageinfo: [{ thumburl: "https://img.test/us", url: "https://img.test/us-full", mime: "image/jpeg", width: 800, height: 600 }] },
            4: { title: "File:Tiny.png", imageinfo: [{ thumburl: "https://img.test/tiny", url: "https://img.test/tiny-full", mime: "image/png", width: 40, height: 40 }] },
          },
        },
      },
      commons: () => ({
        query: { pages: { 9: { index: 1, title: "File:Gallbladder-diagram.png", imageinfo: [{ thumburl: "https://img.test/c", url: "https://img.test/c-full" }] } } },
      }),
    }));

    const images = await searchMedicalImages("cholecystitis ultrasound | cholecystitis");
    expect(images.map((i) => i.full)).toEqual([
      "https://img.test/lead-full.jpg",
      "https://img.test/c-full",
      "https://img.test/us-full",
    ]);
    expect(images[1]).toMatchObject({ title: "Gallbladder diagram", source: "Wikimedia Commons" });
    expect(images.some((i) => i.full.includes("logo") || i.full.includes("tiny"))).toBe(false);
  });

  it("tenta termos mais gerais quando o específico não acha nada", async () => {
    vi.stubGlobal("fetch", mockWikimedia({
      commons: (q) => q === "gallbladder anatomy"
        ? { query: { pages: { 1: { index: 1, title: "File:Gallbladder.png", imageinfo: [{ thumburl: "https://img.test/g", url: "https://img.test/g-full" }] } } } }
        : empty,
    }));

    const first = await searchMedicalImage("hepatocystic triangle critical view of safety | gallbladder anatomy");
    expect(first).toMatchObject({ full: "https://img.test/g-full", source: "Wikimedia Commons" });
  });

  it("devolve lista vazia quando nenhuma fonte tem imagem", async () => {
    vi.stubGlobal("fetch", mockWikimedia({}));
    await expect(searchMedicalImages("nothing here")).resolves.toEqual([]);
  });

  it("não quebra se uma fonte falhar", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("commons")) throw new Error("rede");
      const p = new URL(url).searchParams;
      if (p.get("list") === "search") return ok({ query: { search: [{ title: "Hypertension" }] } });
      if (p.get("prop") === "pageimages") return ok({ query: { pages: { 1: { title: "Hypertension", thumbnail: { source: "https://img.test/h.jpg" } } } } });
      return ok(empty);
    }));
    const images = await searchMedicalImages("hypertension");
    expect(images[0]).toMatchObject({ thumb: "https://img.test/h.jpg", source: "Wikipedia" });
  });
});
