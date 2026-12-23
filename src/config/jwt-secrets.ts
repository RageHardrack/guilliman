import { ConfigService } from '@nestjs/config';

export const MIN_JWT_SECRET_LENGTH = 32;

const JWT_SECRET_VARIABLE = 'JWT_SECRET';
const LEON_JWT_SECRET_VARIABLE = 'LEON_JWT_SECRET';

function readRequiredSecret(
  config: ConfigService,
  variableName: string,
): string {
  const value = config.get<string>(variableName);

  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `${variableName} is required and must be at least ${MIN_JWT_SECRET_LENGTH} characters long`,
    );
  }

  if (value.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `${variableName} must be at least ${MIN_JWT_SECRET_LENGTH} characters long`,
    );
  }

  return value;
}

export function resolveJwtSecret(config: ConfigService): string {
  return readRequiredSecret(config, JWT_SECRET_VARIABLE);
}

export function resolveLeonJwtSecret(config: ConfigService): string {
  const leonSecret = readRequiredSecret(config, LEON_JWT_SECRET_VARIABLE);
  const tiqueSecret = resolveJwtSecret(config);

  if (leonSecret === tiqueSecret) {
    throw new Error(
      `${LEON_JWT_SECRET_VARIABLE} must differ from ${JWT_SECRET_VARIABLE}`,
    );
  }

  return leonSecret;
}
