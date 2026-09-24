/**
 * Slug helper: "Wireless Headphones 2.0" ──> "wireless-headphones-20".
 * Used for URL-friendly, unique product/category identifiers.
 */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}