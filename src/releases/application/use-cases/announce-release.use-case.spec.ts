import { EmbedBuilder } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { AnnounceReleaseUseCase } from './announce-release.use-case';
import {
  InMemoryAnnouncedReleaseStore,
  StubReleaseNotifier,
} from '../../../../test/helpers/fake-announced-release.store';

const embed = new EmbedBuilder().setTitle('Release');

describe('AnnounceReleaseUseCase (S2)', () => {
  it('claims the marker, sends the embed and keeps the marker on success', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    const notifier = new StubReleaseNotifier([true]);
    const useCase = new AnnounceReleaseUseCase(store, notifier);

    const outcome = await useCase.execute({
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      channelId: 'chan-1',
      embed,
    });

    expect(outcome).toEqual({ status: 'announced' });
    expect(store.has('RageHardrack/guilliman', 'v0.19.0')).toBe(true);
    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0]).toEqual({ channelId: 'chan-1', embed });
  });

  it('does not send when the marker already exists', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    await store.claim('RageHardrack/guilliman', 'v0.19.0');
    const notifier = new StubReleaseNotifier([true]);
    const useCase = new AnnounceReleaseUseCase(store, notifier);

    const outcome = await useCase.execute({
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      channelId: 'chan-1',
      embed,
    });

    expect(outcome).toEqual({ status: 'already_announced' });
    expect(notifier.calls).toHaveLength(0);
  });

  it('releases the marker when Discord returns false so a retry can publish', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    const notifier = new StubReleaseNotifier([false, true]);
    const useCase = new AnnounceReleaseUseCase(store, notifier);

    const failed = await useCase.execute({
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      channelId: 'chan-1',
      embed,
    });

    expect(failed).toEqual({ status: 'failed' });
    expect(store.has('RageHardrack/guilliman', 'v0.19.0')).toBe(false);

    const retried = await useCase.execute({
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      channelId: 'chan-1',
      embed,
    });

    expect(retried).toEqual({ status: 'announced' });
    expect(notifier.calls).toHaveLength(2);
  });

  it('releases the marker and rethrows when the Discord send throws', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    const failure = new Error('Discord down');
    const notifier = new StubReleaseNotifier([failure, true]);
    const useCase = new AnnounceReleaseUseCase(store, notifier);

    await expect(
      useCase.execute({
        repository: 'RageHardrack/guilliman',
        tag: 'v0.19.0',
        channelId: 'chan-1',
        embed,
      }),
    ).rejects.toBe(failure);

    expect(store.has('RageHardrack/guilliman', 'v0.19.0')).toBe(false);
  });

  it('concurrent claims of the same release result in exactly one send', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    const notifier = new StubReleaseNotifier([true]);
    const useCase = new AnnounceReleaseUseCase(store, notifier);
    const input = {
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      channelId: 'chan-1',
      embed,
    };

    const outcomes = await Promise.all([
      useCase.execute(input),
      useCase.execute(input),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      'already_announced',
      'announced',
    ]);
    expect(notifier.calls).toHaveLength(1);
    expect(store.has('RageHardrack/guilliman', 'v0.19.0')).toBe(true);
  });
});
