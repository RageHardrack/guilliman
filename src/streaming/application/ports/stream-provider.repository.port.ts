import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';

export interface CreateStreamProviderData {
  platform: Platform;
  clientId: string;
  clientSecretCipher: string;
  webhookSecretCipher?: string | null;
  keyId: string;
  scopes?: readonly string[];
  enabled?: boolean;
  createdByUserId: string;
}

export interface UpdateStreamProviderData {
  clientId?: string;
  clientSecretCipher?: string;
  webhookSecretCipher?: string | null;
  keyId?: string;
  scopes?: readonly string[];
  enabled?: boolean;
}

/**
 * The provider registry (S1, S7/D11). Reads return the entity including the
 * ciphertext columns, because only the cipher port and the platform API clients
 * read them; every response goes through `toMaskedJSON`. Writes come from the
 * admin use cases only.
 */
export abstract class StreamProviderRepository {
  abstract findById(id: string): Promise<StreamProvider | null>;
  abstract findByPlatform(platform: Platform): Promise<StreamProvider | null>;
  abstract findAll(): Promise<StreamProvider[]>;
  abstract create(data: CreateStreamProviderData): Promise<StreamProvider>;
  /** A second row for the same platform is the adapter's 409, never an update. */
  abstract update(
    platform: Platform,
    data: UpdateStreamProviderData,
  ): Promise<StreamProvider>;
  abstract delete(platform: Platform): Promise<boolean>;
}
