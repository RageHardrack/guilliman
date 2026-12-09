import { Platform } from '../../domain/platform';
import { ActDescriptor } from '../../domain/act-key';
import { NormalizedStreamEvent } from '../../domain/stream-event';

/** One normalized event plus the act a chat frame represents, if any (D12). */
export interface NormalizedStreamNotification {
  readonly event: NormalizedStreamEvent;
  /** The act a chat carrier stands for, so the hold rule can key on it. */
  readonly act: ActDescriptor | null;
}

export type NormalizationResult =
  | {
      readonly status: 'processed';
      readonly notification: NormalizedStreamNotification;
    }
  | {
      readonly status: 'ignored';
      readonly reason: 'unknown_event_type' | 'unsupported_payload';
    };

/**
 * One normalizer per platform (D2, D3): the only place a platform payload
 * becomes a `ChatMessage` or a `StreamAlert`. Anything it does not understand
 * answers `ignored`, never an untyped object.
 */
export abstract class StreamEventNormalizer {
  abstract readonly platform: Platform;
  abstract normalize(envelope: unknown): NormalizationResult;
}
