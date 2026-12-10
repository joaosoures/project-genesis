import { afterEach, describe, expect, it, vi } from "vitest";
import { searchMedicalImage } from "@/lib/tutor/medicalImage";

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = (data: unknown) => ({ ok: true, json: async () => data });

describe("searchMedicalImage", () => {
  it("returns the best-ranked valid Commons image and skips unsupported file types", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({
      query: {
        pages: {
          1: { index: 1, title: "File:scan.pdf", imageinfo: [{ thumburl: "https://img.test/pdf", url: "https://img.test/pdf-full" }] },
          2: { index: 2, title: "File:scan.tif", imageinfo: [{ thumburl: "https://img.test/tif", url: "https://img.test/tif-full" }] },
          3: { index: 4, title: "File:later.jpg", imageinfo: [{ thumburl: "https://img.test/later", url: "https://img.test/later-full" }] },
          4: { index: 3, title: "File:Blood_pressure-diagram.png", imageinfo: [{ thumburl: "https://img.test/thumb", url: "https://img.test/full" }] },
        },
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchMedicalImage("blood pressure")).resolves.toEqual({
      thumb: "https://img.test/thumb",
      full: "https://img.test/full",
      title: "Blood pressure diagram",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("falls back to the Wikipedia page image when Commons has nothing", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ query: { pages: {} } }))
      .mockResolvedValueOnce(ok({
        query: {
          pages: {
            9: { index: 1, title: "Sphygmomanometer", thumbnail: { source: "https://img.test/wiki-thumb" }, original: { source: "https://img.test/wiki-full" } },
          },
        },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchMedicalImage("blood pressure cuff")).resolves.toEqual({
      thumb: "https://img.test/wiki-thumb",
      full: "https://img.test/wiki-full",
      title: "Sphygmomanometer",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns null when neither source has an image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok({ query: { pages: {} } })));
    await expect(searchMedicalImage("nothing")).resolves.toBeNull();
  });
});
