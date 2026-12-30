import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UnauthorizedException, ExecutionContext } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { TwitchWebhookController } from './twitch-webhook.controller';
import { TwitchWebhookVerifier } from '../adapters/twitch/twitch-webhook.verifier';
import { TwitchEventSubSignatureGuard } from '../guards/twitch-eventsub-signature.guard';
import { IngestStreamEventUseCase } from '../../application/use-cases/ingest-stream-event.use-case';

interface WebhookRequestDouble {
  headers?: Record<string, string | string[]>;
  rawBody?: string | Buffer;
  body?: unknown;
  streamWebhook?: unknown;
}

const contextFor = (request: WebhookRequestDouble): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

const verifiedPayload = {
  ok: true as const,
  platform: 'twitch' as const,
  messageId: 'msg-1',
  messageType: 'notification',
  timestamp: '2026-12-09T23:10:00.000Z',
  payload: { subscription: { id: 's', type: 'channel.cheer' }, event: {} },
};

const buildGuard = (result: unknown) => {
  const verifier = {
    verify: vi.fn().mockResolvedValue(result),
  } as unknown as TwitchWebhookVerifier;

  return { verifier, guard: new TwitchEventSubSignatureGuard(verifier) };
};

describe('TwitchEventSubSignatureGuard', () => {
  it('accepts a verified envelope and hands it to the request', async () => {
    const { guard } = buildGuard(verifiedPayload);
    const request: WebhookRequestDouble = {
      headers: { 'twitch-eventsub-message-id': 'msg-1' },
      rawBody: '{"a":1}',
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.streamWebhook).toEqual(verifiedPayload);
  });

  it('feeds the verifier the raw bytes it received', async () => {
    const { guard, verifier } = buildGuard(verifiedPayload);
    const verify = verifier.verify as unknown as ReturnType<typeof vi.fn>;

    await guard.canActivate(
      contextFor({
        headers: { 'Twitch-Eventsub-Message-Id': 'msg-1' },
        rawBody: Buffer.from('{"a":1}', 'utf8'),
      }),
    );
    expect(verify.mock.calls[0][0]).toEqual({
      rawBody: '{"a":1}',
      headers: { 'twitch-eventsub-message-id': 'msg-1' },
    });

    await guard.canActivate(contextFor({ headers: {}, body: '{"b":2}' }));
    expect(verify.mock.calls[1][0]).toMatchObject({ rawBody: '{"b":2}' });

    await guard.canActivate(contextFor({ headers: {}, body: { b: 2 } }));
    expect(verify.mock.calls[2][0]).toMatchObject({ rawBody: '{"b":2}' });

    await guard.canActivate(contextFor({ headers: {} }));
    expect(verify.mock.calls[3][0]).toMatchObject({ rawBody: '' });
  });

  it('normalizes an array-valued header', async () => {
    const { guard, verifier } = buildGuard(verifiedPayload);
    const verify = verifier.verify as unknown as ReturnType<typeof vi.fn>;

    await guard.canActivate(
      contextFor({
        headers: { 'twitch-eventsub-message-id': ['msg-1', 'msg-2'] },
        rawBody: '{}',
      }),
    );

    expect(verify.mock.calls[0][0]).toMatchObject({
      headers: { 'twitch-eventsub-message-id': 'msg-1' },
    });
  });

  it.each([
    ['missing_headers'],
    ['malformed_timestamp'],
    ['provider_unavailable'],
    ['secret_unavailable'],
    ['malformed_signature'],
    ['stale_timestamp'],
    ['signature_mismatch'],
    ['malformed_payload'],
  ])('answers 401 for %s with no payload details', async (reason) => {
    const { guard } = buildGuard({ ok: false, reason });
    const request: WebhookRequestDouble = {
      headers: {},
      rawBody: '{"a":1}',
    };

    const failure = await guard
      .canActivate(contextFor(request))
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(UnauthorizedException);
    expect((failure as UnauthorizedException).getResponse()).toEqual({
      status: 'error',
      reason,
    });
    expect(request.streamWebhook).toBeUndefined();
  });
});

const buildController = () => {
  const execute = vi.fn();
  const ingest = { execute } as unknown as IngestStreamEventUseCase;

  return { execute, controller: new TwitchWebhookController(ingest) };
};

const replyDouble = () => ({ type: vi.fn() });

describe('TwitchWebhookController (webhook answer contract)', () => {
  it('guards the route with the signature guard and answers 200', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      TwitchWebhookController.prototype.handle,
    ) as unknown[];
    const httpCode = Reflect.getMetadata(
      '__httpCode__',
      TwitchWebhookController.prototype.handle,
    ) as number;

    expect(guards).toContain(TwitchEventSubSignatureGuard);
    expect(httpCode).toBe(200);
  });

  it('echoes the challenge as text/plain, byte-equal', async () => {
    const { controller, execute } = buildController();
    const reply = replyDouble();
    execute.mockResolvedValue({
      status: 'challenge',
      challenge: 'pogchamp-challenge-8f2c1d',
    });

    const body = await controller.handle(
      { streamWebhook: verifiedPayload },
      reply as never,
    );

    expect(body).toBe('pogchamp-challenge-8f2c1d');
    expect(reply.type).toHaveBeenCalledWith('text/plain');
  });

  it('passes the verified envelope to the ingest use case', async () => {
    const { controller, execute } = buildController();
    execute.mockResolvedValue({ status: 'processed' });

    await controller.handle(
      { streamWebhook: verifiedPayload },
      replyDouble() as never,
    );

    expect(execute).toHaveBeenCalledWith({
      platform: 'twitch',
      messageId: 'msg-1',
      messageType: 'notification',
      payload: verifiedPayload.payload,
    });
  });

  it.each([
    [{ status: 'processed' }, { status: 'processed' }],
    [
      { status: 'ignored', reason: 'duplicate' },
      { status: 'ignored', reason: 'duplicate' },
    ],
    [
      { status: 'ignored', reason: 'duplicate_act' },
      { status: 'ignored', reason: 'duplicate_act' },
    ],
    [{ status: 'revoked' }, { status: 'revoked' }],
    [
      { status: 'error', reason: 'normalize_failed' },
      { status: 'error', reason: 'normalize_failed' },
    ],
  ])('answers the ingest outcome %s', async (outcome, expected) => {
    const { controller, execute } = buildController();
    execute.mockResolvedValue(outcome);

    const body = await controller.handle(
      { streamWebhook: verifiedPayload },
      replyDouble() as never,
    );

    expect(body).toEqual(expected);
  });

  it('refuses a request the guard did not verify', async () => {
    const { controller, execute } = buildController();

    await expect(
      controller.handle({}, replyDouble() as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(execute).not.toHaveBeenCalled();
  });
});
