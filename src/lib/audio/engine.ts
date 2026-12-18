// Audio engine of the editor: input + meters + recording (straight into the storage worker)
// and streaming playback through the player worklet.
import type { Timeline } from "../project/types";
import type { Storage } from "../storage/client";
import type { RecSource } from "../storage/protocol";

export interface Meter {
  channels: number;
  peak: number[];
  rms: number[];
}

const asset = (p: string) => new URL(p, document.baseURI).href;

export class AudioEngine {
  ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private tap: AudioWorkletNode | null = null;
  private player: AudioWorkletNode | null = null;
  /** Generation of the current playback in the worker; -1 when stopped. */
  private playGen = -1;
  inputChannels = 0;
  inputLabel = "";
  playing = false;
  recording = false;

  onMeter: ((m: Meter) => void) | null = null;
  onPosition: ((frame: number) => void) | null = null;
  onEnded: (() => void) | null = null;

  constructor(private storage: Storage) {}

  /** Call from a user gesture (iOS needs that to start audio). */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
      } catch {
        this.ctx = new AudioContext({ latencyHint: "interactive" });
      }
      await this.ctx.audioWorklet.addModule(asset("worklets/tap.js"));
      await this.ctx.audioWorklet.addModule(asset("worklets/player.js"));
      this.player = new AudioWorkletNode(this.ctx, "ampy-player", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      const ch = new MessageChannel();
      this.player.port.postMessage({ cmd: "worker", port: ch.port1 }, [ch.port1]);
      this.storage.attach("player", ch.port2);
      this.player.port.onmessage = (e) => {
        const d = e.data;
        if (d.gen !== this.playGen) return;
        if (d.type === "pos") this.onPosition?.(d.frame);
        else if (d.type === "ended") {
          this.playing = false;
          this.onEnded?.();
        }
      };
      this.player.connect(this.ctx.destination);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
    return this.ctx;
  }

  get sampleRate() {
    return this.ctx?.sampleRate ?? 48000;
  }

  async listInputs() {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
  }

  async startInput(deviceId?: string) {
    const ctx = await this.ensure();
    this.stopInput();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: { ideal: 2 },
        sampleRate: { ideal: 48000 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const track = this.stream.getAudioTracks()[0];
    this.inputLabel = track.label;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.tap = new AudioWorkletNode(ctx, "ampy-tap", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 8,
      channelCountMode: "max",
      channelInterpretation: "discrete",
    });
    const ch = new MessageChannel();
    this.tap.port.postMessage({ cmd: "sink", port: ch.port1 }, [ch.port1]);
    this.storage.attach("recorder", ch.port2);
    this.tap.port.onmessage = (e) => {
      if (e.data.type === "meter") {
        this.inputChannels = e.data.channels;
        this.onMeter?.(e.data);
      }
    };
    this.source.connect(this.tap);
  }

  stopInput() {
    this.source?.disconnect();
    this.tap?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = this.tap = this.stream = null;
    this.inputChannels = 0;
  }

  get hasInput() {
    return !!this.tap;
  }

  async startRecording(projectId: string, sources: RecSource[]) {
    if (!this.tap) throw new Error("Kein Eingang aktiv");
    await this.stop();
    await this.storage.call("startRecording", projectId, sources);
    this.tap.port.postMessage({ cmd: "rec", on: true });
    this.recording = true;
  }

  async stopRecording(): Promise<Record<string, number>> {
    this.tap?.port.postMessage({ cmd: "rec", on: false });
    this.recording = false;
    return this.storage.call("stopRecording");
  }

  async play(projectId: string, timeline: Timeline, from: number) {
    await this.ensure();
    this.playing = true;
    this.playGen = await this.storage.call("play", projectId, timeline, this.sampleRate, from);
  }

  async stop() {
    if (!this.playing) return;
    this.playing = false;
    this.playGen = -1;
    await this.storage.call("stop");
  }

  setTimeline(t: Timeline) {
    if (this.playing) void this.storage.call("setTimeline", t);
  }
}
