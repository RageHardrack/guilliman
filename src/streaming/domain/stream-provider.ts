import { requireText } from './validation';
import { Platform, isPlatform } from './platform';
import { StreamingDomainError } from './streaming-domain-error';

/** A client id is public in an authorize URL, so masking it is hygiene. */
export const MASKED_CLIENT_ID_MIN_LENGTH = 12;

/**
 * `first4…last4` for a client id of 12 characters or longer, `****` otherwise
 * (the spec's masking rule for every response after creation).
 */
export function maskClientId(clientId: string): string {
  const trimmed = clientId.trim();
  if (trimmed.length < MASKED_CLIENT_ID_MIN_LENGTH) {
    return '****';
  }

  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

/** What the admin API answers: never a secret, never a ciphertext. */
export interface StreamProviderMaskedView {
  platform: Platform;
  clientIdMasked: string;
  hasClientSecret: boolean;
  hasWebhookSecret: boolean;
  enabled: boolean;
  scopes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StreamProviderProps {
  id?: string;
  platform: unknown;
  clientId: string;
  clientSecretCipher: string;
  /** Inbound transports only. */
  webhookSecretCipher?: string | null;
  /** Key id of the last write. */
  keyId?: string;
  scopes?: readonly string[];
  enabled?: boolean;
  /** Plain audit column, deliberately not a relation to User. */
  createdByUserId: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * One platform provider row (S1, S7/D11): the app credentials Guilliman uses to
 * talk to that platform. The ciphertext columns are readable by the cipher port
 * and the platform API clients only; every response goes through the masked
 * view.
 */
export class StreamProvider {
  readonly id?: string;
  readonly platform: Platform;
  readonly clientId: string;
  readonly clientSecretCipher: string;
  readonly webhookSecretCipher: string | null;
  readonly keyId: string;
  readonly scopes: string[];
  readonly enabled: boolean;
  readonly createdByUserId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;

  constructor(props: StreamProviderProps) {
    if (!isPlatform(props.platform)) {
      throw new StreamingDomainError('Stream provider platform is unknown');
    }

    this.id = props.id;
    this.platform = props.platform;
    this.clientId = requireText(props.clientId, 'Stream provider clientId');
    this.clientSecretCipher = requireText(
      props.clientSecretCipher,
      'Stream provider clientSecretCipher',
    );
    this.webhookSecretCipher = props.webhookSecretCipher ?? null;
    this.keyId = props.keyId ?? 'v1';
    this.scopes = props.scopes === undefined ? [] : [...props.scopes];
    this.enabled = props.enabled ?? true;
    this.createdByUserId = requireText(
      props.createdByUserId,
      'Stream provider createdByUserId',
    );
    this.createdAt = props.createdAt ?? new Date();
    this.updatedAt = props.updatedAt ?? this.createdAt;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  hasWebhookSecret(): boolean {
    return this.webhookSecretCipher !== null;
  }

  toMaskedJSON(): StreamProviderMaskedView {
    return {
      platform: this.platform,
      clientIdMasked: maskClientId(this.clientId),
      hasClientSecret: true,
      hasWebhookSecret: this.hasWebhookSecret(),
      enabled: this.enabled,
      scopes: [...this.scopes],
      createdAt: this.createdAt.toISOString(),
      updatedAt: this.updatedAt.toISOString(),
    };
  }
}
