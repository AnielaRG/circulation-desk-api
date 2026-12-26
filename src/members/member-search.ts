/** Splits a search text into its words; a member matches when every word is in the name. */
export function splitSearchWords(search: string): string[] {
  return search.split(/\s+/).filter((word) => word !== '');
}
