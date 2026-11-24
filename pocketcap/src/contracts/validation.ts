export class ContractValidationError extends Error {
  readonly field: string;
  readonly code: string;

  constructor(field: string, message: string, code = 'CONTRACT_VALIDATION_ERROR') {
    super(`${field}: ${message}`);
    this.name = 'ContractValidationError';
    this.field = field;
    this.code = code;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertPlainObject(
  value: unknown,
  field: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ContractValidationError(field, 'must be a plain object', 'INVALID_OBJECT');
  }
  return value;
}

export function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[],
  field: string,
): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ContractValidationError(
        `${field}.${key}`,
        `unknown field "${key}" is rejected by strict allowlist`,
        'UNKNOWN_FIELD',
      );
    }
  }
}

export function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractValidationError(field, 'must be a non-empty string', 'INVALID_STRING');
  }
  return value;
}

export function assertBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ContractValidationError(field, 'must be a boolean', 'INVALID_BOOLEAN');
  }
  return value;
}

export function assertIsoTimestamp(value: unknown, field: string): string {
  const str = assertNonEmptyString(value, field);
  const isoRegex =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!isoRegex.test(str) || Number.isNaN(Date.parse(str))) {
    throw new ContractValidationError(
      field,
      'must be a valid ISO-8601 timestamp with timezone',
      'INVALID_TIMESTAMP',
    );
  }
  return str;
}

export function assertEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ContractValidationError(
      field,
      `must be one of [${allowed.join(', ')}]`,
      'INVALID_ENUM',
    );
  }
  return value as T;
}

export function assertPositiveSafeInteger(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new ContractValidationError(
      field,
      'must be a positive safe integer',
      'INVALID_POSITIVE_INTEGER',
    );
  }
  return value;
}
