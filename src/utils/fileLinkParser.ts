/**
 * Parses a file reference such as "src/app.ts:42", "src/app.ts#L42-L50", or "file:///path/file.py#L10".
 */
export function parseFileLinkTarget(rawPath: string, explicitLine?: number): {
  filePath: string;
  line: number | null;
} {
  let cleaned = rawPath.trim();
  if (cleaned.startsWith('file://')) {
    cleaned = decodeURIComponent(cleaned.replace(/^file:\/\//, ''));
  }

  let line: number | null = typeof explicitLine === 'number' && explicitLine > 0 ? explicitLine : null;

  // Match #L123 or #L123-L145
  const hashMatch = cleaned.match(/#L(\d+)(?:-L?\d+)?$/i);
  if (hashMatch) {
    if (line === null) {
      line = Number(hashMatch[1]);
    }
    cleaned = cleaned.slice(0, hashMatch.index);
  }

  // Match :123 or :123:45 (avoiding Windows drive prefix like C:\)
  const colonMatch = cleaned.match(/:(\d+)(?::\d+)?$/);
  if (colonMatch && colonMatch.index !== undefined && colonMatch.index > 1) {
    if (line === null) {
      line = Number(colonMatch[1]);
    }
    cleaned = cleaned.slice(0, colonMatch.index);
  }

  return { filePath: cleaned, line };
}
