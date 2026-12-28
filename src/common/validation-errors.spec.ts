import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  validate,
} from 'class-validator';
import { describeValidationErrors } from './validation-errors.js';

const MAX_NAME = 5;
const MIN_NAME = 2;
const MAX_AGE = 120;
const MIN_AGE = 18;
const COLOURS = ['red', 'green'] as const;

class Sample {
  @IsString()
  @IsNotEmpty()
  @MinLength(MIN_NAME)
  @MaxLength(MAX_NAME)
  name: string;

  @IsInt()
  @Min(MIN_AGE)
  @Max(MAX_AGE)
  age: number;

  @IsEmail()
  email: string;

  @IsIn(COLOURS)
  colour: string;
}

const VALID = { name: 'Anna', age: 30, email: 'a@b.co', colour: 'red' };

// The options setupApp gives the ValidationPipe.
async function fieldsFor(input: object) {
  const errors = await validate(plainToInstance(Sample, input), {
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: true },
  });
  return describeValidationErrors(errors);
}

describe('describeValidationErrors', () => {
  it('reports only required for a missing value, whatever else would fail', async () => {
    expect(await fieldsFor({ ...VALID, name: undefined })).toEqual([
      { field: 'name', rule: 'required' },
    ]);
    expect(await fieldsFor({ ...VALID, email: null })).toEqual([
      { field: 'email', rule: 'required' },
    ]);
  });

  it('reports only required for an empty text', async () => {
    expect(await fieldsFor({ ...VALID, name: '' })).toEqual([
      { field: 'name', rule: 'required' },
    ]);
  });

  it('reports only wrong_type for a value of the wrong type', async () => {
    expect(await fieldsFor({ ...VALID, name: 12345678 })).toEqual([
      { field: 'name', rule: 'wrong_type' },
    ]);
    expect(await fieldsFor({ ...VALID, email: 5 })).toEqual([
      { field: 'email', rule: 'wrong_type' },
    ]);
    expect(await fieldsFor({ ...VALID, age: 'old' })).toEqual([
      { field: 'age', rule: 'wrong_type' },
    ]);
    expect(await fieldsFor({ ...VALID, age: 30.5 })).toEqual([
      { field: 'age', rule: 'wrong_type' },
    ]);
  });

  it('reports invalid_format for a text of the right type', async () => {
    expect(await fieldsFor({ ...VALID, email: 'nope' })).toEqual([
      { field: 'email', rule: 'invalid_format' },
    ]);
  });

  it('carries the limit that the decorator was given', async () => {
    expect(await fieldsFor({ ...VALID, name: 'Annabel' })).toEqual([
      { field: 'name', rule: 'too_long', max: MAX_NAME },
    ]);
    expect(await fieldsFor({ ...VALID, name: 'A' })).toEqual([
      { field: 'name', rule: 'too_short', min: MIN_NAME },
    ]);
    expect(await fieldsFor({ ...VALID, age: MIN_AGE - 1 })).toEqual([
      { field: 'age', rule: 'too_small', min: MIN_AGE },
    ]);
    expect(await fieldsFor({ ...VALID, age: MAX_AGE + 1 })).toEqual([
      { field: 'age', rule: 'too_large', max: MAX_AGE },
    ]);
  });

  it('lists the allowed values', async () => {
    expect(await fieldsFor({ ...VALID, colour: 'blue' })).toEqual([
      { field: 'colour', rule: 'not_allowed', allowed: COLOURS },
    ]);
  });

  it('reports a field that the class does not have as unknown_field', async () => {
    expect(await fieldsFor({ ...VALID, extra: 1 })).toEqual([
      { field: 'extra', rule: 'unknown_field' },
    ]);
  });

  it('reports every field that fails, in the order of the errors', async () => {
    expect(
      await fieldsFor({ ...VALID, name: 'Annabel', colour: 'blue' }),
    ).toEqual([
      { field: 'name', rule: 'too_long', max: MAX_NAME },
      { field: 'colour', rule: 'not_allowed', allowed: COLOURS },
    ]);
  });

  it('reports nothing for a valid value', async () => {
    expect(await fieldsFor(VALID)).toEqual([]);
  });
});
