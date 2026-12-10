export interface SpeechResult {
  payload: Blob | Response;
  release?: () => void;
}

export interface AudioQueueOptions {
  signal: AbortSignal;
  enabled: () => boolean;
  fetchSpeech: (text: string, stream: boolean) => Promise<SpeechResult>;
  onAudioElement?: (audio: HTMLAudioElement) => void;
  onPlaying?: () => void;
  onIdle?: () => void;
}

export class AudioQueue {
  private pending: Promise<SpeechResult>[] = [];
  private playing = false;
  private closed = false;
  private stopped = false;
  private current: HTMLAudioElement | null = null;
  private hasPlayed = false;
  private streamRequested = false;
  private paused = false;
  private resumeWaiters: (() => void)[] = [];

  constructor(private opts: AudioQueueOptions) {
    opts.signal.addEventListener("abort", () => this.stop());
  }

  enqueue(text: string) {
    if (this.stopped || this.closed || !this.opts.enabled() || !text.trim()) return;
    const stream = !this.hasPlayed && !this.streamRequested && typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg");
    if (stream) this.streamRequested = true;
    this.pending.push(this.opts.fetchSpeech(text, stream).catch(() => ({ payload: new Blob() })));
    if (!this.playing) void this.drain();
  }

  finish() {
    this.closed = true;
    if (!this.playing && this.pending.length === 0) this.opts.onIdle?.();
  }

  /** Pausa a fala atual e segura as próximas frases. */
  pause() {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.current?.pause();
  }

  /** Retoma de onde parou. */
  resume() {
    if (this.stopped || !this.paused) return;
    this.paused = false;
    void this.current?.play().catch(() => undefined);
    this.resumeWaiters.splice(0).forEach((resolve) => resolve());
  }

  get isPaused() {
    return this.paused;
  }

  /** Há algo tocando ou na fila? */
  get isBusy() {
    return this.playing || this.pending.length > 0;
  }

  private waitIfPaused() {
    if (!this.paused) return Promise.resolve();
    return new Promise<void>((resolve) => this.resumeWaiters.push(resolve));
  }

  stop() {
    this.stopped = true;
    this.paused = false;
    this.resumeWaiters.splice(0).forEach((resolve) => resolve());
    this.current?.pause();
    this.current = null;
    this.pending = [];
    this.playing = false;
  }

  private async drain() {
    this.playing = true;
    while (!this.stopped && this.pending.length > 0) {
      const speech = await this.pending.shift()!;
      await this.waitIfPaused();
      if (this.stopped) {
        speech.release?.();
        break;
      }
      this.hasPlayed = true;
      try {
        const result = speech.payload;
        if (result instanceof Response && result.body && typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg")) {
          const fallback = result.clone();
          try { await this.playStream(result); }
          catch { if (!this.stopped) await this.playBlob(await fallback.blob()); }
        } else {
          const blob = result instanceof Response ? await result.blob() : result;
          await this.playBlob(blob);
        }
      } finally {
        speech.release?.();
      }
    }
    this.playing = false;
    if (!this.stopped && this.closed) this.opts.onIdle?.();
  }

  private playBlob(blob: Blob) {
    return this.playUrl(URL.createObjectURL(blob), true);
  }

  private async playStream(response: Response) {
    const mediaSource = new MediaSource();
    const url = URL.createObjectURL(mediaSource);
    const audio = new Audio(url);
    this.current = audio;
    this.opts.onAudioElement?.(audio);
    try {
      await new Promise<void>((resolve, reject) => {
        let streamDone = false;
        let audioEnded = false;
        const finish = () => { if (streamDone && audioEnded) resolve(); };
        mediaSource.addEventListener("sourceopen", () => {
          const source = mediaSource.addSourceBuffer("audio/mpeg");
          const reader = response.body!.getReader();
          let started = false;
          const appendNext = () => {
            if (this.stopped) { void reader.cancel(); resolve(); return; }
            void reader.read().then(({ done, value }) => {
              if (done) {
                if (mediaSource.readyState === "open") mediaSource.endOfStream();
                streamDone = true;
                finish();
                return;
              }
              source.addEventListener("updateend", appendNext, { once: true });
              source.appendBuffer(value);
              if (!started) {
                started = true;
                audio.play().then(() => this.opts.onPlaying?.()).catch(reject);
              }
            }).catch(reject);
          };
          appendNext();
        }, { once: true });
        audio.onerror = () => reject(new Error("audio"));
        audio.onended = () => { audioEnded = true; finish(); };
      });
    } finally {
      audio.pause();
      if (this.current === audio) this.current = null;
      URL.revokeObjectURL(url);
    }
  }

  private playUrl(url: string, revoke: boolean) {
    return new Promise<void>((resolve) => {
      const audio = new Audio(url);
      this.current = audio;
      this.opts.onAudioElement?.(audio);
      const done = () => {
        if (revoke) URL.revokeObjectURL(url);
        if (this.current === audio) this.current = null;
        resolve();
      };
      audio.onended = done;
      audio.onerror = done;
      audio.play().then(() => this.opts.onPlaying?.()).catch(done);
    });
  }
}
