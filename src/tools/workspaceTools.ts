import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { AgentMode, FileSnapshot, ToolDefinition, ToolExecutionResult } from '../types';

const READ_ONLY_TOOL_NAMES = new Set([
  'read_file',
  'list_directory',
  'list_files',
  'search_files',
  'get_diagnostics',
]);

export function isReadOnlyTool(toolName: string): boolean {
  return READ_ONLY_TOOL_NAMES.has(toolName);
}

export function isCommandTool(toolName: string): boolean {
  return toolName === 'run_command';
}

const ALL_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read the contents of a file in the workspace. Optionally specify startLine and endLine (1-based).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from workspace root (or absolute path inside workspace).' },
          startLine: { type: 'number', description: 'Optional 1-based start line.' },
          endLine: { type: 'number', description: 'Optional 1-based end line.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: 'List immediate files and subdirectories inside a workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative directory path from workspace root (defaults to ".").' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories in the workspace matching an optional glob pattern.',
      parameters: {
        type: 'object',
        properties: {
          glob: { type: 'string', description: 'Glob pattern, e.g. "**/*.ts" or "src/**". Defaults to "**/*".' },
          maxResults: { type: 'number', description: 'Maximum number of files to return (default 100).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Recursively search for text or regex pattern across the entire workspace (or a specific subdirectory). Uses fast full-workspace search.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text or regex pattern to search for.' },
          path: { type: 'string', description: 'Optional relative subdirectory path to narrow search (defaults to entire workspace).' },
          includeGlob: { type: 'string', description: 'Optional filename glob filter, e.g. "*.py" or "*.ts".' },
          maxResults: { type: 'number', description: 'Max matching lines to return (default 60).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_diagnostics',
      description: 'Get compiler/linter errors and warnings from VS Code Problems pane.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional file path to filter diagnostics.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create a new file or completely overwrite an existing file in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from workspace root.' },
          content: { type: 'string', description: 'Full file content to write.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace an exact text snippet in an existing workspace file.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from workspace root.' },
          target: { type: 'string', description: 'Exact existing text to replace (must match uniquely).' },
          replacement: { type: 'string', description: 'New text to replace the target with.' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a shell command in the workspace root directory.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute.' },
        },
        required: ['command'],
      },
    },
  },
];

/**
 * Returns the tools allowed for the given mode.
 */
export function getToolsForMode(mode: AgentMode): ToolDefinition[] {
  if (mode === 'ask') {
    return [];
  }
  if (mode === 'plan') {
    return ALL_TOOL_DEFINITIONS.filter((t) => isReadOnlyTool(t.function.name));
  }
  return ALL_TOOL_DEFINITIONS;
}

function getWorkspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error('No workspace folder is currently open.');
  }
  return folder.uri.fsPath;
}

/**
 * Resolves a user/model-supplied path safely inside the workspace root.
 */
export function resolveSafeWorkspacePath(root: string, targetPath: string): string {
  const normalizedRoot = path.resolve(root);
  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(normalizedRoot, targetPath);

  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) {
    throw new Error(`Access denied: "${targetPath}" is outside the workspace root.`);
  }
  return resolved;
}

export function summarizeToolCall(toolName: string, rawArgs: string): { summary: string; details: string } {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(rawArgs || '{}') as Record<string, unknown>;
  } catch {
    return { summary: `${toolName}(...)`, details: rawArgs };
  }

  switch (toolName) {
    case 'read_file':
      return { summary: `Read ${String(args.path ?? '')}`, details: rawArgs };
    case 'list_directory':
      return { summary: `Browse ${String(args.path ?? '.')}/`, details: rawArgs };
    case 'list_files':
      return { summary: `List files (${String(args.glob ?? '**/*')})`, details: rawArgs };
    case 'search_files':
      return { summary: `Search "${String(args.query ?? '')}"`, details: rawArgs };
    case 'get_diagnostics':
      return { summary: `Check diagnostics${args.path ? ` (${String(args.path)})` : ''}`, details: rawArgs };
    case 'write_file': {
      const content = String(args.content ?? '');
      return {
        summary: `Write ${String(args.path ?? '')} (${content.split('\n').length} lines)`,
        details: content.slice(0, 1500),
      };
    }
    case 'edit_file':
      return {
        summary: `Edit ${String(args.path ?? '')}`,
        details: `--- TARGET ---\n${String(args.target ?? '')}\n+++ REPLACEMENT +++\n${String(args.replacement ?? '')}`,
      };
    case 'run_command':
      return {
        summary: `Run: ${String(args.command ?? '')}`,
        details: String(args.command ?? ''),
      };
    default:
      return { summary: toolName, details: rawArgs };
  }
}

export interface ToolExecutionOptions {
  signal?: AbortSignal;
  onOutput?: (accumulated: string) => void;
  timeoutMs?: number;
}

/**
 * Executes a workspace tool call and returns structured output.
 */
export async function executeWorkspaceTool(
  toolName: string,
  rawArgs: string,
  options?: ToolExecutionOptions
): Promise<ToolExecutionResult> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(rawArgs || '{}') as Record<string, unknown>;
  } catch (err) {
    return {
      success: false,
      output: `Invalid JSON arguments for ${toolName}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const root = getWorkspaceRoot();

    switch (toolName) {
      case 'read_file': {
        const filePath = resolveSafeWorkspacePath(root, String(args.path ?? ''));
        const content = await fs.readFile(filePath, 'utf8');
        const lines = content.split(/\r?\n/);
        const start = Math.max(1, Number(args.startLine ?? 1));
        const end = Math.min(lines.length, Number(args.endLine ?? Math.min(lines.length, start + 399)));
        const slice = lines
          .slice(start - 1, end)
          .map((line, i) => `${start + i}: ${line}`)
          .join('\n');
        return {
          success: true,
          output: `File: ${path.relative(root, filePath)} (lines ${start}-${end} of ${lines.length})\n${slice}`,
        };
      }

      case 'list_directory': {
        const dirPath = resolveSafeWorkspacePath(root, String(args.path ?? '.'));
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
        const lines = entries
          .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
          .slice(0, 150)
          .map((e) => (e.isDirectory() ? `[DIR]  ${e.name}/` : `[FILE] ${e.name}`));
        return {
          success: true,
          output: `Directory: ${path.relative(root, dirPath) || '.'}/\n${lines.join('\n') || '(empty)'}`,
        };
      }

      case 'list_files': {
        const glob = String(args.glob ?? '**/*');
        const maxResults = Math.min(250, Math.max(1, Number(args.maxResults ?? 100)));
        const uris = await vscode.workspace.findFiles(
          glob,
          '{**/node_modules/**,**/.git/**,**/dist/**,**/.next/**}',
          maxResults
        );
        const relPaths = uris.map((u) => path.relative(root, u.fsPath)).sort();
        return {
          success: true,
          output: relPaths.length > 0 ? relPaths.join('\n') : '(no files matched)',
        };
      }

      case 'search_files': {
        const query = String(args.query ?? '').trim();
        if (!query) {
          return { success: false, output: 'query parameter is required.' };
        }
        const searchRoot = args.path ? resolveSafeWorkspacePath(root, String(args.path)) : root;
        const includeGlob = args.includeGlob ? String(args.includeGlob).trim() : '';
        const maxResults = Math.min(120, Math.max(1, Number(args.maxResults ?? 60)));

        const matches = await runFastRecursiveSearch({
          workspaceRoot: root,
          searchRoot,
          query,
          includeGlob,
          maxResults,
        });

        return {
          success: true,
          output: matches.length > 0 ? matches.join('\n') : `No matches found for "${query}".`,
        };
      }

      case 'get_diagnostics': {
        const filterPath = args.path ? resolveSafeWorkspacePath(root, String(args.path)) : null;
        const allDiags = vscode.languages.getDiagnostics();
        const lines: string[] = [];

        for (const [uri, diags] of allDiags) {
          if (filterPath && path.resolve(uri.fsPath) !== filterPath) {
            continue;
          }
          for (const d of diags) {
            const sev =
              d.severity === vscode.DiagnosticSeverity.Error
                ? 'ERROR'
                : d.severity === vscode.DiagnosticSeverity.Warning
                ? 'WARN'
                : 'INFO';
            if (sev === 'INFO') {
              continue;
            }
            const rel = path.relative(root, uri.fsPath);
            lines.push(`${rel}:${d.range.start.line + 1}:${d.range.start.character + 1} [${sev}] ${d.message}`);
          }
        }

        return {
          success: true,
          output: lines.length > 0 ? lines.slice(0, 80).join('\n') : 'No errors or warnings found.',
        };
      }

      case 'write_file': {
        const filePath = resolveSafeWorkspacePath(root, String(args.path ?? ''));
        const content = String(args.content ?? '');
        let before = '';
        let existedBefore = false;
        try {
          before = await fs.readFile(filePath, 'utf8');
          existedBefore = true;
        } catch {
          before = '';
          existedBefore = false;
        }

        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, content, 'utf8');
        return {
          success: true,
          output: `Successfully wrote ${path.relative(root, filePath)} (${content.length} bytes).`,
          diffPreview: {
            filePath: path.relative(root, filePath),
            existedBefore,
            before,
            after: content,
          },
        };
      }

      case 'edit_file': {
        const filePath = resolveSafeWorkspacePath(root, String(args.path ?? ''));
        const target = String(args.target ?? '');
        const replacement = String(args.replacement ?? '');
        const before = await fs.readFile(filePath, 'utf8');

        const firstIdx = before.indexOf(target);
        if (firstIdx === -1) {
          return {
            success: false,
            output: `Target text not found in ${path.relative(root, filePath)}. Read the file first to get exact lines.`,
          };
        }
        const secondIdx = before.indexOf(target, firstIdx + target.length);
        if (secondIdx !== -1) {
          return {
            success: false,
            output: `Target text matched multiple places in ${path.relative(root, filePath)}. Provide more surrounding context.`,
          };
        }

        const after =
          before.slice(0, firstIdx) + replacement + before.slice(firstIdx + target.length);
        await fs.writeFile(filePath, after, 'utf8');
        return {
          success: true,
          output: `Successfully edited ${path.relative(root, filePath)}.`,
          diffPreview: {
            filePath: path.relative(root, filePath),
            existedBefore: true,
            before,
            after,
          },
        };
      }

      case 'run_command': {
        const command = String(args.command ?? '').trim();
        if (!command) {
          return { success: false, output: 'command is required.' };
        }
        return await runStreamingCommand(command, root, options);
      }

      default:
        return { success: false, output: `Unknown tool: ${toolName}` };
    }
  } catch (err) {
    return {
      success: false,
      output: `Tool error (${toolName}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Runs a shell command with live streaming output, timeout, and AbortSignal cancellation.
 */
async function runStreamingCommand(
  command: string,
  cwd: string,
  options?: ToolExecutionOptions
): Promise<ToolExecutionResult> {
  const timeoutMs = options?.timeoutMs ?? 120_000;
  const maxOutputChars = 12_000;

  return await new Promise<ToolExecutionResult>((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
    });

    let output = '';
    let settled = false;
    let cancelled = false;
    let timedOut = false;
    let flushTimer: NodeJS.Timeout | null = null;

    const killChild = (): void => {
      try {
        if (process.platform !== 'win32' && child.pid) {
          process.kill(-child.pid, 'SIGTERM');
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Process already exited
        }
      }
    };

    const emitLive = (): void => {
      flushTimer = null;
      if (options?.onOutput && !settled) {
        options.onOutput(output || '(running...)');
      }
    };

    const appendChunk = (chunk: Buffer | string): void => {
      output += chunk.toString('utf8');
      if (output.length > maxOutputChars) {
        output = '...(truncated earlier output)...\n' + output.slice(-maxOutputChars);
      }
      if (!flushTimer && options?.onOutput) {
        flushTimer = setTimeout(emitLive, 120);
      }
    };

    const onAbort = (): void => {
      cancelled = true;
      killChild();
    };

    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);

    const cleanup = (): void => {
      clearTimeout(timer);
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (options?.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    child.stdout?.on('data', appendChunk);
    child.stderr?.on('data', appendChunk);

    child.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({
        success: false,
        output: `Failed to start command: ${err.message}`,
      });
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();

      const body = output.trim();
      if (cancelled) {
        resolve({
          success: false,
          output: `Command cancelled by user.${body ? `\n\n${body}` : ''}`,
        });
        return;
      }
      if (timedOut) {
        resolve({
          success: false,
          output: `Command timed out after ${Math.round(timeoutMs / 1000)}s.${body ? `\n\n${body}` : ''}`,
        });
        return;
      }
      if (code !== 0) {
        resolve({
          success: false,
          output: `Command exited with code ${code ?? 'unknown'}.${body ? `\n\n${body}` : ''}`,
        });
        return;
      }
      resolve({
        success: true,
        output: body || '(command completed with no output)',
      });
    });
  });
}

/**
 * Locates VS Code / Antigravity's bundled ripgrep (`rg`) binary if available.
 */
function findRipgrepBinary(): string | null {
  const binName = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const appRoot = vscode.env.appRoot || '';
  const candidates = [
    path.join(appRoot, 'node_modules', '@vscode', 'ripgrep', 'bin', binName),
    path.join(appRoot, 'node_modules.asar.unpacked', '@vscode', 'ripgrep', 'bin', binName),
    path.join(appRoot, 'node_modules', 'vscode-ripgrep', 'bin', binName),
    '/usr/share/antigravity/resources/app/node_modules/@vscode/ripgrep/bin/' + binName,
    '/usr/share/code/resources/app/node_modules/@vscode/ripgrep/bin/' + binName,
    '/usr/share/cursor/resources/app/node_modules/@vscode/ripgrep/bin/' + binName,
    '/usr/bin/rg',
    '/usr/local/bin/rg',
  ];
  for (const candidate of candidates) {
    try {
      if (candidate && fsSync.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore permission errors
    }
  }
  return null;
}

const SEARCH_IGNORE_DIRS = [
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  'env',
  '.cache',
  'coverage',
  'filestore',
  'pgdata',
  'postgres_data',
  '.playwright-mcp',
];

async function runFastRecursiveSearch(params: {
  workspaceRoot: string;
  searchRoot: string;
  query: string;
  includeGlob: string;
  maxResults: number;
}): Promise<string[]> {
  const rgBin = findRipgrepBinary();
  if (rgBin) {
    const args = [
      '--no-heading',
      '--line-number',
      '--ignore-case',
      '--max-filesize',
      '512K',
      '--max-count',
      '8',
      '--color',
      'never',
    ];
    for (const dir of SEARCH_IGNORE_DIRS) {
      args.push('--glob', `!**/${dir}/**`);
    }
    args.push('--glob', '!*.min.js', '--glob', '!*.map', '--glob', '!*.po', '--glob', '!*.pot');
    if (params.includeGlob) {
      args.push('--glob', params.includeGlob);
    }
    args.push('--', params.query, params.searchRoot);

    const lines = await new Promise<string[] | null>((resolve) => {
      execFile(
        rgBin,
        args,
        { maxBuffer: 4 * 1024 * 1024, timeout: 15_000 },
        (err, stdout) => {
          if (err && !stdout && (err as NodeJS.ErrnoException).code !== '1' && (err as { code?: number }).code !== 1) {
            resolve(null);
            return;
          }
          const parsed = stdout
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(0, params.maxResults)
            .map((line) =>
              line.startsWith(params.workspaceRoot + path.sep)
                ? line.slice(params.workspaceRoot.length + 1)
                : line
            );
          resolve(parsed);
        }
      );
    });
    if (lines !== null) {
      return lines;
    }
  }

  // Tier 2: GNU grep fallback
  const grepArgs = ['-rnI', '-i', '-m', '8'];
  for (const dir of SEARCH_IGNORE_DIRS) {
    grepArgs.push(`--exclude-dir=${dir}`);
  }
  grepArgs.push('--exclude=*.min.js', '--exclude=*.map', '--exclude=*.po', '--exclude=*.pot');
  if (params.includeGlob) {
    grepArgs.push(`--include=${path.basename(params.includeGlob)}`);
  }
  grepArgs.push('--', params.query, params.searchRoot);

  const grepLines = await new Promise<string[] | null>((resolve) => {
    execFile(
      'grep',
      grepArgs,
      { maxBuffer: 4 * 1024 * 1024, timeout: 15_000 },
      (err, stdout) => {
        if (err && !stdout && (err as { code?: number }).code !== 1) {
          resolve(null);
          return;
        }
        const parsed = stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(0, params.maxResults)
          .map((line) =>
            line.startsWith(params.workspaceRoot + path.sep)
              ? line.slice(params.workspaceRoot.length + 1)
              : line
          );
        resolve(parsed);
      }
    );
  });
  if (grepLines !== null) {
    return grepLines;
  }

  // Tier 3: Node BFS fallback (no 400-file cap)
  let regex: RegExp;
  try {
    regex = new RegExp(params.query, 'i');
  } catch {
    regex = new RegExp(params.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }

  const ignoreSet = new Set(SEARCH_IGNORE_DIRS);
  const queue: string[] = [params.searchRoot];
  const matches: string[] = [];

  while (queue.length > 0 && matches.length < params.maxResults) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (matches.length >= params.maxResults) {
        break;
      }
      if (ignoreSet.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(fullPath);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(fullPath);
          if (stat.size > 512 * 1024) {
            continue;
          }
          const text = await fs.readFile(fullPath, 'utf8');
          const fileLines = text.split(/\r?\n/);
          for (let i = 0; i < fileLines.length; i++) {
            if (regex.test(fileLines[i])) {
              matches.push(`${path.relative(params.workspaceRoot, fullPath)}:${i + 1}: ${fileLines[i].trim()}`);
              if (matches.length >= params.maxResults) {
                break;
              }
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }
  return matches;
}

/**
 * Restores a workspace file to its pre-edit state (or deletes it if newly created).
 */
export async function revertFileSnapshot(snapshot: FileSnapshot): Promise<string> {
  const root = getWorkspaceRoot();
  const fullPath = resolveSafeWorkspacePath(root, snapshot.filePath);

  if (snapshot.existedBefore) {
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, snapshot.before, 'utf8');
    return `Reverted ${snapshot.filePath} to previous contents.`;
  }

  try {
    await fs.unlink(fullPath);
    return `Deleted newly created file ${snapshot.filePath}.`;
  } catch {
    return `File ${snapshot.filePath} was already removed.`;
  }
}

/**
 * Opens a native VS Code side-by-side diff comparing before and after states of a file edit.
 */
export async function openSnapshotDiff(snapshot: FileSnapshot): Promise<void> {
  const root = getWorkspaceRoot();
  const afterUri = vscode.Uri.file(resolveSafeWorkspacePath(root, snapshot.filePath));
  const beforeDoc = await vscode.workspace.openTextDocument({
    content: snapshot.before,
    language: path.extname(snapshot.filePath).replace(/^\./, '') || 'plaintext',
  });
  await vscode.commands.executeCommand(
    'vscode.diff',
    beforeDoc.uri,
    afterUri,
    `9Router Diff: ${snapshot.filePath}`
  );
}
