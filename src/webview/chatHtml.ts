import * as vscode from 'vscode';

export function getChatHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.js'));

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>9Router AI Agent</title>
  <style>
    :root {
      --bg: var(--vscode-sideBar-background);
      --fg: var(--vscode-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-panel-border, rgba(128,128,128,0.18));
      --input-bg: var(--vscode-input-background);
      --input-fg: var(--vscode-input-foreground);
      --input-border: var(--vscode-input-border, rgba(128,128,128,0.24));
      --btn-bg: var(--vscode-button-background);
      --btn-fg: var(--vscode-button-foreground);
      --btn-hover: var(--vscode-button-hoverBackground);
      --sec-bg: var(--vscode-button-secondaryBackground);
      --sec-fg: var(--vscode-button-secondaryForeground);
      --code-bg: var(--vscode-textCodeBlock-background, rgba(0,0,0,0.26));
      --user-bubble: rgba(255, 255, 255, 0.065);
      --user-border: rgba(255, 255, 255, 0.09);
      --inline-code-fg: #e5c07b;
      --ok: #3fb950;
      --warn: #d29922;
      --err: #f85149;
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size, 13px);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Ultra-slim 1-row topbar */
    .topbar {
      padding: 6px 12px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }

    .status-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11.5px;
      color: var(--muted);
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--warn);
      flex-shrink: 0;
    }
    .dot.ok { background: var(--ok); }
    .dot.err { background: var(--err); }

    .top-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .top-icon-btn {
      background: transparent;
      color: var(--muted);
      border: none;
      border-radius: 5px;
      padding: 4px 5px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
    }
    .top-icon-btn:hover {
      color: var(--fg);
      background: rgba(128,128,128,0.16);
    }

    .field-input {
      width: 100%;
      min-width: 0;
      background: var(--input-bg);
      color: var(--input-fg);
      border: 1px solid var(--input-border);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 12px;
      outline: none;
    }

    .icon-btn {
      background: var(--sec-bg);
      color: var(--sec-fg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 8px;
      cursor: pointer;
      font-size: 11px;
      flex-shrink: 0;
    }
    .icon-btn:hover { opacity: 0.9; }

    .key-row {
      display: flex;
      gap: 4px;
      align-items: center;
    }

    .history-drawer {
      display: none;
      flex-direction: column;
      gap: 4px;
      padding: 8px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: rgba(128,128,128,0.08);
      max-height: 220px;
      overflow-y: auto;
    }
    .history-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      padding: 0 2px 4px;
      border-bottom: 1px solid var(--border);
    }
    .history-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      border: 1px solid transparent;
    }
    .history-item:hover { background: rgba(128,128,128,0.14); }
    .history-item.active {
      background: rgba(78, 161, 255, 0.14);
      border-color: rgba(78, 161, 255, 0.35);
    }
    .history-main {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .history-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--fg);
    }
    .history-meta {
      font-size: 10.5px;
      color: var(--muted);
    }
    .history-empty {
      text-align: center;
      font-size: 11.5px;
      color: var(--muted);
      padding: 12px 6px;
    }

    .settings-drawer {
      display: none;
      flex-direction: column;
      gap: 6px;
      padding: 10px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: rgba(128,128,128,0.08);
      font-size: 11.5px;
    }
    .settings-drawer label {
      display: flex;
      flex-direction: column;
      gap: 3px;
      color: var(--muted);
    }
    .settings-drawer label.check {
      flex-direction: row;
      align-items: center;
      gap: 6px;
      color: var(--fg);
      cursor: pointer;
    }
    .settings-actions {
      display: flex;
      gap: 6px;
      margin-top: 2px;
      flex-wrap: wrap;
    }

    /* Breathable, uncluttered chat canvas */
    .messages {
      flex: 1;
      overflow-y: auto;
      padding: 16px 14px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .empty-state {
      margin: auto;
      text-align: center;
      color: var(--muted);
      padding: 24px 16px;
      line-height: 1.6;
      max-width: 280px;
    }
    .empty-state h3 {
      margin: 0 0 6px;
      color: var(--fg);
      font-size: 15px;
      font-weight: 600;
    }
    .empty-state code {
      background: var(--code-bg);
      color: var(--inline-code-fg);
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 12px;
    }

    /* User bubble: clean right-aligned pill, hover-only actions */
    .user-turn {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 2px;
      width: 100%;
      margin-top: 4px;
    }

    .user-bubble {
      max-width: 88%;
      background: var(--user-bubble);
      border: 1px solid var(--user-border);
      border-radius: 14px 14px 4px 14px;
      padding: 8px 12px;
      line-height: 1.5;
      font-size: 13px;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }

    .user-images {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 6px;
    }
    .user-images img {
      max-width: 110px;
      max-height: 80px;
      border-radius: 6px;
      border: 1px solid var(--border);
      object-fit: cover;
    }
    .inline-mention {
      display: inline-block;
      padding: 0 5px;
      margin: 0 1px;
      border-radius: 4px;
      background: rgba(78, 161, 255, 0.16);
      color: #8cc4ff;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11.8px;
    }

    /* Borderless assistant reply */
    .assistant-turn {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
    }

    .assistant-body {
      line-height: 1.62;
      font-size: 13px;
      color: var(--fg);
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }
    .assistant-body p { margin: 0 0 8px; }
    .assistant-body p:last-child { margin-bottom: 0; }
    .assistant-body h1, .assistant-body h2, .assistant-body h3 {
      margin: 12px 0 6px;
      font-weight: 600;
      line-height: 1.35;
    }
    .assistant-body h1 { font-size: 15px; }
    .assistant-body h2 { font-size: 14px; }
    .assistant-body h3 { font-size: 13.5px; }
    .assistant-body ul, .assistant-body ol {
      margin: 4px 0 10px 18px;
      padding: 0;
    }
    .assistant-body li { margin: 3px 0; }
    .assistant-body blockquote {
      margin: 8px 0;
      padding: 4px 0 4px 12px;
      border-left: 2.5px solid rgba(160, 160, 170, 0.4);
      color: var(--muted);
    }
    .assistant-body hr {
      border: none;
      border-top: 1px solid var(--border);
      margin: 10px 0;
    }
    .assistant-body code {
      background: var(--code-bg);
      color: var(--inline-code-fg);
      padding: 1px 5px;
      border-radius: 4px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11.8px;
    }
    .assistant-body a.file-link {
      color: var(--vscode-textLink-foreground, #6cb6ff);
      text-decoration: none;
      cursor: pointer;
    }
    .assistant-body a.file-link:hover {
      text-decoration: underline;
    }
    .assistant-body a.code-file-link {
      background: var(--code-bg);
      padding: 1px 5px;
      border-radius: 4px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11.8px;
    }
    .stop-cmd-btn {
      background: rgba(248, 81, 73, 0.16);
      color: var(--err);
      border: 1px solid rgba(248, 81, 73, 0.45);
      border-radius: 4px;
      padding: 1px 6px;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
    }
    .stop-cmd-btn:hover {
      background: rgba(248, 81, 73, 0.28);
    }

    /* Subtle hover-friendly footers */
    .turn-footer {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      color: var(--muted);
      margin-top: 2px;
    }
    .user-turn .turn-footer {
      justify-content: flex-end;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
    .user-turn:hover .turn-footer {
      opacity: 0.9;
    }
    .assistant-turn .turn-footer {
      opacity: 0.55;
      transition: opacity 0.15s ease;
    }
    .assistant-turn:hover .turn-footer {
      opacity: 1;
    }

    .ghost-btn {
      background: transparent;
      color: var(--muted);
      border: none;
      border-radius: 4px;
      padding: 2px 5px;
      font-size: 11px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
    .ghost-btn:hover {
      color: var(--fg);
      background: rgba(128, 128, 128, 0.16);
    }

    .mini-btn {
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .mini-btn:hover {
      color: var(--fg);
      background: rgba(128, 128, 128, 0.16);
    }

    /* Collapsible "Worked for Xs ›" group (holds thoughts + tool calls) */
    .activity-group {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .activity-toggle {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: transparent;
      border: none;
      padding: 2px 0;
      color: var(--muted);
      font-size: 12px;
      cursor: pointer;
      align-self: flex-start;
    }
    .activity-toggle:hover { color: var(--fg); }
    .activity-chevron {
      display: inline-block;
      transition: transform 0.15s ease;
      font-size: 11px;
    }
    .activity-group.open .activity-chevron { transform: rotate(90deg); }
    .activity-list {
      display: none;
      flex-direction: column;
      gap: 5px;
      padding-left: 10px;
      border-left: 1.5px solid var(--border);
    }
    .activity-group.open .activity-list { display: flex; }

    .activity-note {
      font-size: 11.5px;
      line-height: 1.45;
      color: var(--muted);
      padding: 2px 0;
    }

    .shimmer-text {
      display: inline-block;
      font-size: 12.5px;
      font-weight: 500;
      background: linear-gradient(
        110deg,
        rgba(155, 165, 180, 0.42) 20%,
        rgba(255, 255, 255, 0.98) 48%,
        rgba(125, 211, 252, 0.92) 54%,
        rgba(155, 165, 180, 0.42) 80%
      );
      background-size: 240% 100%;
      background-position: 120% 0;
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      -webkit-text-fill-color: transparent;
      animation: shimmerSweep 1.6s linear infinite;
    }
    @keyframes shimmerSweep {
      0% { background-position: 120% 0; }
      100% { background-position: -120% 0; }
    }

    .code-wrap {
      position: relative;
      margin: 8px 0;
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
    }
    .code-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 4px 10px;
      font-size: 10.5px;
      color: var(--muted);
      border-bottom: 1px solid var(--border);
      background: rgba(0,0,0,0.16);
    }
    .code-actions { display: flex; gap: 4px; }
    .code-btn {
      background: transparent;
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 1px 7px;
      font-size: 10px;
      cursor: pointer;
    }
    .code-wrap pre {
      margin: 0;
      padding: 9px 10px;
      overflow-x: auto;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11.5px;
      line-height: 1.45;
    }
    .code-wrap pre code { background: none; color: inherit; padding: 0; }

    .tool-card {
      border: 1px solid var(--border);
      border-radius: 6px;
      background: rgba(128,128,128,0.04);
      font-size: 11.5px;
      overflow: hidden;
    }
    .tool-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 4px 8px;
      cursor: pointer;
      gap: 6px;
    }
    .tool-status {
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 10px;
      font-weight: 600;
      flex-shrink: 0;
    }
    .tool-status.running { background: rgba(210,153,34,0.2); color: var(--warn); }
    .tool-status.done { background: rgba(63,185,80,0.2); color: var(--ok); }
    .tool-status.error, .tool-status.rejected { background: rgba(248,81,73,0.2); color: var(--err); }
    .tool-status.reverted { background: rgba(128,128,128,0.25); color: var(--muted); }
    .tool-out {
      display: none;
      padding: 6px 8px;
      border-top: 1px solid var(--border);
      background: var(--code-bg);
      white-space: pre-wrap;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      max-height: 160px;
      overflow-y: auto;
    }
    .tool-card.open .tool-out { display: block; }
    .tool-actions {
      display: flex;
      gap: 5px;
      align-items: center;
      padding: 4px 8px;
      border-top: 1px solid var(--border);
      background: rgba(128,128,128,0.06);
    }

    .approval-card {
      border: 1px solid var(--warn);
      border-radius: 8px;
      padding: 9px 11px;
      background: rgba(210,153,34,0.08);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .approval-details {
      background: var(--code-bg);
      padding: 6px 8px;
      border-radius: 5px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      white-space: pre-wrap;
      max-height: 150px;
      overflow-y: auto;
    }
    .approval-actions { display: flex; gap: 6px; }
    .btn-primary {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border: none;
      border-radius: 6px;
      padding: 5px 11px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .btn-primary:hover { background: var(--btn-hover); }
    .btn-secondary {
      background: var(--sec-bg);
      color: var(--sec-fg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 5px 11px;
      cursor: pointer;
      font-size: 12px;
    }

    .plan-exec-bar {
      margin-top: 8px;
      display: flex;
      justify-content: flex-start;
    }

    /* Unified Antigravity-style bottom composer */
    .composer {
      position: relative;
      padding: 6px 10px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }

    .mention-popup {
      display: none;
      position: absolute;
      left: 10px;
      right: 10px;
      bottom: calc(100% + 2px);
      max-height: 220px;
      overflow-y: auto;
      background: var(--vscode-editorSuggestWidget-background, var(--bg));
      border: 1px solid var(--vscode-editorSuggestWidget-border, var(--border));
      border-radius: 8px;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
      z-index: 50;
      padding: 4px;
    }
    .mention-popup.open { display: block; }
    .mention-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 8px;
      border-radius: 5px;
      cursor: pointer;
      font-size: 12px;
    }
    .mention-item:hover,
    .mention-item.active {
      background: var(--vscode-list-activeSelectionBackground, rgba(78, 161, 255, 0.25));
      color: var(--vscode-list-activeSelectionForeground, var(--fg));
    }
    .mention-main {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      overflow: hidden;
    }
    .mention-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .mention-detail {
      font-size: 10.5px;
      color: var(--muted);
      flex-shrink: 0;
    }

    .image-strip {
      display: none;
      flex-wrap: wrap;
      gap: 6px;
    }
    .img-thumb {
      position: relative;
      width: 48px;
      height: 48px;
      border-radius: 7px;
      overflow: hidden;
      border: 1px solid var(--border);
      background: var(--code-bg);
    }
    .img-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .img-thumb button {
      position: absolute;
      top: 2px;
      right: 2px;
      width: 15px;
      height: 15px;
      border-radius: 50%;
      border: none;
      background: rgba(0, 0, 0, 0.72);
      color: #fff;
      font-size: 10px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
    }

    .composer-card {
      display: flex;
      flex-direction: column;
      gap: 6px;
      background: var(--input-bg);
      border: 1px solid var(--input-border);
      border-radius: 11px;
      padding: 8px 10px 6px;
    }
    .composer-card:focus-within {
      border-color: var(--vscode-focusBorder, #4ea1ff);
    }

    textarea {
      width: 100%;
      resize: none;
      min-height: 22px;
      max-height: 220px;
      overflow-y: hidden;
      scrollbar-width: none;
      -ms-overflow-style: none;
      background: transparent;
      color: var(--input-fg);
      border: none;
      padding: 0;
      font-family: inherit;
      font-size: 12.5px;
      line-height: 1.45;
      outline: none;
    }
    textarea::-webkit-scrollbar { display: none; }

    .composer-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding-top: 2px;
    }

    .composer-left {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      flex: 1;
    }

    .pill-icon-btn {
      background: transparent;
      color: var(--muted);
      border: none;
      border-radius: 5px;
      padding: 3px 5px;
      cursor: pointer;
      font-size: 12px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .pill-icon-btn:hover {
      color: var(--fg);
      background: rgba(128,128,128,0.16);
    }

    .compact-select {
      background: transparent;
      color: var(--muted);
      border: none;
      border-radius: 5px;
      padding: 2px 4px;
      font-size: 11.5px;
      outline: none;
      cursor: pointer;
      min-width: 0;
    }
    .compact-select:hover {
      color: var(--fg);
      background: rgba(128,128,128,0.14);
    }
    .compact-select option {
      background: var(--bg);
      color: var(--fg);
    }
    #modelSelect {
      flex: 1;
      max-width: 170px;
      text-overflow: ellipsis;
    }

    .send-circle {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border: none;
      border-radius: 7px;
      width: 26px;
      height: 26px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 13px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .send-circle:hover { background: var(--btn-hover); }
    .send-circle.stopping {
      background: rgba(248, 81, 73, 0.85);
      color: #fff;
    }

    .error-banner {
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(248,81,73,0.12);
      border: 1px solid rgba(248,81,73,0.4);
      color: var(--fg);
      font-size: 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .error-actions {
      display: flex;
      gap: 6px;
      justify-content: flex-end;
    }
  </style>
</head>
<body>
  <div class="topbar">
    <div class="status-row">
      <div class="status-pill">
        <span id="statusDot" class="dot"></span>
        <span id="statusText">Checking 9Router...</span>
      </div>
      <div class="top-actions">
        <button class="top-icon-btn" id="historyBtn" title="Riwayat Chat">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>
        </button>
        <button class="top-icon-btn" id="newChatBtn" title="Chat Baru">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <button class="top-icon-btn" id="settingsBtn" title="Settings">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        </button>
      </div>
    </div>

    <div id="historyDrawer" class="history-drawer">
      <div class="history-head">
        <span>Riwayat Percakapan</span>
        <button id="closeHistoryBtn" class="ghost-btn" type="button">×</button>
      </div>
      <div id="historyList"></div>
    </div>

    <div id="settingsDrawer" class="settings-drawer">
      <label>
        9Router Base URL
        <input id="cfgBaseUrl" class="field-input" type="text" placeholder="http://localhost:20128/v1" />
      </label>
      <label>
        API Key
        <div class="key-row">
          <input id="cfgApiKey" class="field-input" type="password" placeholder="sk-... atau 9router" />
          <button id="toggleKeyBtn" type="button" class="icon-btn" title="Show/Hide API Key">👁</button>
        </div>
      </label>
      <label class="check"><input id="cfgAutoRead" type="checkbox" /> Auto-approve Read-Only tools</label>
      <label class="check"><input id="cfgAutoEdits" type="checkbox" /> Auto-approve File Edits</label>
      <label class="check"><input id="cfgAutoCmd" type="checkbox" /> Auto-approve Terminal Commands</label>
      <div class="settings-actions">
        <button id="saveSettingsBtn" class="btn-primary">Save &amp; Connect</button>
        <button id="closeSettingsBtn" class="btn-secondary">Cancel</button>
        <button id="openVsCodeSettingsBtn" class="icon-btn">All Settings</button>
      </div>
    </div>
  </div>

  <div id="messages" class="messages">
    <div class="empty-state">
      <h3>9Router AI Agent</h3>
      <div>Ketik pesan atau <code>@</code> untuk menyebut file &amp; folder, atau paste gambar langsung di bawah.</div>
    </div>
  </div>

  <div class="composer">
    <div id="mentionPopup" class="mention-popup"></div>
    <div id="imagePreviews" class="image-strip"></div>
    <div class="composer-card">
      <textarea id="promptInput" rows="1" placeholder="Ask anything, @ to mention..."></textarea>
      <div class="composer-bar">
        <div class="composer-left">
          <button class="pill-icon-btn" id="browseMentionBtn" title="Tag @File / @Folder / @Problems">@</button>
          <button class="pill-icon-btn" id="pickImageBtn" title="Lampirkan gambar (atau Ctrl+V)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
          </button>
          <select id="modeSelect" class="compact-select" title="Mode Kerja">
            <option value="plan">Plan</option>
            <option value="agent" selected>Agent</option>
            <option value="ask">Ask</option>
          </select>
          <select id="modelSelect" class="compact-select" title="Model 9Router">
            <option value="">Loading...</option>
          </select>
          <button class="pill-icon-btn" id="refreshBtn" title="Refresh Models">↻</button>
        </div>
        <button id="sendBtn" class="send-circle" title="Send (Enter)">↑</button>
      </div>
    </div>
  </div>

  <script src="${scriptUri}"></script>
</body>
</html>`;
}
