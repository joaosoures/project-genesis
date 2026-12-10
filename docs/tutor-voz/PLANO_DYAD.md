# Plano de implementação — Tutor de Voz (para a LLM do Dyad)

> **Como usar este arquivo:** cole no Dyad **um prompt por vez**, na ordem (Prompt 0 → Prompt 6). Cada prompt é autocontido e termina com um checklist de aceite. Só avance quando o checklist da etapa estiver ok. Os arquivos-base já estão no projeto, em `docs/tutor-voz/` e nos caminhos de `src/` e `supabase/`.

---

## Visão geral em uma tela

```
[Aluno lê o resumo no iframe]
   │  sectionTracker (dentro do iframe) → postMessage { section, selection }
   ▼
[Materiais.tsx] ── summaryText + section + selection ──► [TutorVoz (modal)]
                                                          │
  mic ──► MediaRecorder ──► tutor-stt (OpenRouter, Scribe) ─┤
                                                          ▼
                                   tutor-chat (OpenRouter, stream SSE)
                                                          │ tokens
                         ┌────────────────────────────────┼─────────────────────┐
                         ▼                                ▼                     ▼
                 texto na tela (stream)         sentenceChunker → AudioQueue   [IMG: x] → Wikimedia
                                                 → tutor-tts (frase a frase)
                                                 → toca em ordem
```

### Orçamento de latência (meta)

| Trecho | Meta | Como medir (marca) |
|---|---|---|
| Soltar o mic → texto transcrito | ≤ 600 ms | `mic_stop` → `stt_done` |
| Transcrito → primeiro token | ≤ 700 ms | `stt_done` → `first_token` |
| Primeiro token → primeira frase pronta | ≤ 300 ms | `first_token` → `first_sentence` |
| Primeira frase → áudio tocando | ≤ 450 ms | `first_sentence` → `first_audio` |
| **Total: soltar o mic → ouvir a voz** | **≤ 2,0 s (bom) · ≤ 1,5 s (ótimo)** | `mic_stop` → `first_audio` |
| Toque no botão → painel aberto e interativo | ≤ 120 ms | `open_click` → `panel_ready` |
| Animações | 60 fps, sem queda | DevTools → Performance |

---

## Regras para a LLM do Dyad (valem para todos os prompts)

1. Leia `AGENTS.md` e `_dyad_context.md` antes de começar.
2. **Não** edite `src/components/ui/*` (shadcn). Crie componentes próprios.
3. **Não** crie migration SQL. Esta feature não usa tabela nova.
4. **Nunca** coloque chaves no frontend. A única chave é `ADM_OQIA_KEY`, em secrets do Supabase. `TUTOR_VOICE` é opcional e só escolhe a voz.
5. Anime **apenas `transform` e `opacity`**. Não anime `width`, `height`, `top`, `left`, `filter` ou `backdrop-filter`.
6. Respeite `prefers-reduced-motion` em toda animação.
7. Ao terminar cada prompt, rode `npm run lint` e `npm test` e corrija o que quebrar.

---

## Prompt 0 — Contexto (cole primeiro)

```
Vamos implementar a feature "Tutor de Voz" na página de resumo HTML (src/pages/Materiais.tsx, quando isHtmlPreview está ativo).
Eu já copiei para o projeto os arquivos-base:
- supabase/functions/_shared/tutorCommon.ts e tutorPrompts.ts
- supabase/functions/tutor-chat, tutor-stt, tutor-tts
- src/lib/tutor/* (sentenceChunker, audioQueue, medicalImage, sectionTracker, useTutorSession)
- src/components/tutor/TutorVoz.tsx
- src/components/ResumoHtmlViewer.tsx (versão nova, com props onHtmlLoaded e onTutorContext)
- src/test/tutor/sentenceChunker.test.ts

NÃO reescreva esses arquivos do zero. Nas próximas mensagens vou pedir etapas específicas.
Agora, apenas: leia todos esses arquivos, rode `npm run lint` e `npm test`, e me diga se há erro de tipo ou import. Não altere nada ainda.
```

**Aceite:** lint e testes rodando. Lista de erros, se houver, sem alterações feitas.

---

## Prompt 1 — Backend (Edge Functions)

```
Etapa 1: Edge Functions do tutor.

1. Confirme que tutor-chat, tutor-stt e tutor-tts importam de ../_shared/tutorCommon.ts e validam o JWT com requireUser (mesmo padrão de gerar-oqs-ia).
2. Em tutor-chat:
   - modelo: MODELS.llm = "google/gemini-3.5-flash-lite"
   - payload OpenRouter: stream: true, provider: { sort: "latency" }, temperature: 0.5, max_tokens: 700
   - repasse o body SSE direto (new Response(upstream.body)), sem bufferizar.
   - adicione o header "X-Accel-Buffering: no" na resposta.
3. Em tutor-tts: mantenha a chamada à OpenRouter (POST /api/v1/audio/speech, response_format "mp3"). Não troque para a API da ElevenLabs: a chave é só a ADM_OQIA_KEY.
   Se o corpo chegar em pedaços, mantenha o repasse direto do stream, como já está.
4. Em tutor-stt: mantenha a chamada à OpenRouter (POST /api/v1/audio/transcriptions, model "elevenlabs/scribe-v2-medical").
5. Adicione em supabase/config.toml:
   [functions.tutor-chat]
   verify_jwt = true
   [functions.tutor-stt]
   verify_jwt = true
   [functions.tutor-tts]
   verify_jwt = true
6. Em cada função, registre a duração com console.log(`[tutor-xxx] ms=${Date.now()-t0}`), sem logar texto do aluno nem chaves.

Não mexa em nenhuma outra função.
```

**Aceite:**
- [ ] As 3 funções fazem deploy sem erro.
- [ ] Sem token → resposta 401.
- [ ] `tutor-chat` devolve `Content-Type: text/event-stream` e os tokens chegam aos poucos (teste no navegador, aba Network → EventStream).
- [ ] Nenhuma chave aparece em log.

---

## Prompt 2 — Ligação na página de Materiais

```
Etapa 2: ligar o tutor em src/pages/Materiais.tsx.
Siga exatamente o arquivo docs/tutor-voz/INSTRUCOES_MATERIAIS.md do projeto:
- estados summaryHtml e tutorCtx
- summaryText com useMemo(sanitizeHtmlToCleanText)
- handleTutorContext com useCallback
- reset ao trocar previewMaterial.id
- props onHtmlLoaded e onTutorContext no <ResumoHtmlViewer>
- <TutorVoz key={previewMaterial.id} .../> só quando isHtmlPreview && summaryText

Importante para performance:
- TutorVoz deve ser carregado com React.lazy + Suspense (fallback null), para não pesar o bundle inicial da página.
- Não coloque summaryText em nenhum contexto global.
Não altere o player de áudio-aula nem o MaterialPdfViewer.
```

**Aceite:**
- [ ] Abrir um resumo HTML mostra o botão "Tutor" no canto inferior direito.
- [ ] Rolar o resumo atualiza "Lendo agora: …" no painel.
- [ ] Selecionar um trecho e perguntar faz o tutor falar sobre aquele trecho.
- [ ] Resumo em PDF continua igual, sem o botão.
- [ ] O chunk de `TutorVoz` aparece separado no build (`npm run build`).

---

## Prompt 3 — Performance (o mais importante)

```
Etapa 3: otimizações de latência no cliente. Edite src/lib/tutor/useTutorSession.ts, audioQueue.ts e sentenceChunker.ts.

A) Instrumentação (src/lib/tutor/perf.ts, novo):
   - funções mark(name) e report() usando performance.mark/measure.
   - marcas: mic_stop, stt_done, first_token, first_sentence, first_audio.
   - report() faz console.table só em import.meta.env.DEV.

B) Aquecimento ao abrir o painel (warmUp, chamado quando o modal abre):
   - busca e guarda o access_token da sessão (evita supabase.auth.getSession() a cada chamada).
   - faz um fetch OPTIONS para tutor-chat, tutor-stt e tutor-tts (acorda as Edge Functions e abre a conexão TLS).
   - cria e "desbloqueia" um AudioContext com um buffer silencioso (o navegador exige gesto do usuário; o clique de abrir conta como gesto).
   - pede permissão de microfone com getUserMedia e mantém o stream aberto enquanto o painel estiver aberto (economiza 200–500 ms no primeiro clique do mic). Ao fechar o painel, pare as tracks.

C) Primeira frase mais cedo (sentenceChunker):
   - Para a PRIMEIRA frase da resposta, aceite corte também em vírgula ou dois-pontos depois de 40 caracteres, e use MIN_SPEECH_CHARS = 12.
   - Da segunda em diante, mantenha a regra atual.
   - Adicione parâmetro isFirst a takeSentences e testes para isso.

D) Áudio por streaming (audioQueue):
   - Em vez de esperar o blob inteiro do TTS, toque a PRIMEIRA frase via MediaSource ("audio/mpeg") lendo o ReadableStream da resposta, quando MediaSource.isTypeSupported("audio/mpeg") for true.
   - Fallback: comportamento atual (blob).
   - Frases seguintes podem continuar como blob (já chegam enquanto a primeira toca).

E) Pedir a voz em paralelo com limite:
   - No máximo 3 requisições de TTS simultâneas (semáforo simples). Mais que isso compete com o stream do chat.

F) Cache por material:
   - Guarde o histórico da conversa em memória por material (Map no módulo), para reabrir o painel sem perder a conversa. Não use localStorage.
```

Exemplo de referência para a LLM (instrumentação):

```ts
// src/lib/tutor/perf.ts
const ORDER = ["mic_stop", "stt_done", "first_token", "first_sentence", "first_audio"] as const;
type Mark = (typeof ORDER)[number];

export function mark(name: Mark) {
  performance.mark(`tutor:${name}`);
}

export function resetMarks() {
  ORDER.forEach((n) => performance.clearMarks(`tutor:${n}`));
}

export function report() {
  if (!import.meta.env.DEV) return;
  const rows: Record<string, number> = {};
  for (let i = 1; i < ORDER.length; i++) {
    const a = performance.getEntriesByName(`tutor:${ORDER[i - 1]}`).at(-1);
    const b = performance.getEntriesByName(`tutor:${ORDER[i]}`).at(-1);
    if (a && b) rows[`${ORDER[i - 1]} → ${ORDER[i]}`] = Math.round(b.startTime - a.startTime);
  }
  const start = performance.getEntriesByName("tutor:mic_stop").at(-1);
  const end = performance.getEntriesByName("tutor:first_audio").at(-1);
  if (start && end) rows["TOTAL"] = Math.round(end.startTime - start.startTime);
  console.table(rows);
}
```

Exemplo de referência (desbloquear áudio no gesto de abrir):

```ts
export function unlockAudio(ctx: AudioContext) {
  const buffer = ctx.createBuffer(1, 1, 22050);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start(0);
  return ctx.resume();
}
```

Exemplo de referência (semáforo de TTS):

```ts
export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}
```

**Aceite:**
- [ ] Em DEV, cada resposta imprime a tabela de tempos no console.
- [ ] TOTAL ≤ 2,0 s em 4 de 5 perguntas curtas, em rede normal.
- [ ] Segundo clique no mic começa a gravar sem atraso perceptível.
- [ ] Falar durante a resposta corta a voz em menos de 100 ms.
- [ ] Testes novos de `takeSentences(..., isFirst)` passando.

---

## Prompt 4 — Motion premium do modal

```
Etapa 4: animações de alto nível em src/components/tutor/TutorVoz.tsx usando framer-motion (já instalado).
Regras: só transform e opacity; useReducedMotion desliga tudo para transições instantâneas; nada pode baixar de 60 fps.

1. Morph do botão para o painel (shared layout):
   - envolva tudo em <LayoutGroup>.
   - botão flutuante e painel com o mesmo layoutId="tutor-shell".
   - transição: { type: "spring", stiffness: 420, damping: 36, mass: 0.9 }.
   - o conteúdo interno do painel entra 60 ms depois (fade + y: 6 → 0), em stagger de 0.04 s entre header, chips e rodapé.

2. Arrasto com física:
   - dragMomentum true com dragTransition { power: 0.2, timeConstant: 180, bounceStiffness: 500, bounceDamping: 40 }.
   - durante o arrasto: whileDrag={{ scale: 1.015 }} e sombra mais forte (troque a classe via estado isDragging; NÃO anime box-shadow).
   - ao soltar perto de uma borda (≤ 48 px), encaixe na borda (snap) com spring.
   - salve a posição em memória (ref de módulo) para reabrir no mesmo lugar.

3. Orb "vivo" com 4 estados (componente Orb):
   - idle: respiração lenta (scale 1 ↔ 1.03, 3.2 s, easeInOut, repeat).
   - listening: as barras seguem o volume do microfone (já existe) + anel externo que cresce com o volume (scale 1 → 1.35), via useMotionValue + useSpring({ stiffness: 300, damping: 20 }). Atualize o motion value no requestAnimationFrame, sem setState.
   - thinking: gradiente cônico girando (rotate 0 → 360, 1.4 s, linear, repeat) em uma camada interna.
   - speaking: o anel reage ao volume da VOZ do tutor. Conecte um AnalyserNode na saída do áudio da AudioQueue (MediaElementSource → analyser → destination) e use o mesmo motion value.
   - troca entre estados com AnimatePresence mode="popLayout" e crossfade de 180 ms.

4. Texto em streaming suave:
   - cada novo pedaço de texto entra com fade (opacity 0 → 1, 160 ms).
   - Implementação eficiente: divida o texto da mensagem em "blocos" (um por chunk recebido), renderize cada bloco num <span> com classe CSS de animação (keyframes) — NÃO use motion.span por palavra (muitos nós animados).
   - cursor piscando (barra de 2 px) no fim enquanto status === "thinking" ou o stream estiver ativo.

5. Minimizar / expandir:
   - minimizado vira uma "pílula" (Dynamic Island): layout animation no container (prop layout), não anime height.
   - na pílula, mostre o status + mini-orb. Se o tutor estiver falando, a pílula pulsa levemente com o volume da voz.

6. Imagem:
   - card de imagem entra com scale 0.96 → 1 + fade.
   - ao clicar, zoom com layoutId compartilhado entre miniatura e imagem ampliada (morph), fundo com fade.

7. Microinterações:
   - todos os botões: whileTap={{ scale: 0.94 }}, whileHover={{ scale: 1.04 }} só em pointer: fine.
   - chips de atalho entram em stagger (0.05 s).
   - erro: shake horizontal curto (x: [0,-6,6,-4,4,0], 320 ms).
```

Exemplo de referência (anel reagindo ao volume sem re-render):

```tsx
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";

function useLevel(analyserRef: React.MutableRefObject<AnalyserNode | null>, active: boolean) {
  const raw = useMotionValue(0);
  const level = useSpring(raw, { stiffness: 300, damping: 20 });

  useEffect(() => {
    if (!active) { raw.set(0); return; }
    const data = new Uint8Array(64);
    let id = 0;
    const tick = () => {
      const a = analyserRef.current;
      if (a) {
        a.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        raw.set(Math.min(1, Math.sqrt(sum / data.length) * 4)); // RMS normalizado
      }
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [active, analyserRef, raw]);

  return level;
}

// uso:
const level = useLevel(analyserRef, status === "listening" || status === "speaking");
const ringScale = useTransform(level, [0, 1], [1, 1.35]);
const ringOpacity = useTransform(level, [0, 1], [0.25, 0.6]);

<motion.span
  aria-hidden
  className="absolute inset-0 rounded-full bg-sky-400"
  style={{ scale: ringScale, opacity: ringOpacity, willChange: "transform, opacity" }}
/>
```

Exemplo de referência (morph botão → painel):

```tsx
<LayoutGroup>
  <AnimatePresence mode="popLayout">
    {!open ? (
      <motion.button layoutId="tutor-shell" style={{ borderRadius: 999 }} ... />
    ) : (
      <motion.div layoutId="tutor-shell" style={{ borderRadius: 28 }} ...>
        <motion.div
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { delayChildren: 0.06, staggerChildren: 0.04 } } }}
        >
          <motion.header variants={item} />
          <motion.div variants={item} />
          <motion.footer variants={item} />
        </motion.div>
      </motion.div>
    )}
  </AnimatePresence>
</LayoutGroup>

const item = { hidden: { opacity: 0, y: 6 }, show: { opacity: 1, y: 0 } };
```

> Use `style={{ borderRadius }}` (e não classe Tailwind) nos elementos com `layoutId`. O framer-motion corrige a distorção do raio durante o morph só quando o valor está em `style`.

CSS de referência para o texto em stream (em `src/index.css`):

```css
@keyframes tutor-chunk-in {
  from { opacity: 0; filter: blur(2px); }
  to   { opacity: 1; filter: blur(0); }
}
.tutor-chunk { animation: tutor-chunk-in 160ms ease-out both; }

@keyframes tutor-caret { 50% { opacity: 0; } }
.tutor-caret {
  display: inline-block; width: 2px; height: 1em; margin-left: 2px;
  vertical-align: -0.15em; background: currentColor;
  animation: tutor-caret 900ms steps(1) infinite;
}

@media (prefers-reduced-motion: reduce) {
  .tutor-chunk, .tutor-caret { animation: none; }
}
```

> O `blur(2px)` acima é a única exceção à regra de não animar `filter`: o efeito dura 160 ms e roda em um span pequeno de texto. Se aparecer queda de fps em máquina fraca, remova o `filter` e deixe só a `opacity`.

**Aceite:**
- [ ] Abrir o tutor: o botão "vira" o painel, sem salto e sem distorção dos cantos.
- [ ] Arrastar e soltar perto da borda: o painel encaixa.
- [ ] O anel do orb acompanha a sua voz ao gravar e a voz do tutor ao falar.
- [ ] DevTools → Performance → gravar 5 s com o tutor falando: sem frames longos (> 16 ms) causados pelo tutor.
- [ ] Com "reduzir movimento" ligado no sistema: tudo aparece sem animação.

---

## Prompt 5 — Acabamento visual (estilo Apple)

```
Etapa 5: refinamento visual do TutorVoz. Não altere lógica.
- Material: bg-white/70 + backdrop-blur-2xl + backdrop-saturate-150; no dark: bg-zinc-900/70.
- Borda interna de luz: um pseudo-elemento ou div absoluta com ring-1 ring-inset ring-white/50 (dark: ring-white/10).
- Sombra em duas camadas: 0 1px 1px rgba(0,0,0,.04), 0 24px 64px -16px rgba(15,23,42,.35).
- Tipografia: título 15px semibold, tracking-tight; corpo 15px leading-relaxed; legendas 12px text-slate-500.
- Raio: painel 28px, bolhas 20px (com o canto do lado do remetente 6px), botões 999px.
- Cores do orb: idle sky-400 → indigo-600; listening rose-500 → rose-600; thinking amber-400 → orange-500; speaking emerald-400 → teal-600.
- Espaçamento em múltiplos de 4. Área de toque mínima 44×44 px nos botões do rodapé.
- Scrollbar fina e discreta na área de conversa; fade de máscara no topo da lista
  (mask-image: linear-gradient(to bottom, transparent, black 16px)).
- Contraste AA em todos os textos (verifique com o DevTools).
```

**Aceite:**
- [ ] Visual consistente em claro e escuro.
- [ ] Nenhum texto com contraste abaixo de AA.
- [ ] Botões com foco visível ao navegar por Tab.

---

## Prompt 6 — Testes e verificação final

```
Etapa 6: testes e revisão.
1. Testes vitest:
   - sentenceChunker: casos existentes + isFirst (corte em vírgula após 40 chars).
   - createLimiter: nunca passa de 3 tarefas simultâneas.
   - medicalImage: com fetch mockado, retorna a primeira imagem válida e ignora .pdf/.tif.
2. Teste manual (me devolva o resultado em tabela):
   - 5 perguntas curtas por voz → tempos do console.table (TOTAL de cada).
   - interromper o tutor falando → tempo até silenciar.
   - trocar de material com o tutor falando → o áudio para.
   - fechar o painel → o microfone é liberado (ícone do navegador some).
3. Revise que nenhum arquivo client-side contém chave ou URL de provedor de IA (só as URLs das Edge Functions e da Wikimedia).
4. Atualize _dyad_context.md: rotas (sem mudança), Edge Functions novas (tutor-chat, tutor-stt, tutor-tts), e uma linha no changelog. Não há secret novo: tudo usa ADM_OQIA_KEY.
```

**Aceite:**
- [ ] `npm test` e `npm run build` passam.
- [ ] Tabela de tempos entregue.
- [ ] `_dyad_context.md` atualizado.

---

## Se algo der errado (diagnóstico rápido)

| Sintoma | Causa provável | Correção |
|---|---|---|
| Texto chega todo de uma vez | Proxy bufferizando o SSE | Header `X-Accel-Buffering: no`; não usar `await res.text()` |
| Voz só começa no fim da resposta | Primeira frase não fecha | Conferir `isFirst` no chunker; o modelo pode estar usando pouca pontuação |
| Primeiro clique no mic demora | Permissão pedida no clique | Pedir no `warmUp` ao abrir o painel |
| Áudio não toca no Safari | AudioContext bloqueado | `unlockAudio` no gesto de abrir; fallback blob se MediaSource não suportar mp3 |
| 401 nas funções | Token expirado em cache | Atualizar token via `supabase.auth.onAuthStateChange` |
| Resposta lenta só no 1º turno | Resumo grande sem cache | Normal: o cache de prompt atua a partir do 2º turno. Se passar de ~2 s sempre, enviar só a seção atual ± 1 seção |
| Fps cai ao falar | setState no loop de volume | Usar `useMotionValue`, nunca `useState`, no rAF |
| Imagem errada | Termo genérico | Prompt pede termo em inglês, específico; Wikimedia busca no namespace 6 |

---

## Fora do escopo (próximas versões)

- STT em tempo real por WebSocket (Scribe realtime): permite começar a responder antes de você terminar de falar. Ganho estimado de 300–500 ms.
- Detecção automática de fim de fala (VAD), sem precisar clicar para enviar.
- Versão mobile com folha inferior (bottom sheet) em vez de painel arrastável.
- Memória de pontos fracos por resumo, salva no banco (exigirá tabela e RLS).
