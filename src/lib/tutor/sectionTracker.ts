/**
 * Script injetado DENTRO do iframe do resumo (ResumoHtmlViewer).
 * Ele informa à página pai:
 *  - qual título (h1 a h4) está sendo lido agora, pela linha de leitura em 35% da tela;
 *  - o trecho selecionado pelo aluno, se houver.
 * Usa a mesma convenção de mensagem do resumo-html-scroll já existente.
 */
export const TUTOR_TRACKER_SCRIPT = `<script>
(() => {
  const post = (payload) => parent.postMessage({ type: 'resumo-tutor', ...payload }, '*');

  let currentSection = null;
  let rafId = 0;

  const computeSection = () => {
    rafId = 0;
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4'));
    const readingLine = window.innerHeight * 0.35;
    let title = '';
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= readingLine) {
        title = (h.innerText || '').trim().slice(0, 160);
      } else {
        break;
      }
    }
    if (title !== currentSection) {
      currentSection = title;
      post({ section: title });
    }
  };

  window.addEventListener('scroll', () => {
    if (!rafId) rafId = requestAnimationFrame(computeSection);
  }, { passive: true });

  let selectionTimer = 0;
  let lastSelection = '';
  document.addEventListener('selectionchange', () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      const text = String(window.getSelection() || '').trim().slice(0, 2000);
      if (text !== lastSelection) {
        lastSelection = text;
        post({ selection: text });
      }
    }, 300);
  });

  computeSection();
})();
</script>`;
