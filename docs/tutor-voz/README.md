# Tutor de Voz Contextual — integração para o OQ Falta

Esta pasta espelha a estrutura do projeto. Para instalar, copie cada arquivo para o mesmo caminho dentro do projeto no Dyad.

## Conteúdo

```
supabase/functions/
  _shared/tutorCommon.ts      CORS, validação do JWT, modelos usados
  _shared/tutorPrompts.ts     System prompt do tutor (fica no servidor)
  tutor-chat/index.ts         LLM em streaming (OpenRouter)
  tutor-stt/index.ts          Transcrição da fala (ElevenLabs)
  tutor-tts/index.ts          Voz frase a frase (ElevenLabs, stream)
src/lib/tutor/
  sentenceChunker.ts          Quebra o stream em frases; limpa markdown e tags
  audioQueue.ts               Fila de áudio: sintetiza em paralelo, toca em ordem
  medicalImage.ts             Busca de imagem na Wikimedia Commons (tag [IMG: ...])
  sectionTracker.ts           Script dentro do iframe: seção lida e trecho selecionado
  useTutorSession.ts          Hook: microfone, STT, chat, voz, barge-in
src/components/tutor/TutorVoz.tsx   Modal flutuante arrastável (estilo Apple)
src/components/ResumoHtmlViewer.tsx Versão do viewer com 2 props novas (substitui a atual)
src/test/tutor/sentenceChunker.test.ts
INSTRUCOES_MATERIAIS.md       Como ligar tudo na página Materiais.tsx
PLANO_DYAD.md                 Roteiro de prompts para a LLM do Dyad (comece por aqui)
```

## Passo a passo no Dyad

1. **Secrets no Supabase** (Project Settings → Edge Functions → Secrets):
   - `ADM_OQIA_KEY`: já existe. É a chave da OpenRouter. Serve para o chat, a transcrição e a voz.
   - `TUTOR_VOICE`: opcional. Nome de uma voz premade da OpenRouter (ex.: `george`). Se não existir, usa `george`.
2. **Copie as Edge Functions** para `supabase/functions/`. Deploy pelo fluxo do Supabase no Dyad.
3. **Copie os arquivos de `src/`** para os mesmos caminhos. O `ResumoHtmlViewer.tsx` substitui o atual. As mudanças são só duas props novas e a injeção do rastreador. O comportamento antigo continua igual.
4. **Ligue na página** seguindo `INSTRUCOES_MATERIAIS.md`.
5. **Rode os testes**: `npm test`. Inclui `sentenceChunker.test.ts`.
6. **Commit e push pelo Dyad.** A Vercel faz o deploy a partir do GitHub.

Não há migration nesta integração, o que segue o `AGENTS.md` do projeto.

## Decisões tomadas

| Ponto | Decisão | Por quê |
|---|---|---|
| Modelo LLM | `google/gemini-3.5-flash-lite`, com `provider.sort = latency` | Você pediu velocidade e 1M de contexto |
| STT | `scribe_v2`, idioma `por` | Você pediu o Scribe médico |
| TTS | `eleven_turbo_v2_5` | Modelo de baixa latência da ElevenLabs |
| Resumo no prompt | Enviado a cada turno, no system prompt | Stateless no servidor, e o prefixo fixo ajuda o cache de prompt |
| Voz | Frase a frase, em paralelo | A voz começa antes da resposta inteira estar pronta |
| Fala durante a resposta | Para a voz e a geração (barge-in) | Você interrompe quando quiser |
| Prompt do tutor | Escrito por mim, seguindo as regras da conversa | O PDF do Gemini tinha os prompts cortados nas margens |
| Imagens | Tag `[IMG: termo]` e busca na Wikimedia, sem chave | Não bloqueia a voz |
| Segurança | JWT validado em cada função; chaves só no servidor | Mesmo padrão de `gerar-oqs-ia` |

## Pontos para confirmar no primeiro teste

1. **Voz em português.** A página da OpenRouter lista os modelos ElevenLabs, mas não confirma o português de forma explícita. Teste uma fala real logo no primeiro uso. Se a voz `george` soar mal em português, troque `TUTOR_VOICE` por outra voz premade.
2. **Modelos usados** (em `tutorCommon.ts`, objeto `MODELS`): STT `elevenlabs/scribe-v2-medical`, TTS `elevenlabs/eleven-v4-turbo`. São os IDs exatos listados pela OpenRouter.
3. **Latência real.** O primeiro token do LLM costuma sair em cerca de 0,6 s, segundo a conversa. Somam-se a isso o tempo do STT e o do primeiro áudio do TTS. Espere algo na faixa de 1,5 a 2,5 s entre soltar o microfone e ouvir a voz. Abaixo disso exige STT em tempo real por WebSocket, que a OpenRouter não cobre neste lançamento.
4. **Voz "igual" à do Gemini não é possível.** Você escolhe uma voz premade e ajusta com `TUTOR_VOICE`.
