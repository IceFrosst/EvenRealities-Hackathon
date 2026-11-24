import { AudioInputSource, type AudioEvent } from '@evenrealities/even_hub_sdk';
import {
  MAX_MIC_CAPTURE_MS,
  PCM_BYTES_PER_SAMPLE,
  PCM_SAMPLE_RATE_HZ,
} from './constants.ts';

export interface MicCaptureResult {
  readonly source: AudioInputSource;
  readonly pcmBytes: Uint8Array;
  readonly totalBytes: number;
  readonly sampleCount: number;
  readonly durationMs: number;
  readonly frameCount: number;
  readonly truncatedAtCap: boolean;
}

/**
 * Manages press-to-talk PCM audio accumulation from EvenHub AudioEvent.
 * Enforces SDK prerequisite: startup page MUST be created before audioControl(true).
 */
export class MicCaptureController {
  private startupPageReady = false;
  private listening = false;
  private activeSource: AudioInputSource = AudioInputSource.Glasses;
  private chunks: Uint8Array[] = [];
  private totalBytes = 0;
  private truncatedAtCap = false;

  private readonly maxCaptureBytes =
    (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE * MAX_MIC_CAPTURE_MS) / 1000;

  markStartupPageReady(): void {
    this.startupPageReady = true;
  }

  get isStartupPageReady(): boolean {
    return this.startupPageReady;
  }

  get isListening(): boolean {
    return this.listening;
  }

  beginCapture(source: AudioInputSource = AudioInputSource.Glasses): void {
    if (!this.startupPageReady) {
      throw new Error(
        'Cannot open EvenHub mic before createStartUpPageContainer succeeds (per SDK rule)',
      );
    }
    this.listening = true;
    this.activeSource = source;
    this.chunks = [];
    this.totalBytes = 0;
    this.truncatedAtCap = false;
  }

  pushAudioEvent(event: AudioEvent): boolean {
    if (!this.listening) {
      return false;
    }
    const frame = event.audioPcm;
    if (!(frame instanceof Uint8Array) || frame.byteLength === 0) {
      return false;
    }
    if (this.totalBytes >= this.maxCaptureBytes) {
      this.truncatedAtCap = true;
      return false;
    }
    const remaining = this.maxCaptureBytes - this.totalBytes;
    const slice = frame.byteLength <= remaining ? frame : frame.subarray(0, remaining);
    if (frame.byteLength > remaining) {
      this.truncatedAtCap = true;
    }
    this.chunks.push(slice);
    this.totalBytes += slice.byteLength;
    return true;
  }

  endCapture(): MicCaptureResult {
    this.listening = false;
    const pcmBytes = new Uint8Array(this.totalBytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      pcmBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const sampleCount = Math.floor(this.totalBytes / PCM_BYTES_PER_SAMPLE);
    const durationMs = Math.round((sampleCount / PCM_SAMPLE_RATE_HZ) * 1000);
    const frameCount = this.chunks.length;
    this.chunks = [];
    this.totalBytes = 0;

    return {
      source: this.activeSource,
      pcmBytes,
      totalBytes: pcmBytes.byteLength,
      sampleCount,
      durationMs,
      frameCount,
      truncatedAtCap: this.truncatedAtCap,
    };
  }
}
