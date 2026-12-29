import { BadRequestException } from '@nestjs/common';

export function parseOptionalDate(
  field: string,
  value: string | undefined,
): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(
      `${field} must be a valid ISO 8601 date string`,
    );
  }
  return parsed;
}

export function parseRequiredDate(field: string, value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(
      `${field} must be a valid ISO 8601 date string`,
    );
  }
  return parsed;
}
