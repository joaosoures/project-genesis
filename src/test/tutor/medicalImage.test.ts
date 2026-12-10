import { afterEach, describe, expect, it, vi } from "vitest";
import { searchMedicalImage } from "@/lib/tutor/medicalImage";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchMedicalImage", () => {
  it("returns the first valid image and skips unsupported file types", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        query: {
          pages: {
            1: { title: "File:scan.pdf", imageinfo: [{ thumburl: "https://img.test/pdf", url: "https://img.test/pdf-full" }] },
            2: { title: "File:scan.tif", imageinfo: [{ thumburl: "https://img.test/tif", url: "https://img.test/tif-full" }] },
            3: { title: "File:diagram.png", imageinfo: [{ thumburl: "https://img.test/thumb", url: "https://img.test/full" }] },
            4: { title: "File:later.jpg", imageinfo: [{ thumburl: "https://img.test/later", url: "https://img.test/later-full" }] },
          },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchMedicalImage("cardiac anatomy")).resolves.toEqual({
      thumb: "https://img.test/thumb",
      full: "https://img.test/full",
      title: "diagram.png",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
