/**
 * Domain-level invariant violation inside the streaming core. The webhook and
 * admin adapters map it to their own outcome; nothing here depends on NestJS
 * or Prisma.
 */
export class StreamingDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamingDomainError';
  }
}
