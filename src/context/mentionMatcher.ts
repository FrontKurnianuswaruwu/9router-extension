import * as path from 'path';
import { MentionCandidate } from '../types';

/**
 * Pure matcher for ranking `@` mention candidates (built-ins, directories, and files).
 */
export function filterMentionCandidates(
  query: string,
  folders: string[],
  files: string[],
  limit = 25
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);

  const builtins: MentionCandidate[] = [
    { kind: 'builtin', id: 'file', label: '@file', detail: 'Active editor file' },
    { kind: 'builtin', id: 'selection', label: '@selection', detail: 'Selected code in editor' },
    { kind: 'builtin', id: 'problems', label: '@problems', detail: 'Workspace errors & warnings' },
    { kind: 'builtin', id: 'workspace', label: '@workspace', detail: 'Workspace file overview' },
  ];

  const matches = (target: string): boolean => {
    const lower = target.toLowerCase();
    return tokens.every((t) => lower.includes(t));
  };

  const results: MentionCandidate[] = [];

  for (const b of builtins) {
    if (!q || matches(`${b.id} ${b.detail}`)) {
      results.push(b);
    }
  }

  const matchedFolders = folders
    .filter((f) => !q || matches(f))
    .sort((a, b) => {
      if (!q) {
        return a.split('/').length - b.split('/').length || a.localeCompare(b);
      }
      const aBase = path.posix.basename(a).toLowerCase().startsWith(q) ? 0 : 1;
      const bBase = path.posix.basename(b).toLowerCase().startsWith(q) ? 0 : 1;
      return aBase - bBase || a.length - b.length;
    })
    .slice(0, 12);

  for (const dir of matchedFolders) {
    results.push({
      kind: 'folder',
      id: `folder:${dir}`,
      label: `${dir}/`,
      detail: 'Directory',
      relPath: dir,
    });
  }

  const remaining = Math.max(0, limit - results.length);
  const matchedFiles = files
    .filter((f) => !q || matches(f))
    .sort((a, b) => {
      if (!q) {
        return a.split('/').length - b.split('/').length || a.localeCompare(b);
      }
      const aBase = path.posix.basename(a).toLowerCase().startsWith(q) ? 0 : 1;
      const bBase = path.posix.basename(b).toLowerCase().startsWith(q) ? 0 : 1;
      return aBase - bBase || a.length - b.length;
    })
    .slice(0, remaining);

  for (const file of matchedFiles) {
    results.push({
      kind: 'file',
      id: `file:${file}`,
      label: file,
      detail: 'File',
      relPath: file,
    });
  }

  return results.slice(0, limit);
}
