export type ValidationResult =
  { readonly valid: true } | { readonly valid: false; readonly errors: readonly string[] };

export function validResult(): ValidationResult {
  return { valid: true };
}

export function invalidResult(errors: readonly string[]): ValidationResult {
  return { valid: false, errors };
}

export function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

export function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

export function isNonBlankString(value: string): boolean {
  return value.trim().length > 0;
}
