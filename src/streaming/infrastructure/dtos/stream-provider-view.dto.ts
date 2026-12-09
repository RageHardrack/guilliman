import { Platform } from '../../domain/platform';
import { maskClientId } from '../../domain/stream-provider';
import { StreamProvider } from '../../domain/stream-provider';
import { RegisteredStreamProvider } from '../../application/use-cases/register-stream-provider.use-case';

/**
 * The registry response shapes of the spec. Masking lives here, in one place,
 * instead of at each call site: no response ever carries a client secret, a
 * webhook secret (except the one-time generated value) or a ciphertext.
 */
export interface StreamProviderListView {
  platform: Platform;
  clientIdMasked: string;
  hasClientSecret: boolean;
  hasWebhookSecret: boolean;
  enabled: boolean;
  scopes: string[];
  callbackUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StreamProviderDetailView extends StreamProviderListView {
  id: string | null;
}

export interface CreatedStreamProviderView {
  id: string | null;
  platform: Platform;
  clientId: string;
  hasClientSecret: boolean;
  webhookSecret: string | null;
}

export function toStreamProviderListView(
  provider: StreamProvider,
  callbackUrl: string | null,
): StreamProviderListView {
  return { ...provider.toMaskedJSON(), callbackUrl };
}

export function toStreamProviderDetailView(
  provider: StreamProvider,
  callbackUrl: string | null,
): StreamProviderDetailView {
  return {
    id: provider.id ?? null,
    ...toStreamProviderListView(provider, callbackUrl),
  };
}

export function toCreatedStreamProviderView(
  registered: RegisteredStreamProvider,
): CreatedStreamProviderView {
  return {
    id: registered.provider.id ?? null,
    platform: registered.provider.platform,
    clientId: maskClientId(registered.provider.clientId),
    hasClientSecret: true,
    webhookSecret: registered.generatedWebhookSecret,
  };
}
