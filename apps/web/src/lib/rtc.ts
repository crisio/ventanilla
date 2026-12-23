import { signal } from '@preact/signals';
import type { IceServer, RtcSignal } from '@ventanilla/core';

export type CallState = 'conectando' | 'conectada' | 'inestable' | 'perdida';

export interface CallStats {
  rttMs: number | null;
  /** true si el video pasa por TURN (redes cerradas). */
  relayed: boolean;
  width: number;
  height: number;
  fps: number;
  lossPct: number;
}

interface CallOptions {
  callId: string;
  role: 'totem' | 'asesor';
  ice: IceServer[];
  send(callId: string, s: RtcSignal): void;
}

const CODECS = ['video/H264', 'video/VP9', 'video/VP8', 'video/AV1'];

/** Lo que la pantalla usa de una llamada. También lo cumple la del asesor simulado. */
export type CallView = Pick<Call, 'state' | 'remote' | 'remoteMedia' | 'stats' | 'micOn' | 'camOn' | 'setLocal' | 'signal' | 'setMic' | 'setCam' | 'close'>;

/**
 * Videollamada 1 a 1, directa entre los dos equipos y cifrada de extremo a extremo
 * (DTLS-SRTP). El tótem ofrece y el asesor contesta; ambos pueden reiniciar ICE.
 */
export class Call {
  readonly state = signal<CallState>('conectando');
  readonly remote = signal<MediaStream | null>(null);
  readonly remoteMedia = signal({ audio: true, video: true });
  readonly stats = signal<CallStats | null>(null);
  readonly micOn = signal(true);
  readonly camOn = signal(true);

  private readonly pc: RTCPeerConnection;
  private readonly polite: boolean;
  private making = false;
  private ignore = false;
  private pendingAnswer = false;
  private chain: Promise<void> = Promise.resolve();
  private readonly tracks: MediaStreamTrack[] = [];
  private local: { audio: MediaStreamTrack | null; video: MediaStreamTrack | null } = { audio: null, video: null };
  private statsTimer = 0;
  private graceTimer = 0;
  private prev = { lost: 0, got: 0 };
  private closed = false;

  constructor(private readonly o: CallOptions) {
    this.polite = o.role === 'totem';
    this.pc = new RTCPeerConnection({ iceServers: o.ice as RTCIceServer[], bundlePolicy: 'max-bundle' });
    const pc = this.pc;
    pc.onnegotiationneeded = async () => {
      try {
        this.making = true;
        await pc.setLocalDescription();
        this.describe();
      } catch (e) {
        if (!this.closed) console.error('[llamada] negociación', e);
      } finally {
        this.making = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => this.send({ kind: 'candidate', candidate: (candidate?.toJSON() as Record<string, unknown> | undefined) ?? null });
    pc.ontrack = ({ track }) => {
      this.tracks.push(track);
      this.remote.value = new MediaStream(this.tracks);
    };
    pc.onconnectionstatechange = () => this.onState();
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') pc.restartIce();
    };
    this.statsTimer = window.setInterval(() => void this.poll(), 2000);
  }

  /** Usa copias de las pistas: apagar el video de la llamada no ciega al detector de presencia. */
  async setLocal(stream: MediaStream | null): Promise<void> {
    if (this.closed) return;
    this.local.audio?.stop();
    this.local.video?.stop();
    const audio = stream?.getAudioTracks()[0]?.clone() ?? null;
    const video = stream?.getVideoTracks()[0]?.clone() ?? null;
    this.local = { audio, video };
    if (audio) audio.enabled = this.micOn.value;
    if (video) {
      video.enabled = this.camOn.value;
      video.contentHint = 'motion';
    }
    if (this.o.role === 'totem' && this.pc.getTransceivers().length === 0) {
      this.pc.addTransceiver(audio ?? 'audio', { direction: 'sendrecv' });
      const tx = this.pc.addTransceiver(video ?? 'video', { direction: 'sendrecv', sendEncodings: [{ maxBitrate: 3_500_000, maxFramerate: 30 }] });
      const caps = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
      const rank = (m: string) => (CODECS.indexOf(m) + CODECS.length + 1) % (CODECS.length + 1);
      if (caps && tx.setCodecPreferences) tx.setCodecPreferences([...caps].sort((a, b) => rank(a.mimeType) - rank(b.mimeType)));
    } else await this.attach();
    this.announceMedia();
  }

  private async attach(): Promise<void> {
    for (const t of this.pc.getTransceivers()) {
      const want = t.receiver.track.kind === 'audio' ? this.local.audio : this.local.video;
      if (t.direction !== 'sendrecv' && t.direction !== 'stopped') t.direction = 'sendrecv';
      if (t.sender.track !== want) await t.sender.replaceTrack(want);
    }
  }

  signal(s: RtcSignal): void {
    if (s.kind === 'media') {
      this.remoteMedia.value = { audio: s.audio, video: s.video };
      return;
    }
    // En orden estricto: un candidato no puede adelantarse a su descripción.
    this.chain = this.chain.then(() => this.apply(s)).catch((e: unknown) => {
      if (!this.closed) console.error('[llamada] señal', e);
    });
  }

  private async apply(s: Exclude<RtcSignal, { kind: 'media' }>): Promise<void> {
    const pc = this.pc;
    if (this.closed) return;
    if (s.kind === 'description') {
      const ready = !this.making && (pc.signalingState === 'stable' || this.pendingAnswer);
      this.ignore = !this.polite && s.description.type === 'offer' && !ready;
      if (this.ignore) return;
      this.pendingAnswer = s.description.type === 'answer';
      await pc.setRemoteDescription(s.description as RTCSessionDescriptionInit);
      this.pendingAnswer = false;
      if (s.description.type === 'offer') {
        await this.attach();
        await pc.setLocalDescription();
        this.describe();
        this.announceMedia();
      }
    } else {
      try {
        await pc.addIceCandidate(s.candidate as RTCIceCandidateInit | null);
      } catch (e) {
        if (!this.ignore) throw e;
      }
    }
  }

  setMic(on: boolean): void {
    this.micOn.value = on;
    if (this.local.audio) this.local.audio.enabled = on;
    this.announceMedia();
  }
  setCam(on: boolean): void {
    this.camOn.value = on;
    if (this.local.video) this.local.video.enabled = on;
    this.announceMedia();
  }

  private announceMedia(): void {
    this.send({ kind: 'media', audio: this.micOn.value && !!this.local.audio, video: this.camOn.value && !!this.local.video });
  }
  private describe(): void {
    const d = this.pc.localDescription;
    if (d) this.send({ kind: 'description', description: { type: d.type, sdp: d.sdp } });
  }
  private send(s: RtcSignal): void {
    if (!this.closed) this.o.send(this.o.callId, s);
  }

  private onState(): void {
    clearTimeout(this.graceTimer);
    switch (this.pc.connectionState) {
      case 'connected':
        this.state.value = 'conectada';
        this.announceMedia();
        break;
      case 'disconnected':
        this.state.value = 'inestable';
        this.graceTimer = window.setTimeout(() => this.pc.restartIce(), 2500);
        break;
      case 'failed':
        this.state.value = 'perdida';
        break;
    }
  }

  private async poll(): Promise<void> {
    if (this.pc.connectionState !== 'connected') return;
    let rtt: number | null = null;
    let relayed = false;
    const v = { width: 0, height: 0, fps: 0, lost: 0, got: 0 };
    const all = await this.pc.getStats();
    all.forEach((r: Record<string, unknown> & { type: string }) => {
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') {
        if (typeof r.currentRoundTripTime === 'number') rtt = Math.round(r.currentRoundTripTime * 1000);
        const l = all.get(r.localCandidateId as string) as { candidateType?: string } | undefined;
        const m = all.get(r.remoteCandidateId as string) as { candidateType?: string } | undefined;
        relayed = l?.candidateType === 'relay' || m?.candidateType === 'relay';
      }
      if (r.type === 'inbound-rtp' && r.kind === 'video') {
        v.width = (r.frameWidth as number) ?? 0;
        v.height = (r.frameHeight as number) ?? 0;
        v.fps = Math.round((r.framesPerSecond as number) ?? 0);
        v.lost = (r.packetsLost as number) ?? 0;
        v.got = (r.packetsReceived as number) ?? 0;
      }
    });
    const dl = Math.max(0, v.lost - this.prev.lost);
    const dg = Math.max(0, v.got - this.prev.got);
    this.prev = { lost: v.lost, got: v.got };
    this.stats.value = { rttMs: rtt, relayed, width: v.width, height: v.height, fps: v.fps, lossPct: dl + dg ? Math.round((100 * dl) / (dl + dg)) : 0 };
  }

  close(): void {
    this.closed = true;
    clearInterval(this.statsTimer);
    clearTimeout(this.graceTimer);
    this.local.audio?.stop();
    this.local.video?.stop();
    this.pc.close();
    this.remote.value = null;
  }
}
