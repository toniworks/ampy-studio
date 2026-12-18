import { createFaust, type FaustNodeLike } from "./faust";

export interface MeterFrame {
  channels: number;
  peak: number[];
  rms: number[];
  diffRatio: number | null;
}

export interface InputInfo {
  label: string;
  requestedChannels: number;
  trackChannels: number | null;
  trackSampleRate: number | null;
  trackLatency: number | null;
  contextSampleRate: number;
  baseLatency: number | null;
  outputLatency: number | null;
  fxBackend: string;
  settings: Record<string, unknown>;
}

export interface Recording {
  channels: Float32Array[];
  sampleRate: number;
}

const constraints = (deviceId?: string): MediaStreamConstraints => ({
  audio: {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    // Chrome-only hint, ignored elsewhere.
    ...({ latency: { ideal: 0 } } as object),
  },
  video: false,
});

export class Engine {
  ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private tap: AudioWorkletNode | null = null;
  private fx: FaustNodeLike | null = null;
  private monitor: GainNode | null = null;
  private fxOn = true;
  private chunks: Float32Array[][] = [];
  private recDone: (() => void) | null = null;
  onMeter: ((m: MeterFrame) => void) | null = null;

  /** Must be called from a user gesture (iOS). */
  async ensureContext() {
    if (!this.ctx) {
      // 48 kHz is the native rate of almost every interface and of iOS; avoids resampling.
      try {
        this.ctx = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
      } catch {
        this.ctx = new AudioContext({ latencyHint: "interactive" });
      }
      await this.ctx.audioWorklet.addModule(new URL("worklets/tap.js", document.baseURI).href);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
    return this.ctx;
  }

  async listInputs(): Promise<MediaDeviceInfo[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === "audioinput");
  }

  async start(deviceId?: string): Promise<InputInfo> {
    const ctx = await this.ensureContext();
    this.stopInput();
    this.stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId));
    const track = this.stream.getAudioTracks()[0];
    const s = track.getSettings() as MediaTrackSettings & { latency?: number };

    this.source = ctx.createMediaStreamSource(this.stream);
    this.tap = new AudioWorkletNode(ctx, "ampy-tap", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 8,
      channelCountMode: "max",
      channelInterpretation: "discrete",
    });
    this.tap.port.onmessage = (e) => this.onTap(e.data);
    this.source.connect(this.tap);

    let fxBackend = "nicht geladen";
    if (!this.fx) {
      try {
        const r = await createFaust(ctx, "voice");
        this.fx = r.node;
        this.fx.channelCount = 2;
        this.fx.channelCountMode = "explicit";
        this.fx.channelInterpretation = "speakers";
        fxBackend = r.backend;
      } catch (err) {
        fxBackend = `Fehler: ${(err as Error).message}`;
      }
    } else {
      fxBackend = this.fx instanceof AudioWorkletNode ? "AudioWorklet" : "ScriptProcessor";
    }
    this.monitor = this.monitor ?? ctx.createGain();
    this.monitor.connect(ctx.destination);
    this.route();

    return {
      label: track.label,
      requestedChannels: 2,
      trackChannels: s.channelCount ?? null,
      trackSampleRate: s.sampleRate ?? null,
      trackLatency: s.latency ?? null,
      contextSampleRate: ctx.sampleRate,
      baseLatency: ctx.baseLatency ?? null,
      outputLatency: (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? null,
      fxBackend,
      settings: { ...s },
    };
  }

  private route() {
    if (!this.source || !this.monitor) return;
    try { this.source.disconnect(this.monitor); } catch { /* not connected */ }
    if (this.fx) {
      try { this.source.disconnect(this.fx); } catch { /* not connected */ }
      try { this.fx.disconnect(); } catch { /* not connected */ }
    }
    if (this.fxOn && this.fx) {
      this.source.connect(this.fx);
      this.fx.connect(this.monitor);
    } else {
      this.source.connect(this.monitor);
    }
  }

  setFx(on: boolean) {
    this.fxOn = on;
    this.route();
  }

  setMonitor(on: boolean) {
    if (this.monitor && this.ctx) this.monitor.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02);
  }

  fxParams(): string[] {
    return this.fx?.getParams() ?? [];
  }

  setParam(path: string, value: number) {
    this.fx?.setParamValue(path, value);
  }

  private onTap(msg: any) {
    if (msg.type === "meter") this.onMeter?.(msg as MeterFrame);
    else if (msg.type === "pcm") this.chunks.push(msg.channels);
    else if (msg.type === "recdone") this.recDone?.();
  }

  startRecording() {
    this.chunks = [];
    this.tap?.port.postMessage({ cmd: "rec", on: true });
  }

  async stopRecording(): Promise<Recording> {
    const done = new Promise<void>((res) => (this.recDone = res));
    this.tap?.port.postMessage({ cmd: "rec", on: false });
    await Promise.race([done, new Promise((r) => setTimeout(r, 1000))]);
    const n = Math.max(0, ...this.chunks.map((c) => c.length));
    const total = this.chunks.reduce((a, c) => a + c[0].length, 0);
    const channels = Array.from({ length: n }, () => new Float32Array(total));
    let off = 0;
    for (const chunk of this.chunks) {
      for (let c = 0; c < n; c++) if (chunk[c]) channels[c].set(chunk[c], off);
      off += chunk[0].length;
    }
    this.chunks = [];
    return { channels, sampleRate: this.ctx?.sampleRate ?? 48000 };
  }

  private stopInput() {
    this.source?.disconnect();
    this.tap?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.tap = null;
    this.stream = null;
  }
}
