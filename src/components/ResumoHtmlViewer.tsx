import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { TUTOR_TRACKER_SCRIPT } from "@/lib/tutor/sectionTracker";

export interface TutorReadingContext {
  section?: string;
  selection?: string;
}

interface ResumoHtmlViewerProps {
  url: string;
  title: string;
  className?: string;
  onScrollChange?: (scrollTop: number) => void;
  /** NOVO: recebe o HTML bruto do resumo assim que carregar (para o tutor). */
  onHtmlLoaded?: (html: string) => void;
  /** NOVO: seção em foco e trecho selecionado, enviados pelo iframe. */
  onTutorContext?: (ctx: TutorReadingContext) => void;
}

function prepareHtmlDocument(html: string) {
  let document = html.trim();
  const hasHtmlElement = /<html(?:\s|>)/i.test(document);
  const hasHeadElement = /<head(?:\s|>)/i.test(document);

  if (!hasHtmlElement) {
    document = document.replace(/^\s*<!doctype[^>]*>/i, "");
    document = hasHeadElement
      ? `<!DOCTYPE html><html>${document}</html>`
      : `<!DOCTYPE html><html><head></head><body>${document}</body></html>`;
  } else if (!/^\s*<!doctype/i.test(document)) {
    document = `<!DOCTYPE html>${document}`;
  }

  const metadata = [
    /<meta\s+[^>]*charset\s*=/i.test(document)
      ? ""
      : '<meta charset="UTF-8">',
    /<meta\s+[^>]*name\s*=\s*["']viewport["']/i.test(document)
      ? ""
      : '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
  ].filter(Boolean).join("");

  if (/<head(?:\s[^>]*)?>/i.test(document)) {
    document = document.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${metadata}`);
  } else {
    document = document.replace(/<html(?:\s[^>]*)?>/i, (htmlTag) => `${htmlTag}<head>${metadata}</head>`);
  }

  const linkBehaviorScript = `<script>
    (() => {
      const prepareExternalLinks = (root = document) => {
        root.querySelectorAll('a[href]').forEach((link) => {
          if (/^https?:\\/\\//i.test(link.getAttribute('href') || '')) {
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
          }
        });
      };

      prepareExternalLinks();
      window.addEventListener('scroll', () => {
        parent.postMessage({ type: 'resumo-html-scroll', scrollTop: window.scrollY }, '*');
      }, { passive: true });

      document.addEventListener('click', (event) => {
        const link = event.target.closest('a[href]');
        if (!link) return;

        const href = link.getAttribute('href') || '';
        if (href.startsWith('#')) {
          event.preventDefault();
          const id = decodeURIComponent(href.slice(1));
          const target = document.getElementById(id);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }

        if (/^https?:\\/\\//i.test(href)) {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
        }
      });
    })();
  </script>`;

  // Scripts do leitor de links + rastreador do tutor de voz
  const injected = `${linkBehaviorScript}${TUTOR_TRACKER_SCRIPT}`;

  if (/<\/body\s*>/i.test(document)) {
    return document.replace(/<\/body\s*>/i, `${injected}</body>`);
  }
  if (/<\/html\s*>/i.test(document)) {
    return document.replace(/<\/html\s*>/i, `<body>${injected}</body></html>`);
  }
  return `${document}<body>${injected}</body>`;
}

export default function ResumoHtmlViewer({
  url,
  title,
  className = "",
  onScrollChange,
  onHtmlLoaded,
  onTutorContext,
}: ResumoHtmlViewerProps) {
  const [htmlDocument, setHtmlDocument] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Refs evitam refazer o fetch quando os callbacks mudam de identidade
  const onHtmlLoadedRef = useRef(onHtmlLoaded);
  onHtmlLoadedRef.current = onHtmlLoaded;

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.data?.type === "resumo-html-scroll" && typeof event.data.scrollTop === "number") {
        onScrollChange?.(event.data.scrollTop);
      }
      if (event.data?.type === "resumo-tutor") {
        onTutorContext?.({
          section: typeof event.data.section === "string" ? event.data.section : undefined,
          selection: typeof event.data.selection === "string" ? event.data.selection : undefined,
        });
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onScrollChange, onTutorContext]);

  useEffect(() => {
    const controller = new AbortController();
    const cacheBustedUrl = new URL(url);
    cacheBustedUrl.searchParams.set("v", String(Date.now()));
    setLoading(true);
    setError(false);
    setHtmlDocument("");

    fetch(cacheBustedUrl.href, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Não foi possível carregar o resumo");
        return response.text();
      })
      .then((html) => {
        setHtmlDocument(prepareHtmlDocument(html));
        onHtmlLoadedRef.current?.(html);
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
        setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [url]);

  return (
    <div className={`relative h-full min-h-0 w-full bg-white ${className}`}>
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-background text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando resumo...
        </div>
      )}
      {error ? (
        <div className="flex h-full items-center justify-center gap-2 p-6 text-center text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          Não foi possível carregar o resumo. Verifique sua conexão e tente novamente.
        </div>
      ) : (
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={htmlDocument}
          sandbox="allow-scripts allow-forms allow-popups"
          referrerPolicy="no-referrer"
          className="block h-full min-h-0 w-full border-0 bg-white"
        />
      )}
    </div>
  );
}
