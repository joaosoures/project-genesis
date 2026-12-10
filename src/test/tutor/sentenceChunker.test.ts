import { describe, expect, it } from "vitest";
import {
  cleanForDisplay,
  cleanForSpeech,
  extractImageQueries,
  takeSentences,
} from "@/lib/tutor/sentenceChunker";

describe("takeSentences", () => {
  it("emite frase completa e guarda o trecho incompleto", () => {
    const r = takeSentences("A hipertensão é uma condição crônica comum. Ela se mede pela pressão ", false);
    expect(r.sentences).toHaveLength(1);
    expect(r.sentences[0]).toMatch(/^A hipertensão/);
    expect(r.rest).toMatch(/^Ela se mede/);
  });

  it("permite a primeira frase após vírgula ou dois-pontos quando passa de 40 caracteres", () => {
    const r = takeSentences("A hipertensão é uma condição crônica comum, ela pode aumentar o risco cardiovascular. ", true);
    // A primeira fala sai no corte suave; a frase seguinte, já completa, vem logo depois
    expect(r.sentences[0]).toMatch(/comum,$/);
    expect(r.sentences[1]).toContain("aumentar");
  });

  it("junta frase curta com a seguinte para não gerar áudio picotado", () => {
    const r = takeSentences("Sim. A conduta inicial é reduzir o sal e iniciar tratamento medicamentoso. ", false);
    expect(r.sentences).toHaveLength(1);
    expect(r.sentences[0]).toContain("Sim. A conduta");
  });

  it("não quebra em números decimais", () => {
    const r = takeSentences("A dose de 1.5 mg é o padrão recomendado nesse cenário clínico. ", false);
    expect(r.sentences).toHaveLength(1);
    expect(r.sentences[0]).toContain("1.5 mg");
  });

  it("nunca manda a tag [IMG] para a voz", () => {
    const r = takeSentences("O ducto cístico drena a vesícula biliar. [IMG: gallbladder anatomy]", false, true);
    expect(r.sentences.join(" ")).not.toContain("[IMG");
  });

  it("modo final devolve o que sobrou e esvazia o buffer", () => {
    const r = takeSentences("Fim sem pontuação no final da resposta do tutor", false, true);
    expect(r.sentences).toHaveLength(1);
    expect(r.rest).toBe("");
  });
});

describe("cleanForSpeech / cleanForDisplay / extractImageQueries", () => {
  it("remove markdown do texto falado", () => {
    expect(cleanForSpeech("## Título\n- **item** importante")).toBe("Título item importante");
  });

  it("remove a tag de imagem do texto exibido", () => {
    expect(cleanForDisplay("Texto. [IMG: x]")).not.toContain("[IMG");
  });

  it("extrai termos de imagem sem repetir", () => {
    expect(extractImageQueries("a [IMG: colecistite] b [IMG: colecistite]")).toEqual(["colecistite"]);
  });

  it("esconde a tag de imagem ainda incompleta durante o streaming", () => {
    expect(cleanForDisplay("Veja o braço. [IMG")).toBe("Veja o braço.");
    expect(cleanForDisplay("Veja o braço. [IMG: blood press")).toBe("Veja o braço.");
    expect(cleanForDisplay("Veja o braço. [")).toBe("Veja o braço.");
  });

  it("nunca manda tag incompleta para a voz", () => {
    expect(cleanForSpeech("Veja o braço. [IMG: blood")).toBe("Veja o braço.");
  });
});
