import type { EmbedBuilder } from 'discord.js';

import { ReleaseNotifier } from '../../src/releases/application/ports/release-notifier.port';
import { AnnouncedReleaseStore } from '../../src/releases/application/ports/announced-release.store.port';

function markerKey(repository: string, tag: string): string {
  return `${repository}\u0000${tag}`;
}

/**
 * In-memory double of the announced-release marker table. `claim` is atomic
 * like the database unique constraint: an existing marker answers `false`.
 */
export class InMemoryAnnouncedReleaseStore extends AnnouncedReleaseStore {
  readonly markers = new Map<string, Date>();

  async claim(repository: string, tag: string): Promise<boolean> {
    const key = markerKey(repository, tag);
    if (this.markers.has(key)) {
      return false;
    }
    this.markers.set(key, new Date());
    return true;
  }

  async release(repository: string, tag: string): Promise<void> {
    this.markers.delete(markerKey(repository, tag));
  }

  has(repository: string, tag: string): boolean {
    return this.markers.has(markerKey(repository, tag));
  }
}

export class StubReleaseNotifier extends ReleaseNotifier {
  readonly calls: Array<{ channelId: string; embed: EmbedBuilder }> = [];
  private readonly results: Array<boolean | Error>;

  constructor(results: Array<boolean | Error> = [true]) {
    super();
    this.results = [...results];
  }

  async send(input: {
    channelId: string;
    embed: EmbedBuilder;
  }): Promise<boolean> {
    this.calls.push(input);
    const next =
      this.results.length > 1 ? this.results.shift() : this.results[0];
    if (next instanceof Error) {
      throw next;
    }
    return next ?? true;
  }
}
