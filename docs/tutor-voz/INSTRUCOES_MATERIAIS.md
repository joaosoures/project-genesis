# Ligação do Tutor de Voz na página de Materiais

Arquivo a alterar: `src/pages/Materiais.tsx`. Ele já renderiza o `ResumoHtmlViewer` (linha ~1343) quando `isHtmlPreview` está ativo. As mudanças são aditivas: nada existente é removido.

## 1. Imports (topo do arquivo)

```tsx
import { useCallback, useEffect, useMemo, useState } from "react"; // garanta que estes hooks já estão importados
import TutorVoz from "@/components/tutor/TutorVoz";
import { sanitizeHtmlToCleanText } from "@/lib/sanitizeHtmlToCleanText";
import type { TutorReadingContext } from "@/components/ResumoHtmlViewer";
```

## 2. Estado (dentro do componente, perto de `htmlReaderScrollTop`)

```tsx
const [summaryHtml, setSummaryHtml] = useState("");
const [tutorCtx, setTutorCtx] = useState<TutorReadingContext>({});

const summaryText = useMemo(
  () => (summaryHtml ? sanitizeHtmlToCleanText(summaryHtml) : ""),
  [summaryHtml],
);

const handleTutorContext = useCallback((ctx: TutorReadingContext) => {
  setTutorCtx((prev) => ({
    section: ctx.section ?? prev.section,
    selection: ctx.selection ?? prev.selection,
  }));
}, []);

// Ao trocar de material, zera o contexto do tutor
useEffect(() => {
  setSummaryHtml("");
  setTutorCtx({});
}, [previewMaterial?.id]);
```

## 3. Viewer (o `<ResumoHtmlViewer ... />` existente)

Acrescente duas props às que já existem:

```tsx
<ResumoHtmlViewer
  url={previewMaterial.resumo_html_url}
  title={previewMaterial.nome}
  className="min-h-0 flex-1"
  onScrollChange={setHtmlReaderScrollTop}
  onHtmlLoaded={setSummaryHtml}
  onTutorContext={handleTutorContext}
/>
```

## 4. Botão e painel do tutor

Logo após o bloco do viewer, dentro do mesmo contêiner relativo:

```tsx
{isHtmlPreview && previewMaterial?.resumo_html_url && summaryText && (
  <TutorVoz
    key={previewMaterial.id}
    summaryText={summaryText}
    section={tutorCtx.section ?? ""}
    selection={tutorCtx.selection ?? ""}
  />
)}
```

O `key` por material garante que a sessão de áudio seja encerrada ao trocar de resumo. O tutor só aparece depois que o resumo carrega, porque sem o texto ele não tem o que explicar.

## Conflito visual

O botão flutuante do tutor fica em `bottom-6 right-6`. Na página, o grupo de ícones flutuantes (notas, favoritos) só aparece quando `!isHtmlPreview`. Ou seja, nunca aparecem juntos. Se algum dia aparecerem, mova o tutor para `bottom-24`.
