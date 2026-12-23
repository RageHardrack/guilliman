import { ValidationPipe, type INestApplication } from '@nestjs/common';

/**
 * S6 (AUTH-11): every DTO-bound \`@Body()\`/\`@Query()\` is whitelisted and
 * unknown fields are refused with a 400 in the usual error envelope.
 *
 * \`enableImplicitConversion\` stays off on purpose: a JSON number is already a
 * number, an ISO date stays a string for the services that call \`new Date\`,
 * and any field that ever needs a conversion gets an explicit \`@Type\` or
 * \`@Transform\` instead of silently coercing every decorated property.
 *
 * Routes without a DTO class (webhooks, MCP HTTP, the streaming feed, the
 * catalog import and \`PATCH /users/me\`) expose \`Object\`, \`unknown\` or
 * \`@Req()\` and are therefore skipped by Nest's ValidationPipe.
 */
export function createGlobalValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  });
}

export function configureValidation(app: INestApplication): void {
  app.useGlobalPipes(createGlobalValidationPipe());
}
