/** Splits a search text into its words; a record matches when every word is in its text. */
export function splitSearchWords(search: string): string[] {
  return search.split(/\s+/).filter((word) => word !== '');
}

/**
 * SQL that is true when the word is in the text, ignoring case and accents.
 * `text` is a trusted SQL expression and `param` the name of the bound
 * parameter that holds the word. It uses strpos on the unaccented text, not
 * LIKE: unaccent turns U+FF05 into %, which would act as a wildcard.
 */
export function wordMatchSql(text: string, param: string): string {
  return `strpos(lower(unaccent(${text})), lower(unaccent(:${param}))) > 0`;
}
