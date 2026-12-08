(function () {
  const vscode = acquireVsCodeApi();

  let currentMode = 'agent';
  let isRunning = false;
  const attachedContexts = new Map();
  let attachedImages = [];
  const messageElements = new Map();
  const messageRawText = new Map();
  const toolElements = new Map();
  const turnActivityGroups = new Map();
  const turnStartTimes = new Map();
  const snapshotToolCard = new Map();
  const turnPayloads = new Map();

  const messagesEl = document.getElementById('messages');
  const modelSelect = document.getElementById('modelSelect');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const promptInput = document.getElementById('promptInput');
  const sendBtn = document.getElementById('sendBtn');
  const imagePreviewsEl = document.getElementById('imagePreviews');
  const pickImageBtn = document.getElementById('pickImageBtn');
  const mentionPopup = document.getElementById('mentionPopup');
  const browseMentionBtn = document.getElementById('browseMentionBtn');
  const historyBtn = document.getElementById('historyBtn');
  const historyDrawer = document.getElementById('historyDrawer');
  const historyListEl = document.getElementById('historyList');
  const closeHistoryBtn = document.getElementById('closeHistoryBtn');
  const settingsDrawer = document.getElementById('settingsDrawer');
  const cfgBaseUrl = document.getElementById('cfgBaseUrl');
  const cfgApiKey = document.getElementById('cfgApiKey');
  const cfgAutoRead = document.getElementById('cfgAutoRead');
  const cfgAutoEdits = document.getElementById('cfgAutoEdits');
  const cfgAutoCmd = document.getElementById('cfgAutoCmd');
  const toggleKeyBtn = document.getElementById('toggleKeyBtn');

  let mentionItems = [];
  let mentionActiveIdx = 0;
  let mentionTriggerRange = null;
  let mentionDebounce = null;
  let pendingRetryPayload = null;
  let activeTurnId = null;

  function showEmptyIfNeeded() {
    if (messagesEl.children.length === 0) {
      messagesEl.innerHTML =
        '<div class="empty-state"><h3>9Router AI Agent</h3><div>Pilih mode <b>Plan</b>, <b>Agent</b>, atau <b>Ask</b>, ketik <code>@</code> untuk lampirkan file/folder, lalu mulai chat.</div></div>';
    }
  }

  function clearEmpty() {
    const empty = messagesEl.querySelector('.empty-state');
    if (empty) {
      empty.remove();
    }
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInline(text) {
    return escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function renderMarkdown(text) {
    const codeBlocks = [];
    const stripped = String(text).replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_, lang, code) {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || 'text', code: code });
      return '\n%%CODEBLOCK_' + idx + '%%\n';
    });

    const lines = stripped.split(/\r?\n/);
    const out = [];
    let listType = null; // 'ul' | 'ol'
    let quoteLines = [];

    function closeList() {
      if (listType) {
        out.push('</' + listType + '>');
        listType = null;
      }
    }

    function flushQuote() {
      if (quoteLines.length > 0) {
        out.push('<blockquote>' + quoteLines.map(formatInline).join('<br/>') + '</blockquote>');
        quoteLines = [];
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      const cbMatch = trimmed.match(/^%%CODEBLOCK_(\d+)%%$/);
      if (cbMatch) {
        closeList();
        flushQuote();
        const idxStr = cbMatch[1];
        const block = codeBlocks[Number(idxStr)];
        out.push(
          '<div class="code-wrap">' +
            '<div class="code-head"><span>' + escapeHtml(block.lang) + '</span>' +
            '<div class="code-actions">' +
              '<button class="code-btn" data-copy="' + idxStr + '">Copy</button>' +
              '<button class="code-btn" data-insert="' + idxStr + '">Insert</button>' +
            '</div></div>' +
            '<pre><code>' + escapeHtml(block.code) + '</code></pre>' +
          '</div>'
        );
        continue;
      }

      if (trimmed.startsWith('> ')) {
        closeList();
        quoteLines.push(trimmed.slice(2));
        continue;
      } else {
        flushQuote();
      }

      if (!trimmed) {
        closeList();
        continue;
      }

      const h3 = trimmed.match(/^###\s+(.*)$/);
      if (h3) {
        closeList();
        out.push('<h3>' + formatInline(h3[1]) + '</h3>');
        continue;
      }
      const h2 = trimmed.match(/^##\s+(.*)$/);
      if (h2) {
        closeList();
        out.push('<h2>' + formatInline(h2[1]) + '</h2>');
        continue;
      }
      const h1 = trimmed.match(/^#\s+(.*)$/);
      if (h1) {
        closeList();
        out.push('<h1>' + formatInline(h1[1]) + '</h1>');
        continue;
      }

      const ul = trimmed.match(/^[-*]\s+(.*)$/);
      if (ul) {
        if (listType !== 'ul') {
          closeList();
          out.push('<ul>');
          listType = 'ul';
        }
        out.push('<li>' + formatInline(ul[1]) + '</li>');
        continue;
      }

      const ol = trimmed.match(/^\d+\.\s+(.*)$/);
      if (ol) {
        if (listType !== 'ol') {
          closeList();
          out.push('<ol>');
          listType = 'ol';
        }
        out.push('<li>' + formatInline(ol[1]) + '</li>');
        continue;
      }

      closeList();
      out.push('<p>' + formatInline(line) + '</p>');
    }

    closeList();
    flushQuote();

    return { html: out.join(''), codeBlocks: codeBlocks };
  }

  function bindCodeButtons(container, codeBlocks) {
    container.querySelectorAll('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const block = codeBlocks[Number(btn.dataset.copy)];
        vscode.postMessage({ type: 'copyCode', code: block ? block.code : '' });
      });
    });
    container.querySelectorAll('[data-insert]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const block = codeBlocks[Number(btn.dataset.insert)];
        vscode.postMessage({ type: 'insertCode', code: block ? block.code : '' });
      });
    });
  }

  function formatDuration(ms) {
    const secs = Math.max(1, Math.round(ms / 1000));
    if (secs < 60) {
      return secs + 's';
    }
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return rem ? mins + 'm ' + rem + 's' : mins + 'm';
  }

  function formatTimeLabel(date) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function ensureActivityGroup(turnId) {
    if (!turnId) {
      return null;
    }
    let group = turnActivityGroups.get(turnId);
    if (group) {
      return group;
    }
    clearEmpty();
    const wrap = document.createElement('div');
    wrap.className = 'activity-group';
    wrap.dataset.turnId = turnId;
    wrap.innerHTML =
      '<button class="activity-toggle" type="button">' +
        '<span class="activity-label">Working...</span>' +
        '<span class="activity-chevron">›</span>' +
      '</button>' +
      '<div class="activity-list"></div>';
    wrap.querySelector('.activity-toggle').addEventListener('click', function () {
      wrap.classList.toggle('open');
    });
    messagesEl.appendChild(wrap);
    group = {
      el: wrap,
      listEl: wrap.querySelector('.activity-list'),
      labelEl: wrap.querySelector('.activity-label'),
      stepCount: 0,
    };
    turnActivityGroups.set(turnId, group);
    return group;
  }

  function finalizeActivityGroup(turnId) {
    if (!turnId) {
      return;
    }
    const group = turnActivityGroups.get(turnId);
    if (!group) {
      return;
    }
    const startedAt = turnStartTimes.get(turnId) || Date.now();
    const dur = formatDuration(Date.now() - startedAt);
    const suffix = group.stepCount > 0 ? ' (' + group.stepCount + ' steps)' : '';
    group.labelEl.textContent = 'Worked for ' + dur + suffix;
  }

  function setRunning(running) {
    isRunning = running;
    sendBtn.textContent = running ? 'Stop' : 'Send';
  }

  function setMode(mode) {
    currentMode = mode;
    document.querySelectorAll('.mode-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    vscode.postMessage({ type: 'setMode', mode: mode });
  }

  function renderImagePreviews() {
    if (attachedImages.length === 0) {
      imagePreviewsEl.style.display = 'none';
      imagePreviewsEl.innerHTML = '';
      return;
    }
    imagePreviewsEl.style.display = 'flex';
    imagePreviewsEl.innerHTML = '';
    attachedImages.forEach(function (img, idx) {
      const thumb = document.createElement('div');
      thumb.className = 'img-thumb';
      thumb.title = img.name || 'Image';
      thumb.innerHTML =
        '<img src="' + escapeHtml(img.dataUrl) + '" alt="' + escapeHtml(img.name || 'image') + '" />' +
        '<button type="button" title="Remove image">×</button>';
      thumb.querySelector('button').addEventListener('click', function () {
        attachedImages.splice(idx, 1);
        renderImagePreviews();
      });
      imagePreviewsEl.appendChild(thumb);
    });
  }

  function autoResizeInput() {
    promptInput.style.height = 'auto';
    const nextHeight = Math.min(promptInput.scrollHeight, 220);
    promptInput.style.height = Math.max(24, nextHeight) + 'px';
    promptInput.style.overflowY = promptInput.scrollHeight > 220 ? 'auto' : 'hidden';
  }

  function formatRelativeTime(ts) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) {
      return 'baru saja';
    }
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) {
      return mins + 'm lalu';
    }
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) {
      return hrs + 'j lalu';
    }
    const days = Math.floor(hrs / 24);
    return days + 'h lalu';
  }

  function renderHistoryList(sessions, activeId) {
    historyListEl.innerHTML = '';
    if (!sessions || sessions.length === 0) {
      historyListEl.innerHTML = '<div class="history-empty">Belum ada riwayat chat tersimpan.</div>';
      return;
    }
    sessions.forEach(function (sess) {
      const row = document.createElement('div');
      row.className = 'history-item' + (sess.id === activeId ? ' active' : '');
      row.innerHTML =
        '<div class="history-main">' +
          '<div class="history-title">' + escapeHtml(sess.title) + '</div>' +
          '<div class="history-meta">' +
            escapeHtml((sess.mode || 'agent').toUpperCase()) +
            ' · ' + sess.turnCount + ' pesan · ' + formatRelativeTime(sess.updatedAt) +
          '</div>' +
        '</div>' +
        '<button class="ghost-btn" data-del="1" title="Hapus chat">🗑</button>';

      row.addEventListener('click', function (e) {
        if (e.target && e.target.dataset && e.target.dataset.del) {
          return;
        }
        historyDrawer.style.display = 'none';
        vscode.postMessage({ type: 'loadSession', sessionId: sess.id });
      });

      row.querySelector('[data-del]').addEventListener('click', function (e) {
        e.stopPropagation();
        vscode.postMessage({ type: 'deleteSession', sessionId: sess.id });
      });

      historyListEl.appendChild(row);
    });
  }

  function insertTextAtCursor(snippet, replaceRange) {
    const val = promptInput.value;
    const start = replaceRange ? replaceRange.start : (promptInput.selectionStart || val.length);
    const end = replaceRange ? replaceRange.end : (promptInput.selectionEnd || start);
    const before = val.slice(0, start);
    const after = val.slice(end);
    const needLeadSpace = !replaceRange && before.length > 0 && !/\s$/.test(before);
    const needTrailSpace = after.length === 0 || !/^\s/.test(after);
    const inserted = (needLeadSpace ? ' ' : '') + snippet + (needTrailSpace ? ' ' : '');
    promptInput.value = before + inserted + after;
    const nextPos = before.length + inserted.length;
    promptInput.focus();
    promptInput.setSelectionRange(nextPos, nextPos);
    autoResizeInput();
  }

  function formatUserTextWithMentions(text) {
    return escapeHtml(text)
      .replace(/(^|\s)(@[a-zA-Z0-9_./:-]+)/g, '$1<span class="inline-mention">$2</span>')
      .replace(/\n/g, '<br/>');
  }

  function removeTurnAndFollowing(turnId) {
    const children = Array.from(messagesEl.children);
    let removing = false;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (!removing && el.dataset && el.dataset.turnId === turnId) {
        removing = true;
      }
      if (removing) {
        if (el.dataset && el.dataset.turnId) {
          turnActivityGroups.delete(el.dataset.turnId);
        }
        el.remove();
      }
    }
    showEmptyIfNeeded();
  }

  function dispatchTurn(text, mode, atts, imgs) {
    const imagesToSend = Array.isArray(imgs) ? imgs.slice() : [];
    const turnId = 'turn_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    activeTurnId = turnId;
    turnStartTimes.set(turnId, Date.now());
    turnPayloads.set(turnId, {
      text: text,
      mode: mode,
      attachments: atts.slice(),
      images: imagesToSend,
    });
    appendUserMessage(turnId, text, mode, imagesToSend);
    setRunning(true);
    vscode.postMessage({
      type: 'sendPrompt',
      turnId: turnId,
      text: text,
      mode: mode,
      model: modelSelect.value,
      attachments: atts,
      images: imagesToSend,
    });
  }

  function retryTurn(turnId) {
    if (isRunning) {
      return;
    }
    const payload = turnPayloads.get(turnId);
    if (!payload) {
      return;
    }
    pendingRetryPayload = payload;
    vscode.postMessage({ type: 'revertTurn', turnId: turnId, restorePrompt: false });
  }

  function appendUserMessage(turnId, text, mode, imgs) {
    clearEmpty();
    const wrap = document.createElement('div');
    wrap.className = 'user-turn';
    wrap.dataset.turnId = turnId;

    const imagesHtml = imgs && imgs.length
      ? '<div class="user-images">' +
        imgs.map(function (img) {
          return '<img src="' + escapeHtml(img.dataUrl) + '" alt="' + escapeHtml(img.name || 'image') + '" />';
        }).join('') +
        '</div>'
      : '';

    wrap.innerHTML =
      '<div class="user-bubble">' +
        imagesHtml +
        '<div>' + formatUserTextWithMentions(text) + '</div>' +
      '</div>' +
      '<div class="turn-footer">' +
        '<span>' + escapeHtml(mode.toUpperCase()) + '</span>' +
        '<button class="ghost-btn" data-act="copy" title="Salin prompt">📋 Copy</button>' +
        '<button class="ghost-btn" data-act="retry" title="Kirim ulang">↻ Retry</button>' +
        '<button class="ghost-btn" data-act="revert" title="Revert chat &amp; perubahan file">↩ Revert</button>' +
      '</div>';

    wrap.querySelector('[data-act="copy"]').addEventListener('click', function () {
      vscode.postMessage({ type: 'copyText', text: text });
    });
    wrap.querySelector('[data-act="retry"]').addEventListener('click', function () {
      retryTurn(turnId);
    });
    wrap.querySelector('[data-act="revert"]').addEventListener('click', function () {
      vscode.postMessage({ type: 'revertTurn', turnId: turnId, restorePrompt: true });
    });

    messagesEl.appendChild(wrap);
    scrollToBottom();
  }

  function sendPrompt() {
    if (isRunning) {
      vscode.postMessage({ type: 'stop' });
      return;
    }
    const text = promptInput.value.trim();
    if (!text && attachedImages.length === 0) {
      return;
    }

    // Only include @contexts whose inline tag is still present in the user's message
    const activeAtts = [];
    attachedContexts.forEach(function (att, label) {
      if (text.includes(label)) {
        activeAtts.push(att);
      }
    });

    const imgs = attachedImages.slice();
    promptInput.value = '';
    autoResizeInput();
    attachedContexts.clear();
    attachedImages = [];
    renderImagePreviews();
    dispatchTurn(text || '(attached image)', currentMode, activeAtts, imgs);
  }

  function closeMentionPopup() {
    mentionPopup.classList.remove('open');
    mentionPopup.innerHTML = '';
    mentionItems = [];
    mentionActiveIdx = 0;
    mentionTriggerRange = null;
  }

  function iconForMention(item) {
    if (item.kind === 'folder') {
      return '📁';
    }
    if (item.kind === 'file') {
      return '📄';
    }
    return '⚡';
  }

  function selectMentionItem(item) {
    if (!item) {
      return;
    }
    const range = mentionTriggerRange ? { start: mentionTriggerRange.start, end: mentionTriggerRange.end } : null;
    closeMentionPopup();
    vscode.postMessage({
      type: 'selectMention',
      item: item,
      insertInline: true,
      replaceRange: range,
    });
    promptInput.focus();
  }

  function renderMentionPopup() {
    if (!mentionItems.length) {
      closeMentionPopup();
      return;
    }
    mentionPopup.innerHTML = '';
    mentionItems.forEach(function (item, idx) {
      const row = document.createElement('div');
      row.className = 'mention-item' + (idx === mentionActiveIdx ? ' active' : '');
      row.innerHTML =
        '<div class="mention-main"><span>' + iconForMention(item) + '</span>' +
        '<span class="mention-label">' + escapeHtml(item.label) + '</span></div>' +
        '<span class="mention-detail">' + escapeHtml(item.detail) + '</span>';
      row.addEventListener('mousedown', function (e) {
        e.preventDefault();
        selectMentionItem(item);
      });
      mentionPopup.appendChild(row);
    });
    mentionPopup.classList.add('open');
    const activeEl = mentionPopup.querySelector('.mention-item.active');
    if (activeEl && activeEl.scrollIntoView) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function checkMentionTrigger() {
    const pos = promptInput.selectionStart || 0;
    const beforeCaret = promptInput.value.slice(0, pos);
    const match = beforeCaret.match(/(^|\s)@([^\s]*)$/);
    if (!match) {
      closeMentionPopup();
      return;
    }
    const query = match[2] || '';
    const atStart = pos - query.length - 1;
    mentionTriggerRange = { start: atStart, end: pos };

    if (mentionDebounce) {
      clearTimeout(mentionDebounce);
    }
    mentionDebounce = setTimeout(function () {
      vscode.postMessage({ type: 'searchMentions', query: query });
    }, 60);
  }

  document.querySelectorAll('.mode-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setMode(btn.dataset.mode);
    });
  });

  document.querySelectorAll('[data-ctx]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      vscode.postMessage({ type: 'collectContext', kind: btn.dataset.ctx });
    });
  });

  document.getElementById('refreshBtn').addEventListener('click', function () {
    statusDot.className = 'dot';
    statusText.textContent = 'Checking 9Router...';
    vscode.postMessage({ type: 'refreshModels' });
  });

  historyBtn.addEventListener('click', function () {
    const isHidden = historyDrawer.style.display === 'none' || !historyDrawer.style.display;
    settingsDrawer.style.display = 'none';
    historyDrawer.style.display = isHidden ? 'flex' : 'none';
    if (isHidden) {
      vscode.postMessage({ type: 'listSessions' });
    }
  });

  closeHistoryBtn.addEventListener('click', function () {
    historyDrawer.style.display = 'none';
  });

  document.getElementById('newChatBtn').addEventListener('click', function () {
    historyDrawer.style.display = 'none';
    vscode.postMessage({ type: 'newChat' });
  });

  document.getElementById('settingsBtn').addEventListener('click', function () {
    const isHidden = settingsDrawer.style.display === 'none' || !settingsDrawer.style.display;
    historyDrawer.style.display = 'none';
    settingsDrawer.style.display = isHidden ? 'flex' : 'none';
    if (isHidden) {
      vscode.postMessage({ type: 'getSettings' });
    }
  });

  toggleKeyBtn.addEventListener('click', function () {
    cfgApiKey.type = cfgApiKey.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('saveSettingsBtn').addEventListener('click', function () {
    vscode.postMessage({
      type: 'saveSettings',
      settings: {
        baseUrl: cfgBaseUrl.value.trim(),
        apiKey: cfgApiKey.value.trim(),
        autoApproveReadOnly: cfgAutoRead.checked,
        autoApproveEdits: cfgAutoEdits.checked,
        autoApproveCommands: cfgAutoCmd.checked,
      },
    });
    settingsDrawer.style.display = 'none';
    statusDot.className = 'dot';
    statusText.textContent = 'Reconnecting...';
  });

  document.getElementById('closeSettingsBtn').addEventListener('click', function () {
    settingsDrawer.style.display = 'none';
  });

  document.getElementById('openVsCodeSettingsBtn').addEventListener('click', function () {
    vscode.postMessage({ type: 'openSettings' });
  });

  modelSelect.addEventListener('change', function () {
    vscode.postMessage({ type: 'selectModel', model: modelSelect.value });
  });

  browseMentionBtn.addEventListener('click', function () {
    const pos = promptInput.selectionStart || promptInput.value.length;
    const before = promptInput.value.slice(0, pos);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const insert = (needsSpace ? ' ' : '') + '@';
    promptInput.value = before + insert + promptInput.value.slice(pos);
    const nextPos = before.length + insert.length;
    promptInput.focus();
    promptInput.setSelectionRange(nextPos, nextPos);
    checkMentionTrigger();
  });

  pickImageBtn.addEventListener('click', function () {
    vscode.postMessage({ type: 'pickImage' });
  });

  promptInput.addEventListener('paste', function (e) {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) {
      return;
    }
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type && item.type.indexOf('image/') === 0) {
        const file = item.getAsFile();
        if (!file) {
          continue;
        }
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = function () {
          attachedImages.push({
            id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name: file.name || 'pasted-image.png',
            dataUrl: String(reader.result || ''),
          });
          renderImagePreviews();
        };
        reader.readAsDataURL(file);
      }
    }
  });

  sendBtn.addEventListener('click', sendPrompt);
  promptInput.addEventListener('input', function () {
    autoResizeInput();
    checkMentionTrigger();
  });
  promptInput.addEventListener('keydown', function (e) {
    if (mentionPopup.classList.contains('open') && mentionItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mentionActiveIdx = (mentionActiveIdx + 1) % mentionItems.length;
        renderMentionPopup();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mentionActiveIdx = (mentionActiveIdx - 1 + mentionItems.length) % mentionItems.length;
        renderMentionPopup();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        selectMentionItem(mentionItems[mentionActiveIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMentionPopup();
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendPrompt();
    }
  });

  window.addEventListener('message', function (event) {
    const msg = event.data;

    if (msg.type === 'settings' && msg.settings) {
      cfgBaseUrl.value = msg.settings.baseUrl || 'http://localhost:20128/v1';
      cfgApiKey.value = msg.settings.apiKey || '9router';
      cfgAutoRead.checked = Boolean(msg.settings.autoApproveReadOnly);
      cfgAutoEdits.checked = Boolean(msg.settings.autoApproveEdits);
      cfgAutoCmd.checked = Boolean(msg.settings.autoApproveCommands);
    }

    if (msg.type === 'models') {
      statusDot.className = 'dot ' + (msg.connected ? 'ok' : 'err');
      statusText.textContent = msg.connected
        ? '9Router Connected (' + msg.models.length + ' models)'
        : '9Router Offline (' + (msg.error || 'unreachable') + ')';

      modelSelect.innerHTML = '';
      if (!msg.models || msg.models.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = msg.connected ? 'No models found' : '9Router disconnected (click ⚙)';
        modelSelect.appendChild(opt);
      } else {
        msg.models.forEach(function (m) {
          const opt = document.createElement('option');
          opt.value = m.id;
          opt.textContent = m.id;
          if (m.id === msg.selectedModel) {
            opt.selected = true;
          }
          modelSelect.appendChild(opt);
        });
      }
    }

    if (msg.type === 'mentionResults') {
      if (!mentionTriggerRange) {
        return;
      }
      mentionItems = Array.isArray(msg.items) ? msg.items : [];
      mentionActiveIdx = 0;
      renderMentionPopup();
    }

    if (msg.type === 'contextCollected' && msg.attachment) {
      const att = msg.attachment;
      attachedContexts.set(att.label, att);
      if (msg.insertInline) {
        insertTextAtCursor(att.label, msg.replaceRange || null);
      }
    }

    if (msg.type === 'imageAdded' && msg.image) {
      attachedImages.push(msg.image);
      renderImagePreviews();
    }

    if (msg.type === 'sessionsList') {
      renderHistoryList(msg.sessions || [], msg.activeSessionId || '');
    }

    if (msg.type === 'restoreSession') {
      messageElements.clear();
      messageRawText.clear();
      toolElements.clear();
      turnActivityGroups.clear();
      turnStartTimes.clear();
      snapshotToolCard.clear();
      turnPayloads.clear();
      attachedContexts.clear();
      attachedImages = [];
      renderImagePreviews();
      activeTurnId = null;
      messagesEl.innerHTML = '';
      setRunning(false);
      if (msg.mode) {
        currentMode = msg.mode;
        document.querySelectorAll('.mode-btn').forEach(function (btn) {
          btn.classList.toggle('active', btn.dataset.mode === msg.mode);
        });
      }

      const turns = Array.isArray(msg.turns) ? msg.turns : [];
      if (turns.length === 0) {
        showEmptyIfNeeded();
      } else {
        turns.forEach(function (turn) {
          turnPayloads.set(turn.turnId, {
            text: turn.userText,
            mode: turn.mode || 'agent',
            attachments: [],
            images: [],
          });
          appendUserMessage(turn.turnId, turn.userText, turn.mode || 'agent', []);

          if (Array.isArray(turn.tools) && turn.tools.length > 0) {
            const group = ensureActivityGroup(turn.turnId);
            turn.tools.forEach(function (tool) {
              const card = document.createElement('div');
              card.className = 'tool-card';
              card.dataset.turnId = turn.turnId;
              card.innerHTML =
                '<div class="tool-head"><span class="tool-title"></span><span class="tool-status"></span></div>' +
                '<div class="tool-out"></div>';
              card.querySelector('.tool-head').addEventListener('click', function () {
                card.classList.toggle('open');
              });
              card.querySelector('.tool-title').textContent = '⚙ ' + tool.summary;
              const badge = card.querySelector('.tool-status');
              badge.className = 'tool-status ' + tool.status;
              badge.textContent = tool.status;
              if (tool.output) {
                card.querySelector('.tool-out').textContent = tool.output;
              }
              if (group) {
                group.stepCount += 1;
                group.listEl.appendChild(card);
              }
            });
            if (group) {
              const dur = turn.durationMs ? formatDuration(turn.durationMs) : '1s';
              group.labelEl.textContent = 'Worked for ' + dur + ' (' + group.stepCount + ' steps)';
            }
          }

          (turn.assistantTexts || []).forEach(function (txt) {
            const wrap = document.createElement('div');
            wrap.className = 'assistant-turn';
            wrap.dataset.turnId = turn.turnId;
            const rendered = renderMarkdown(txt);
            wrap.innerHTML =
              '<div class="assistant-body">' + rendered.html + '</div>' +
              '<div class="turn-footer">' +
                '<button class="ghost-btn" data-act="copy-msg" title="Salin jawaban">📋 Copy</button>' +
                '<button class="ghost-btn" data-act="revert-turn" title="Revert turn ini">↩ Revert</button>' +
                '<span class="turn-time">' + escapeHtml(formatTimeLabel(new Date(turn.timestamp || Date.now()))) + '</span>' +
              '</div>';
            bindCodeButtons(wrap.querySelector('.assistant-body'), rendered.codeBlocks);
            wrap.querySelector('[data-act="copy-msg"]').addEventListener('click', function () {
              vscode.postMessage({ type: 'copyText', text: txt });
            });
            wrap.querySelector('[data-act="revert-turn"]').addEventListener('click', function () {
              vscode.postMessage({ type: 'revertTurn', turnId: turn.turnId, restorePrompt: true });
            });
            messagesEl.appendChild(wrap);
          });

          if (turn.error) {
            const errDiv = document.createElement('div');
            errDiv.className = 'error-banner';
            errDiv.dataset.turnId = turn.turnId;
            errDiv.innerHTML =
              '<div>' + escapeHtml(turn.error) + '</div>' +
              '<div class="error-actions">' +
                '<button class="mini-btn" data-act="copy-err">Copy Error</button>' +
                '<button class="mini-btn" data-act="retry-err">↻ Retry</button>' +
              '</div>';
            errDiv.querySelector('[data-act="copy-err"]').addEventListener('click', function () {
              vscode.postMessage({ type: 'copyText', text: turn.error });
            });
            errDiv.querySelector('[data-act="retry-err"]').addEventListener('click', function () {
              retryTurn(turn.turnId);
            });
            messagesEl.appendChild(errDiv);
          }
        });
        scrollToBottom();
      }
    }

    if (msg.type === 'chatCleared') {
      messageElements.clear();
      messageRawText.clear();
      toolElements.clear();
      turnActivityGroups.clear();
      turnStartTimes.clear();
      snapshotToolCard.clear();
      turnPayloads.clear();
      attachedContexts.clear();
      attachedImages = [];
      renderImagePreviews();
      promptInput.value = '';
      autoResizeInput();
      activeTurnId = null;
      messagesEl.innerHTML = '';
      showEmptyIfNeeded();
      setRunning(false);
    }

    if (msg.type === 'turnReverted') {
      const payload = turnPayloads.get(msg.turnId);
      removeTurnAndFollowing(msg.turnId);
      setRunning(false);

      if (pendingRetryPayload) {
        const retryData = pendingRetryPayload;
        pendingRetryPayload = null;
        setMode(retryData.mode);
        dispatchTurn(retryData.text, retryData.mode, retryData.attachments, retryData.images || []);
      } else if (msg.restorePrompt && payload) {
        promptInput.value = payload.text;
        autoResizeInput();
        attachedContexts.clear();
        (payload.attachments || []).forEach(function (att) {
          attachedContexts.set(att.label, att);
        });
        attachedImages = (payload.images || []).slice();
        renderImagePreviews();
        promptInput.focus();
      }
    }

    if (msg.type === 'externalPrompt') {
      const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
      const mode = msg.mode || currentMode;
      activeTurnId = msg.turnId;
      turnStartTimes.set(msg.turnId, Date.now());
      turnPayloads.set(msg.turnId, { text: msg.text, mode: mode, attachments: atts, images: [] });
      const labelsPrefix = atts.length ? atts.map(function (a) { return a.label; }).join(' ') + ' ' : '';
      appendUserMessage(msg.turnId, labelsPrefix + msg.text, mode, []);
      setRunning(true);
    }

    if (msg.type === 'streamStart') {
      clearEmpty();
      const wrap = document.createElement('div');
      wrap.className = 'assistant-turn';
      if (msg.turnId) {
        wrap.dataset.turnId = msg.turnId;
      }
      wrap.innerHTML =
        '<div class="assistant-body"><span style="color:var(--muted);font-size:12px;">Thinking...</span></div>' +
        '<div class="turn-footer" style="display:none;">' +
          '<button class="ghost-btn" data-act="copy-msg" title="Salin jawaban">📋 Copy</button>' +
          (msg.turnId ? '<button class="ghost-btn" data-act="revert-turn" title="Revert turn ini">↩ Revert</button>' : '') +
          '<span class="turn-time"></span>' +
        '</div>';

      wrap.querySelector('[data-act="copy-msg"]').addEventListener('click', function () {
        vscode.postMessage({ type: 'copyText', text: messageRawText.get(msg.messageId) || '' });
      });
      const revBtn = wrap.querySelector('[data-act="revert-turn"]');
      if (revBtn && msg.turnId) {
        revBtn.addEventListener('click', function () {
          vscode.postMessage({ type: 'revertTurn', turnId: msg.turnId, restorePrompt: true });
        });
      }

      messagesEl.appendChild(wrap);
      messageElements.set(msg.messageId, wrap);
      messageRawText.set(msg.messageId, '');
      scrollToBottom();
    }

    if (msg.type === 'streamToken') {
      const wrap = messageElements.get(msg.messageId);
      if (!wrap) {
        return;
      }
      const nextText = (messageRawText.get(msg.messageId) || '') + msg.token;
      messageRawText.set(msg.messageId, nextText);
      const rendered = renderMarkdown(nextText);
      const bodyEl = wrap.querySelector('.assistant-body');
      bodyEl.innerHTML = rendered.html;
      bindCodeButtons(bodyEl, rendered.codeBlocks);
      scrollToBottom();
    }

    if (msg.type === 'streamEnd') {
      const wrap = messageElements.get(msg.messageId);
      if (wrap) {
        if (!msg.fullText || !msg.fullText.trim()) {
          wrap.remove();
          messageElements.delete(msg.messageId);
          return;
        }

        const footer = wrap.querySelector('.turn-footer');
        if (footer) {
          footer.style.display = 'flex';
          const timeEl = footer.querySelector('.turn-time');
          if (timeEl) {
            timeEl.textContent = formatTimeLabel(new Date());
          }
        }

        if (msg.mode === 'plan') {
          const bar = document.createElement('div');
          bar.className = 'plan-exec-bar';
          const execBtn = document.createElement('button');
          execBtn.className = 'btn-primary';
          execBtn.textContent = 'Execute Plan in Agent Mode →';
          execBtn.addEventListener('click', function () {
            setMode('agent');
            dispatchTurn(
              'Execute the approved plan above step by step and verify the changes.',
              'agent',
              []
            );
          });
          bar.appendChild(execBtn);
          wrap.appendChild(bar);
        }
      }
    }

    if (msg.type === 'streamError') {
      const wrap = messageElements.get(msg.messageId);
      if (wrap) {
        const raw = messageRawText.get(msg.messageId) || '';
        if (!raw.trim()) {
          wrap.remove();
        }
        messageElements.delete(msg.messageId);
      }
    }

    if (msg.type === 'turnFinished') {
      finalizeActivityGroup(activeTurnId);
      setRunning(false);
    }

    if (msg.type === 'toolUpdate') {
      clearEmpty();
      const group = ensureActivityGroup(msg.turnId || activeTurnId);
      let card = toolElements.get(msg.toolCallId);
      if (!card) {
        card = document.createElement('div');
        card.className = 'tool-card';
        if (msg.turnId) {
          card.dataset.turnId = msg.turnId;
        }
        card.innerHTML =
          '<div class="tool-head"><span class="tool-title"></span><span class="tool-status"></span></div>' +
          '<div class="tool-out"></div>';
        card.querySelector('.tool-head').addEventListener('click', function () {
          card.classList.toggle('open');
        });
        if (group) {
          group.stepCount += 1;
          group.labelEl.textContent = 'Working... (' + group.stepCount + ' steps)';
          group.listEl.appendChild(card);
        } else {
          messagesEl.appendChild(card);
        }
        toolElements.set(msg.toolCallId, card);
      }
      card.querySelector('.tool-title').textContent = '⚙ ' + msg.summary;
      const badge = card.querySelector('.tool-status');
      badge.className = 'tool-status ' + msg.status;
      badge.textContent = msg.status;
      if (msg.output !== undefined) {
        card.querySelector('.tool-out').textContent = msg.output;
      }

      if (msg.snapshotId && !card.querySelector('.tool-actions')) {
        snapshotToolCard.set(msg.snapshotId, card);
        const actions = document.createElement('div');
        actions.className = 'tool-actions';
        actions.innerHTML =
          '<button class="mini-btn" data-act="diff">Diff</button>' +
          '<button class="mini-btn" data-act="revert-file">↩ Revert File</button>';
        actions.querySelector('[data-act="diff"]').addEventListener('click', function () {
          vscode.postMessage({ type: 'openDiff', snapshotId: msg.snapshotId });
        });
        actions.querySelector('[data-act="revert-file"]').addEventListener('click', function () {
          vscode.postMessage({ type: 'revertSnapshot', snapshotId: msg.snapshotId });
        });
        card.appendChild(actions);
        // Auto-open activity group when files were modified so user can see Diff / Revert right away
        if (group) {
          group.el.classList.add('open');
        }
      }

      scrollToBottom();
    }

    if (msg.type === 'snapshotReverted') {
      const card = snapshotToolCard.get(msg.snapshotId);
      if (card) {
        const badge = card.querySelector('.tool-status');
        if (badge) {
          badge.className = 'tool-status reverted';
          badge.textContent = 'reverted';
        }
        const btn = card.querySelector('[data-act="revert-file"]');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Reverted';
        }
      }
    }

    if (msg.type === 'requestApproval') {
      clearEmpty();
      const card = document.createElement('div');
      card.className = 'approval-card';
      card.innerHTML =
        '<div><strong>Approval Required:</strong> ' + escapeHtml(msg.approval.summary) + '</div>' +
        '<div class="approval-details">' + escapeHtml(msg.approval.details) + '</div>' +
        '<div class="approval-actions">' +
        '<button class="btn-primary" data-act="approve">Approve</button>' +
        '<button class="btn-secondary" data-act="reject">Reject</button>' +
        '</div>';
      card.querySelector('[data-act="approve"]').addEventListener('click', function () {
        vscode.postMessage({ type: 'approvalResponse', id: msg.approval.id, approved: true });
        card.remove();
      });
      card.querySelector('[data-act="reject"]').addEventListener('click', function () {
        vscode.postMessage({ type: 'approvalResponse', id: msg.approval.id, approved: false });
        card.remove();
      });
      messagesEl.appendChild(card);
      scrollToBottom();
    }

    if (msg.type === 'error') {
      clearEmpty();
      finalizeActivityGroup(msg.turnId || activeTurnId);
      const errDiv = document.createElement('div');
      errDiv.className = 'error-banner';
      if (msg.turnId) {
        errDiv.dataset.turnId = msg.turnId;
      }
      errDiv.innerHTML =
        '<div>' + escapeHtml(msg.message) + '</div>' +
        '<div class="error-actions">' +
          '<button class="mini-btn" data-act="copy-err">Copy Error</button>' +
          (msg.turnId ? '<button class="mini-btn" data-act="retry-err">↻ Retry</button>' : '') +
        '</div>';
      errDiv.querySelector('[data-act="copy-err"]').addEventListener('click', function () {
        vscode.postMessage({ type: 'copyText', text: msg.message });
      });
      const retryBtn = errDiv.querySelector('[data-act="retry-err"]');
      if (retryBtn && msg.turnId) {
        retryBtn.addEventListener('click', function () {
          retryTurn(msg.turnId);
        });
      }
      messagesEl.appendChild(errDiv);
      setRunning(false);
      scrollToBottom();
    }
  });

  autoResizeInput();
  vscode.postMessage({ type: 'ready' });
})();
