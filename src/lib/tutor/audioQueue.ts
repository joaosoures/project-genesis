export interface AudioQueueOptions {
  signal: AbortSignal;
  /** Se a voz estiver desligada, nenhuma frase é sintetizada. */
  enabled: () => boolean;
  /** Busca o áudio de uma frase. Começa assim que a frase entra na fila. */
  fetchSpeech: (text: string) => Promise<Blob>;
  onPlaying?: () => void;
  /** Chamado quando não há mais nada para tocar e não virá mais nada. */
  onIdle?: () => void;
}

/**
 * Fila de áudio frase a frase.
 * As requisições disparam em paralelo assim que a frase chega,
 * mas a reprodução segue a ordem. Assim a voz começa cedo e não embaralha.
 */
export class AudioQueue {
  private pending: Promise<string | null>[] = [];
  private playing = false;
  private closed = false;
  private stopped = false;
  private current: HTMLAudioElement | null = null;

  constructor(private opts: AudioQueueOptions) {
    opts.signal.addEventListener("abort", () => this.stop());
  }

  enqueue(text: string) {
    if (this.stopped || this.closed || !this.opts.enabled() || !text.trim()) return;
    const url = this.opts
      .fetchSpeech(text)
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => null);
    this.pending.push(url);
    if (!this.playing) void this.drain();
  }

  /** Nenhuma frase nova virá. Dispara onIdle quando a fila esvaziar. */
  finish() {
    this.closed = true;
    if (!this.playing && this.pending.length === 0) this.opts.onIdle?.();
  }

  stop() {
    this.stopped = true;
    this.current?.pause();
    this.current = null;
    this.pending = [];
    this.playing = false;
  }

  private async drain() {
    this.playing = true;
    while (!this.stopped && this.pending.length > 0) {
      const url = await this.pending.shift()!;
      if (this.stopped) break;
      if (!url) continue;
      this.opts.onPlaying?.();
      await this.play(url);
    }
    this.playing = false;
    if (!this.stopped && this.closed) this.opts.onIdle?.();
  }

  private play(url: string) {
    return new Promise<void>((resolve) => {
      const audio = new Audio(url);
      this.current = audio;
      const done = () => {
        URL.revokeObjectURL(url);
        if (this.current === audio) this.current = null;
        resolve();
      };
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done);
    });
  }
}
