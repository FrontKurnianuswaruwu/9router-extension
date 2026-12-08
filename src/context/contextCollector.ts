import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveSafeWorkspacePath } from '../tools/workspaceTools';
import { ContextAttachment, MentionCandidate } from '../types';
import { filterMentionCandidates } from './mentionMatcher';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  'coverage',
  '.idea',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt',
  '.py', '.go', '.rs', '.java', '.kt', '.dart', '.php', '.rb', '.sh',
  '.yml', '.yaml', '.toml', '.ini', '.env', '.xml', '.html', '.css', '.scss',
  '.sql', '.vue', '.svelte', '.c', '.cpp', '.h', '.hpp', 'Dockerfile',
]);

interface CachedIndex {
  root: string;
  timestamp: number;
  folders: string[];
  files: string[];
}

let mentionIndexCache: CachedIndex | null = null;

async function getWorkspaceIndex(): Promise<{ root: string; folders: string[]; files: string[] } | null> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return null;
  }
  const root = folder.uri.fsPath;
  const now = Date.now();
  if (mentionIndexCache && mentionIndexCache.root === root && now - mentionIndexCache.timestamp < 10_000) {
    return {
      root,
      folders: mentionIndexCache.folders,
      files: mentionIndexCache.files,
    };
  }

  const folders: string[] = [];
  const files: string[] = [];
  const maxFiles = 3000;
  const maxFolders = 1000;

  // Breadth-First Search so top-level & shallow folders across ALL projects are indexed first
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];

  while (queue.length > 0 && (files.length < maxFiles || folders.length < maxFolders)) {
    const current = queue.shift()!;
    if (current.depth > 5) {
      continue;
    }
    let entries;
    try {
      entries = await fs.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(current.dir, entry.name);
      const rel = path.relative(root, fullPath).split(path.sep).join('/');

      if (entry.isDirectory()) {
        if (folders.length < maxFolders) {
          folders.push(rel);
        }
        if (current.depth < 5) {
          queue.push({ dir: fullPath, depth: current.depth + 1 });
        }
      } else if (entry.isFile()) {
        if (files.length < maxFiles) {
          files.push(rel);
        }
      }
    }
  }
  folders.sort();
  files.sort();

  mentionIndexCache = { root, timestamp: now, folders, files };
  return { root, folders, files };
}

/**
 * Searches workspace directories, files, and built-in contexts for `@` autocomplete.
 */
export async function searchWorkspaceMentions(query: string): Promise<MentionCandidate[]> {
  const index = await getWorkspaceIndex();
  if (!index) {
    return filterMentionCandidates(query, [], []);
  }
  return filterMentionCandidates(query, index.folders, index.files);
}

/**
 * Collects a specific file or directory attachment by workspace-relative path.
 */
export async function collectPathAttachment(
  kind: 'file' | 'folder',
  relPath: string
): Promise<ContextAttachment | null> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return null;
  }
  const root = folder.uri.fsPath;
  const fullPath = resolveSafeWorkspacePath(root, relPath);
  const normalizedRel = path.relative(root, fullPath).split(path.sep).join('/') || '.';

  if (kind === 'file') {
    try {
      const stat = await fs.stat(fullPath);
      if (stat.size > 512 * 1024) {
        return {
          type: 'file',
          label: `@${normalizedRel}`,
          content: `File (${normalizedRel}) is too large (${Math.round(stat.size / 1024)} KB). Use read_file with line ranges to inspect specific sections.`,
        };
      }
      const text = (await fs.readFile(fullPath, 'utf8')).slice(0, 20_000);
      const ext = path.extname(fullPath).replace(/^\./, '');
      return {
        type: 'file',
        label: `@${normalizedRel}`,
        content: `File (${normalizedRel}):\n\`\`\`${ext}\n${text}\n\`\`\``,
      };
    } catch {
      return null;
    }
  }

  // Folder attachment: collect directory tree + compact preview of key small text files
  const treeLines: string[] = [];
  const candidateFiles: string[] = [];
  const maxEntries = 100;

  async function walkDir(current: string, depth: number): Promise<void> {
    if (depth > 3 || treeLines.length >= maxEntries) {
      return;
    }
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name) || treeLines.length >= maxEntries) {
        continue;
      }
      const childPath = path.join(current, entry.name);
      const indent = '  '.repeat(depth);
      if (entry.isDirectory()) {
        treeLines.push(`${indent}${entry.name}/`);
        await walkDir(childPath, depth + 1);
      } else if (entry.isFile()) {
        treeLines.push(`${indent}${entry.name}`);
        candidateFiles.push(childPath);
      }
    }
  }

  await walkDir(fullPath, 0);

  // Include compact contents for up to 6 small text files (budget: 18,000 chars)
  const fileSnippets: string[] = [];
  let charBudget = 18_000;
  for (const fPath of candidateFiles) {
    if (fileSnippets.length >= 6 || charBudget <= 1000) {
      break;
    }
    const base = path.basename(fPath);
    const ext = path.extname(fPath).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && !TEXT_EXTENSIONS.has(base)) {
      continue;
    }
    try {
      const stat = await fs.stat(fPath);
      if (stat.size > 32 * 1024) {
        continue;
      }
      const raw = await fs.readFile(fPath, 'utf8');
      const snippet = raw.slice(0, Math.min(4000, charBudget));
      charBudget -= snippet.length;
      const relFile = path.relative(root, fPath).split(path.sep).join('/');
      fileSnippets.push(`### ${relFile}\n\`\`\`${ext.replace(/^\./, '')}\n${snippet}\n\`\`\``);
    } catch {
      // Skip unreadable/binary files
    }
  }

  const sections = [
    `Directory (${normalizedRel}/) — ${treeLines.length} entries:`,
    '```text\n' + (treeLines.join('\n') || '(empty directory)') + '\n```',
  ];

  if (fileSnippets.length > 0) {
    sections.push(
      `Key file previews inside ${normalizedRel}/ (use read_file for any other file):`,
      fileSnippets.join('\n\n')
    );
  }

  return {
    type: 'folder',
    label: `@${normalizedRel}/`,
    content: sections.join('\n\n'),
  };
}

/**
 * Collects built-in context from the active editor, selection, or workspace diagnostics.
 */
export async function collectContextAttachment(
  kind: Exclude<ContextAttachment['type'], 'folder'>
): Promise<ContextAttachment | null> {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';

  if (kind === 'file') {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return null;
    }
    const rel = root
      ? path.relative(root, editor.document.uri.fsPath).split(path.sep).join('/')
      : editor.document.fileName;
    const text = editor.document.getText().slice(0, 16000);
    return {
      type: 'file',
      label: `@file:${rel}`,
      content: `Active File (${rel}):\n\`\`\`${editor.document.languageId}\n${text}\n\`\`\``,
    };
  }

  if (kind === 'selection') {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      return null;
    }
    const rel = root
      ? path.relative(root, editor.document.uri.fsPath).split(path.sep).join('/')
      : editor.document.fileName;
    const selected = editor.document.getText(editor.selection);
    const startLine = editor.selection.start.line + 1;
    const endLine = editor.selection.end.line + 1;
    return {
      type: 'selection',
      label: `@selection:${rel}:${startLine}-${endLine}`,
      content: `Selected Code (${rel} lines ${startLine}-${endLine}):\n\`\`\`${editor.document.languageId}\n${selected}\n\`\`\``,
    };
  }

  if (kind === 'problems') {
    const diags = vscode.languages.getDiagnostics();
    const lines: string[] = [];
    for (const [uri, list] of diags) {
      for (const d of list) {
        if (
          d.severity === vscode.DiagnosticSeverity.Error ||
          d.severity === vscode.DiagnosticSeverity.Warning
        ) {
          const rel = root ? path.relative(root, uri.fsPath).split(path.sep).join('/') : uri.fsPath;
          const sev = d.severity === vscode.DiagnosticSeverity.Error ? 'ERROR' : 'WARN';
          lines.push(`${rel}:${d.range.start.line + 1} [${sev}] ${d.message}`);
        }
      }
    }
    if (lines.length === 0) {
      return {
        type: 'problems',
        label: '@problems',
        content: 'Workspace Problems: No errors or warnings.',
      };
    }
    return {
      type: 'problems',
      label: '@problems',
      content: `Workspace Problems (${lines.length}):\n${lines.slice(0, 50).join('\n')}`,
    };
  }

  if (kind === 'workspace') {
    const uris = await vscode.workspace.findFiles(
      '**/*',
      '{**/node_modules/**,**/.git/**,**/dist/**,**/.next/**}',
      80
    );
    const files = uris
      .map((u) => (root ? path.relative(root, u.fsPath).split(path.sep).join('/') : u.fsPath))
      .sort();
    return {
      type: 'workspace',
      label: '@workspace',
      content: `Workspace Files (${files.length}):\n${files.join('\n')}`,
    };
  }

  return null;
}
