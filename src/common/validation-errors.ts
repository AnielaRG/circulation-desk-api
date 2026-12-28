import { getMetadataStorage, type ValidationError } from 'class-validator';

/** Every rule a `validation_failed` field can report; docs/errors.md lists them. */
export const VALIDATION_RULES = [
  'required',
  'wrong_type',
  'invalid_format',
  'too_short',
  'too_long',
  'too_small',
  'too_large',
  'not_allowed',
  'unknown_field',
] as const;
export type ValidationRule = (typeof VALIDATION_RULES)[number];

export type FieldError = { field: string } & (
  | { rule: 'required' | 'wrong_type' | 'invalid_format' | 'unknown_field' }
  | { rule: 'too_short' | 'too_small'; min: number }
  | { rule: 'too_long' | 'too_large'; max: number }
  | { rule: 'not_allowed'; allowed: readonly unknown[] }
);

// The keys of ValidationError.constraints, which are the names of the
// class-validator decorators.
const UNKNOWN_FIELD = 'whitelistValidation';
const TYPE_RULES = new Set(['isString', 'isInt', 'isObject']);
// These fail on any value that is not a string, so such a value is a wrong
// type, not a wrong length or format.
const STRING_RULES = new Set([
  'maxLength',
  'minLength',
  'matches',
  'isEmail',
  'isUuid',
]);

/**
 * The number a decorator was given, such as the 300 of `@MaxLength(300)`, read
 * back from the decorator itself, so the limit is written only once. The error
 * must carry its target (`validationError: { target: true }`).
 */
function limitOf({ target, property }: ValidationError, key: string): unknown {
  const metadatas = getMetadataStorage().getTargetValidationMetadatas(
    target!.constructor,
    '',
    false,
    false,
  );
  return metadatas.find((m) => m.propertyName === property && m.name === key)
    ?.constraints[0];
}

function toFieldErrors(error: ValidationError): FieldError[] {
  const field = error.property;
  const failed = Object.keys(error.constraints ?? {});
  if (failed.includes(UNKNOWN_FIELD)) {
    return [{ field, rule: 'unknown_field' }];
  }
  // A body such as `[]` is present but not an object, so it is a wrong type.
  // Nest reports it with an error that has no value, which would look like a
  // missing one, but also no target: a missing field always has its target.
  if (failed.includes('isObject') && error.target === undefined) {
    return [{ field, rule: 'wrong_type' }];
  }
  // A missing value fails every rule of the field, and an empty text fails
  // its length rules too: all of that is one `required`.
  if (
    error.value === undefined ||
    error.value === null ||
    failed.includes('isNotEmpty')
  ) {
    return [{ field, rule: 'required' }];
  }
  if (
    failed.some((key) => TYPE_RULES.has(key)) ||
    (typeof error.value !== 'string' &&
      failed.some((key) => STRING_RULES.has(key)))
  ) {
    return [{ field, rule: 'wrong_type' }];
  }
  return failed.map((key): FieldError => {
    switch (key) {
      case 'minLength':
        return { field, rule: 'too_short', min: limitOf(error, key) as number };
      case 'maxLength':
        return { field, rule: 'too_long', max: limitOf(error, key) as number };
      case 'min':
        return { field, rule: 'too_small', min: limitOf(error, key) as number };
      case 'max':
        return { field, rule: 'too_large', max: limitOf(error, key) as number };
      case 'isIn':
        return {
          field,
          rule: 'not_allowed',
          allowed: limitOf(error, key) as unknown[],
        };
      default:
        // matches, isEmail and isUuid, and any format rule added later.
        return { field, rule: 'invalid_format' };
    }
  });
}

/** The machine-readable form of the errors of a failed validation. */
export function describeValidationErrors(
  errors: ValidationError[],
): FieldError[] {
  return errors.flatMap(toFieldErrors);
}
