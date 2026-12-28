import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiError, ERRORS } from './errors.js';
import { VALIDATION_RULES } from './validation-errors.js';

const docs = readFileSync(
  join(import.meta.dirname, '../../docs/errors.md'),
  'utf8',
);

// A code or a rule is documented when a table row starts with it.
const isDocumented = (name: string) => docs.includes(`| \`${name}\``);

describe('docs/errors.md', () => {
  it.each(Object.keys(ERRORS))('documents the code %s', (code) => {
    expect(isDocumented(code)).toBe(true);
  });

  it.each(VALIDATION_RULES)('documents the validation rule %s', (rule) => {
    expect(isDocumented(rule)).toBe(true);
  });
});

describe('apiError', () => {
  it('sends the code, the status and the message of the table', () => {
    const error = apiError('book_not_found', 'abc');
    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      message: 'Book abc not found',
      errorCode: 'book_not_found',
      details: { bookId: 'abc' },
    });
  });

  it('sends empty details for a code without data', () => {
    expect(apiError('no_free_copy').getResponse()).toMatchObject({
      errorCode: 'no_free_copy',
      details: {},
    });
  });
});
