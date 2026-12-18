// Helpers for the error boundary, kept apart so the component file exports only components.

const CHUNK_ERROR_RE = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i;
const URL_RE = /(?:https?|github):\/\/[^\s"'`<>)]+/gi;

export function isChunkLoadError(error: Error): boolean {
  return CHUNK_ERROR_RE.test(`${error.name} ${error.message}`);
}

export function sanitizeTechnicalDetails(text: string): string {
  return text.replace(URL_RE, '[redacted-url]');
}
