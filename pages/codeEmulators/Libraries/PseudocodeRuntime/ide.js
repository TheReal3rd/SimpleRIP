import { BUILTIN_INFO } from './builtins.js';
import { DIALECT_LIST, dialectFromSampleName, resolveDialect } from './dialects.js';
import { execute } from './execute.js';
import { ExecutionStopped, PseudocodeError } from './errors.js';
import { KEYWORD_WORDS } from './lexer.js';
import { SAMPLES } from './samples.js';

const MONACO_PATH = 'https://unpkg.com/monaco-editor@0.52.2/min/vs';
const CONSTANTS = new Set(['TRUE', 'FALSE', 'NULL', 'NOTHING']);
const SNIPPETS = [
  ['IF', 'IF ${1:condition} THEN\n  $0\nEND IF'],
  ['WHILE', 'WHILE ${1:condition}\n  $0\nEND WHILE'],
  ['FOR', 'FOR ${1:i} FROM ${2:1} TO ${3:10}\n  $0\nEND FOR'],
  ['FOR EACH', 'FOR EACH ${1:item} IN ${2:items}\n  $0\nEND FOR'],
  ['REPEAT', 'REPEAT\n  $0\nUNTIL ${1:condition}'],
  ['PROCEDURE', 'PROCEDURE ${1:name}(${2:params})\n  $0\nEND PROCEDURE'],
  ['FUNCTION', 'FUNCTION ${1:name}(${2:params})\n  $0\nRETURN ${3:value}\nEND FUNCTION'],
];

const monacoLoads = new Map();
let languageReady = false;

/**
 * Mount a pseudocode editor and terminal inside `container`.
 * The container should have a height. The stylesheet is added automatically
 * when the page has not already loaded it.
 *
 * @param {HTMLElement} container
 * @param {object} [options]
 * @returns {{
 *   ready: Promise<void>,
 *   element: HTMLElement,
 *   getCode: () => string,
 *   setCode: (code: string) => void,
 *   run: () => Promise<void>,
 *   stop: (reason?: string) => void,
 *   clearTerminal: () => void,
 *   destroy: () => void,
 * }}
 */
export function createPseudocodeIDE(container, options = {}) {
  const ide = new PseudocodeIDE(container, options);
  return {
    ready: ide.ready,
    element: ide.root,
    getCode: () => ide.getCode(),
    setCode: (code) => ide.setCode(code),
    run: () => ide.run(),
    stop: (reason) => ide.stop(reason),
    clearTerminal: () => ide.clearTerminal(),
    destroy: () => ide.destroy(),
  };
}

class PseudocodeIDE {
  constructor(container, options) {
    if (typeof document === 'undefined' || !container || typeof container.appendChild !== 'function') {
      throw new PseudocodeError('createPseudocodeIDE needs a DOM element to mount into.');
    }

    this.destroyed = false;
    this.running = false;
    this.userStopped = false;
    this.failed = false;
    this.finishSent = false;
    this.runToken = 0;
    this.outputLines = 0;
    this.pendingInput = null;
    this.worker = null;
    this.settleRun = null;
    this.control = null;
    this.editor = null;
    this.onFinish = typeof options.onFinish === 'function' ? options.onFinish : null;
    this.onOutput = typeof options.onOutput === 'function' ? options.onOutput : null;
    this.maxSteps = options.maxSteps ?? 1_000_000;
    this.dialectId = resolveDialect(options.dialect || 'simple').id;
    this.indexBaseFixed = options.indexBase !== undefined;
    this.indexBase = this.indexBaseFixed
      ? (options.indexBase === 1 ? 1 : 0)
      : resolveDialect(this.dialectId).indexBase;
    this.fileName = options.fileName || 'project.pseudo';
    this.monacoPath = options.monacoPath || MONACO_PATH;
    this.builtinOptions = options.builtins;
    this.useWorker = typeof Worker === 'function'
      && !(options.builtins && Object.keys(options.builtins).length > 0);
    const samples = options.samples === undefined ? SAMPLES : options.samples || [];
    this.initialCode = options.initialCode ?? samples[0]?.code ?? '';
    this.sampleBase = options.sampleBase || '/pages/codeEmulators/PseudocodeSamples/';
    this.loadFromHash = options.loadFromHash !== false;
    this.onHashChange = null;

    ensureCss();
    this.root = document.createElement('div');
    this.root.className = 'pc-ide';
    this.root.dataset.pseudocodeIde = 'true';
    container.append(this.root);
    this.build(options);
    this.onWindowKey = (event) => this.handleKey(event);
    window.addEventListener('keydown', this.onWindowKey, true);
    this.ready = this.start();
  }

  async start() {
    let code = this.initialCode;
    if (this.loadFromHash) {
      this.applySampleDialect();
      code = await codeForHash(this.sampleBase, this.initialCode);
    }
    if (this.destroyed) return;
    await this.mountEditor(code);
    if (this.destroyed || !this.loadFromHash) return;
    this.onHashChange = () => {
      void this.applyHash();
    };
    window.addEventListener('hashchange', this.onHashChange);
    this.applySampleDialect();
    const latest = await codeForHash(this.sampleBase, this.initialCode);
    if (!this.destroyed && latest !== code) this.setCode(latest);
  }

  async applyHash() {
    this.applySampleDialect();
    const code = await codeForHash(this.sampleBase, this.initialCode);
    if (this.destroyed) return;
    this.setCode(code);
  }

  applySampleDialect() {
    const picked = dialectFromSampleName(sampleNameFromHash());
    if (picked) this.setDialect(picked);
  }

  setDialect(id) {
    const dialect = resolveDialect(id);
    this.dialectId = dialect.id;
    if (!this.indexBaseFixed) this.indexBase = dialect.indexBase;
    if (this.standardSelect) this.standardSelect.value = dialect.id;
    this.refreshHelp();
  }

  refreshHelp() {
    if (!this.help) return;
    const open = !this.help.hidden;
    this.help.replaceChildren(helpCard(resolveDialect(this.dialectId), this.indexBase, () => this.closeHelp()));
    this.help.hidden = !open;
  }

  build(options) {
    const header = document.createElement('header');
    header.className = 'pc-header';

    const brand = document.createElement('div');
    brand.className = 'pc-brand';
    const title = document.createElement('span');
    title.className = 'pc-title';
    title.textContent = options.title || 'Pseudocode Executor';
    const site = document.createElement('a');
    site.className = 'pc-nav';
    site.href = options.siteHref || '/index.html';
    site.textContent = options.siteLabel || 'simple.rip';
    brand.append(title, site);
    if (this.loadFromHash) {
      const samplesLink = document.createElement('a');
      samplesLink.className = 'pc-nav';
      samplesLink.href = options.samplesHref || '/pages/codeEmulators/selection.html';
      samplesLink.textContent = 'Samples';
      brand.append(samplesLink);
    }

    const actions = document.createElement('div');
    actions.className = 'pc-actions';

    const standard = document.createElement('label');
    standard.className = 'pc-standard';
    const standardText = document.createElement('span');
    standardText.textContent = 'Standard';
    this.standardSelect = document.createElement('select');
    this.standardSelect.className = 'pc-standard-select';
    this.standardSelect.setAttribute('aria-label', 'Pseudocode standard');
    for (const spec of DIALECT_LIST) {
      const option = document.createElement('option');
      option.value = spec.id;
      option.textContent = spec.label;
      this.standardSelect.append(option);
    }
    this.standardSelect.value = this.dialectId;
    this.standardSelect.addEventListener('change', () => this.setDialect(this.standardSelect.value));
    standard.append(standardText, this.standardSelect);
    actions.append(standard);

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.pseudo,.txt,.pc,text/plain';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => this.setCode(String(reader.result ?? ''));
      reader.readAsText(file);
    });

    const upload = button('Upload', () => this.fileInput.click());
    const save = button('Save', () => this.save());
    const clear = button('Clear', () => this.clearTerminal());
    this.stopBtn = button('Stop ■', () => this.stop('Execution stopped.'));
    this.runBtn = button('Run ▶', () => this.run());
    const help = button('Help', () => this.openHelp());
    actions.append(upload, this.fileInput, save, clear, this.stopBtn, this.runBtn, help);
    header.append(brand, actions);

    const body = document.createElement('div');
    body.className = 'pc-body';

    const editorPane = document.createElement('section');
    editorPane.className = 'pc-panel';
    const editorTitle = document.createElement('div');
    editorTitle.className = 'pc-pane-title';
    const editorLabel = document.createElement('span');
    editorLabel.textContent = 'Editor';
    const hint = document.createElement('span');
    hint.className = 'pc-hint';
    hint.textContent = 'Ctrl+Enter to run';
    editorTitle.append(editorLabel, hint);
    this.editorHost = document.createElement('div');
    this.editorHost.className = 'pc-editor';
    editorPane.append(editorTitle, this.editorHost);

    const terminalPane = document.createElement('section');
    terminalPane.className = 'pc-panel';
    const terminalTitle = document.createElement('div');
    terminalTitle.className = 'pc-pane-title';
    const terminalLabel = document.createElement('span');
    terminalLabel.textContent = 'Terminal';
    this.status = document.createElement('span');
    this.status.className = 'pc-status';
    this.status.textContent = 'Ready';
    terminalTitle.append(terminalLabel, this.status);
    this.terminal = document.createElement('div');
    this.terminal.className = 'pc-terminal';
    this.terminal.setAttribute('role', 'log');
    this.terminal.setAttribute('aria-live', 'polite');
    this.terminal.setAttribute('aria-label', 'Terminal');
    terminalPane.append(terminalTitle, this.terminal);
    body.append(editorPane, terminalPane);
    if (window.SimpleIDE && window.SimpleIDE.installSplit) {
      window.SimpleIDE.installSplit(body);
    }

    this.help = document.createElement('div');
    this.help.className = 'pc-help';
    this.help.hidden = true;
    this.help.append(helpCard(resolveDialect(this.dialectId), this.indexBase, () => this.closeHelp()));
    this.help.addEventListener('click', (event) => {
      if (event.target === this.help) this.closeHelp();
    });

    this.root.append(header, body, this.help);
    this.syncButtons();
  }

  async mountEditor(value) {
    const fallback = new TextareaEditor(this.editorHost, value);
    this.editor = fallback;
    try {
      const monaco = await loadMonaco(this.monacoPath);
      if (this.destroyed) {
        fallback.dispose();
        return;
      }
      const current = fallback.getValue();
      registerLanguage(monaco);
      fallback.dispose();
      this.editor = new MonacoEditor(monaco, this.editorHost, current);
    } catch {
      if (this.destroyed) return;
      if (!this.editorHost.contains(fallback.element)) this.editorHost.append(fallback.element);
      this.editor = fallback;
    }
  }

  getCode() {
    return this.editor ? this.editor.getValue() : this.initialCode;
  }

  setCode(code) {
    this.editor?.setValue(String(code));
  }

  async run() {
    if (this.destroyed) return;
    if (this.running) this.stop();
    const token = ++this.runToken;
    this.userStopped = false;
    this.failed = false;
    this.finishSent = false;
    this.outputLines = 0;
    this.clearTerminal();
    this.editor?.clearHighlight();
    this.running = true;
    this.syncButtons();
    this.setStatus('Running');
    const code = this.getCode();
    try {
      let mode = this.useWorker ? await this.runWorker(code, token) : 'inline';
      if (mode === 'fallback' && token === this.runToken && !this.userStopped) mode = 'inline';
      if (mode === 'inline') await this.runInline(code, token);
    } finally {
      if (this.runToken === token) {
        this.running = false;
        this.worker = null;
        this.syncButtons();
        this.setStatus('Ready');
      }
    }
  }

  runWorker(code, token) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (this.settleRun === finish) this.settleRun = null;
        resolve(result);
      };
      this.settleRun = () => finish('stopped');

      let worker;
      try {
        worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      } catch {
        finish('fallback');
        return;
      }

      this.worker = worker;
      let sawMessage = false;
      worker.onerror = (event) => {
        event.preventDefault?.();
        if (this.worker === worker) this.worker = null;
        worker.terminate();
        if (!sawMessage && !this.userStopped && token === this.runToken) finish('fallback');
        else finish('stopped');
      };
      worker.onmessage = (event) => {
        if (token !== this.runToken || this.userStopped) return;
        sawMessage = true;
        const msg = event.data || {};
        if (msg.type === 'output') this.write(msg.text ?? '', 'out');
        else if (msg.type === 'error') this.reportError(msg);
        else if (msg.type === 'input-request') {
          this.ask(msg.prompt).then((value) => {
            if (this.worker === worker) worker.postMessage({ type: 'input-response', id: msg.id, value });
          }).catch(() => {});
        } else if (msg.type === 'done') {
          if (!this.failed) this.finishOk(msg.steps);
          worker.terminate();
          if (this.worker === worker) this.worker = null;
          finish('done');
        }
      };
      worker.postMessage({
        type: 'run',
        code,
        maxSteps: this.maxSteps,
        indexBase: this.indexBase,
        dialect: this.dialectId,
      });
    });
  }

  async runInline(code, token) {
    this.control = { aborted: false };
    try {
      const result = await execute(code, {
        maxSteps: this.maxSteps,
        indexBase: this.indexBase,
        dialect: this.dialectId,
        builtins: this.builtinOptions,
        control: this.control,
        yieldEvery: 400,
        input: (prompt) => this.ask(prompt),
        output: (text) => this.write(text, 'out'),
      });
      if (token !== this.runToken || this.userStopped) return;
      this.finishOk(result.steps);
    } catch (error) {
      if (token !== this.runToken || this.userStopped || error instanceof ExecutionStopped) return;
      this.reportError(error);
    } finally {
      this.control = null;
    }
  }

  finishOk(steps) {
    const count = Number.isInteger(steps) ? steps : 0;
    this.write(`Finished · ${count} ${count === 1 ? 'step' : 'steps'}`, 'sys');
    this.emitFinish({ steps: count, error: null });
  }

  stop(reason) {
    if (!this.running) return;
    this.userStopped = true;
    this.running = false;
    if (this.control) this.control.aborted = true;
    this.lockInput();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const settle = this.settleRun;
    this.settleRun = null;
    this.syncButtons();
    this.setStatus('Ready');
    if (reason) {
      this.write(reason, 'sys');
      this.emitFinish({ steps: null, error: reason });
    }
    if (settle) settle();
  }

  clearTerminal() {
    const pending = this.pendingInput?.line;
    this.terminal.replaceChildren();
    if (pending) this.terminal.append(pending);
    this.outputLines = 0;
  }

  save() {
    if (window.SimpleIDE) {
      window.SimpleIDE.downloadText(this.fileName, this.getCode(), 'text/plain');
      return;
    }
    const blob = new Blob([this.getCode()], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = this.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  }

  write(text, kind) {
    if (this.destroyed) return;
    const row = document.createElement('div');
    row.className = kind === 'err' ? 'pc-err' : kind === 'sys' ? 'pc-sys' : 'pc-out';
    row.textContent = text == null ? '' : String(text);
    this.terminal.append(row);
    this.terminal.scrollTop = this.terminal.scrollHeight;
    if (kind === 'out') {
      this.onOutput?.(row.textContent);
      this.outputLines += 1;
      if (this.outputLines > 5000 && this.running && !this.userStopped) {
        this.stop('Output stopped after 5000 lines.');
      }
    }
  }

  reportError(error) {
    this.failed = true;
    const text = typeof error === 'string' ? error : error?.text || error?.message || String(error);
    this.write(text, 'err');
    const line = error?.line;
    if (Number.isInteger(line) && line > 0) this.editor?.highlightLine(line);
    this.emitFinish({ steps: null, error: text });
  }

  emitFinish(info) {
    if (this.finishSent) return;
    this.finishSent = true;
    this.onFinish?.(info);
  }

  ask(prompt) {
    if (!this.running || this.userStopped) return Promise.reject(new ExecutionStopped());
    return new Promise((resolve, reject) => {
      const line = document.createElement('div');
      line.className = 'pc-line';
      const label = document.createElement('span');
      label.className = 'pc-prompt';
      label.textContent = prompt ?? '';
      const input = document.createElement('input');
      input.className = 'pc-terminal-input';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', prompt || 'Input');
      line.append(label, input);
      this.terminal.append(line);
      this.terminal.scrollTop = this.terminal.scrollHeight;
      input.focus();
      this.pendingInput = { resolve, reject, input, line };
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const value = input.value;
        const echo = document.createElement('span');
        echo.className = 'pc-echo';
        echo.textContent = value;
        input.replaceWith(echo);
        if (this.pendingInput?.input === input) this.pendingInput = null;
        resolve(value);
      });
    });
  }

  lockInput() {
    const pending = this.pendingInput;
    if (!pending) return;
    this.pendingInput = null;
    pending.input.disabled = true;
    pending.reject(new ExecutionStopped());
  }

  openHelp() {
    this.help.hidden = false;
  }

  closeHelp() {
    this.help.hidden = true;
  }

  handleKey(event) {
    if (this.destroyed) return;
    const target = event.target;
    if (!(target instanceof Node) || !this.root.contains(target)) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      this.run();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      this.save();
    } else if (event.key === 'Escape' && !this.help.hidden) {
      event.preventDefault();
      this.closeHelp();
    } else if (event.key === 'Escape' && this.running) {
      event.preventDefault();
      this.stop('Execution stopped.');
    }
  }

  syncButtons() {
    this.runBtn.disabled = this.running;
    this.stopBtn.disabled = !this.running;
  }

  setStatus(text) {
    this.status.textContent = text;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.runToken += 1;
    if (this.running) this.stop();
    window.removeEventListener('keydown', this.onWindowKey, true);
    if (this.onHashChange) window.removeEventListener('hashchange', this.onHashChange);
    this.editor?.dispose();
    this.root.remove();
  }
}

function button(label, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'pc-btn';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

function ensureCss() {
  if (typeof document === 'undefined') return;
  if (document.querySelector('[data-pseudocode-executor]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./ide.css', import.meta.url).href;
  link.dataset.pseudocodeExecutor = 'true';
  document.head.append(link);
}

class TextareaEditor {
  constructor(host, value) {
    this.element = document.createElement('textarea');
    this.element.className = 'pc-fallback';
    this.element.value = value;
    this.element.spellcheck = false;
    this.element.wrap = 'soft';
    this.element.setAttribute('aria-label', 'Pseudocode editor');
    host.append(this.element);
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      const start = this.element.selectionStart ?? 0;
      const end = this.element.selectionEnd ?? start;
      this.element.setRangeText('  ', start, end, 'end');
    });
  }

  getValue() {
    return this.element.value;
  }

  setValue(value) {
    this.element.value = value;
  }

  highlightLine(line) {
    const lines = this.element.value.split('\n');
    const safe = Math.min(Math.max(line, 1), Math.max(lines.length, 1));
    let start = 0;
    for (let index = 0; index < safe - 1; index += 1) start += lines[index].length + 1;
    const end = start + (lines[safe - 1]?.length ?? 0);
    this.element.focus();
    this.element.setSelectionRange(start, end);
  }

  clearHighlight() {}

  dispose() {
    this.element.remove();
  }
}

class MonacoEditor {
  constructor(monaco, host, value) {
    this.monaco = monaco;
    this.collection = null;
    this.decorations = [];
    this.editor = monaco.editor.create(host, {
      value,
      language: 'pseudocode',
      theme: 'vs-dark',
      fontSize: 14,
      minimap: { enabled: false },
      automaticLayout: true,
      scrollBeyondLastLine: false,
      tabSize: 2,
      insertSpaces: true,
      detectIndentation: false,
      wordWrap: 'on',
      padding: { top: 8 },
      ariaLabel: 'Pseudocode editor',
    });
    this.editor.onDidChangeModelContent(() => this.clearHighlight());
  }

  getValue() {
    return this.editor.getValue();
  }

  setValue(value) {
    this.editor.setValue(value);
  }

  highlightLine(line) {
    const range = new this.monaco.Range(line, 1, line, 1);
    const options = { isWholeLine: true, className: 'pc-error-line' };
    if (this.collection) this.collection.set([{ range, options }]);
    else if (this.editor.createDecorationsCollection) {
      this.collection = this.editor.createDecorationsCollection([{ range, options }]);
    } else {
      this.decorations = this.editor.deltaDecorations(this.decorations, [{ range, options }]);
    }
    this.editor.revealLineInCenter(line);
  }

  clearHighlight() {
    if (this.collection) this.collection.clear();
    else if (this.decorations.length) {
      this.decorations = this.editor.deltaDecorations(this.decorations, []);
    }
  }

  dispose() {
    this.editor.dispose();
  }
}

function loadMonaco(vsPath) {
  if (globalThis.monaco?.editor) return Promise.resolve(globalThis.monaco);
  const pending = monacoLoads.get(vsPath);
  if (pending) return pending;
  const promise = new Promise((resolve, reject) => {
    const base = vsPath.endsWith('/vs') ? vsPath.slice(0, -3) : vsPath;
    globalThis.MonacoEnvironment = {
      getWorkerUrl() {
        const source = `self.MonacoEnvironment={baseUrl:${JSON.stringify(`${base}/`)}};importScripts(${JSON.stringify(`${vsPath}/base/worker/workerMain.js`)});`;
        return `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
      },
    };
    const script = document.createElement('script');
    script.src = `${vsPath}/loader.js`;
    script.async = true;
    script.onload = () => {
      const require = globalThis.require;
      if (typeof require !== 'function') {
        reject(new Error('Monaco loader did not start'));
        return;
      }
      require.config({ paths: { vs: vsPath } });
      require(['vs/editor/editor.main'], () => resolve(globalThis.monaco));
    };
    script.onerror = () => reject(new Error('Could not load the code editor'));
    document.head.append(script);
  });
  monacoLoads.set(vsPath, promise);
  promise.catch(() => monacoLoads.delete(vsPath));
  return promise;
}

function registerLanguage(monaco) {
  if (languageReady) return;
  languageReady = true;
  monaco.languages.register({ id: 'pseudocode' });
  monaco.languages.setLanguageConfiguration('pseudocode', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [['(', ')'], ['[', ']']],
    autoClosingPairs: [
      { open: '(', close: ')' },
      { open: '[', close: ']' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
  });
  monaco.languages.setMonarchTokensProvider('pseudocode', {
    ignoreCase: true,
    keywords: KEYWORD_WORDS.filter((word) => !CONSTANTS.has(word)),
    constants: [...CONSTANTS],
    builtins: BUILTIN_INFO.map((item) => item.name),
    tokenizer: {
      root: [
        [/\/\/.*$/, 'comment'],
        [/#.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/"([^"\\]|\\.)*$/, 'string.invalid'],
        [/'([^'\\]|\\.)*$/, 'string.invalid'],
        [/"/, 'string', '@string_double'],
        [/'/, 'string', '@string_single'],
        [/\d+\.\d*|\.\d+/, 'number'],
        [/<-|<=|>=|<>|!=|==|[+\-*/^=<>&]/, 'operator'],
        [/[←≠≤≥×÷]/, 'operator'],
        [/[a-zA-Z_]\w*/, {
          cases: {
            '@keywords': 'keyword',
            '@constants': 'constant',
            '@builtins': 'predefined',
            '@default': 'identifier',
          },
        }],
      ],
      comment: [
        [/[^\/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[\/*]/, 'comment'],
      ],
      string_double: [
        [/[^\\"]+/, 'string'],
        [/\\./, 'string.escape'],
        [/"/, 'string', '@pop'],
      ],
      string_single: [
        [/[^\\']+/, 'string'],
        [/\\./, 'string.escape'],
        [/'/, 'string', '@pop'],
      ],
    },
  });
  monaco.languages.registerCompletionItemProvider('pseudocode', {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const snippetRule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
      const suggestions = SNIPPETS.map(([label, insertText]) => ({
        label,
        kind: monaco.languages.CompletionItemKind.Snippet,
        insertText,
        insertTextRules: snippetRule,
        range,
      }));
      const snippetLabels = new Set(SNIPPETS.map(([label]) => label));
      for (const word of KEYWORD_WORDS) {
        if (snippetLabels.has(word)) continue;
        suggestions.push({
          label: word,
          kind: CONSTANTS.has(word)
            ? monaco.languages.CompletionItemKind.Constant
            : monaco.languages.CompletionItemKind.Keyword,
          insertText: word,
          range,
        });
      }
      for (const info of BUILTIN_INFO) {
        suggestions.push({
          label: info.name,
          kind: monaco.languages.CompletionItemKind.Function,
          insertText: `${info.name}($0)`,
          insertTextRules: snippetRule,
          detail: info.signature,
          documentation: info.description,
          range,
        });
      }
      return { suggestions };
    },
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sampleNameFromHash() {
  const raw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    name = raw;
  }
  name = name.trim().replace(/\.pseudo$/i, '');
  return /^[A-Za-z0-9_-]+$/.test(name) ? name : '';
}

function sampleFileUrl(sampleBase, name) {
  const folder = sampleBase.endsWith('/') ? sampleBase : `${sampleBase}/`;
  const directory = new URL(folder, document.baseURI);
  return new URL(`${encodeURIComponent(name)}.pseudo`, directory).href;
}

async function codeForHash(sampleBase, fallback) {
  const name = sampleNameFromHash();
  if (!name) return fallback;
  if (window.SimpleIDE) {
    return window.SimpleIDE.loadSample({
      name,
      folder: sampleBase,
      extension: '.pseudo',
      fallback,
    });
  }
  try {
    const response = await fetch(sampleFileUrl(sampleBase, name));
    if (!response.ok) return fallback;
    return await response.text();
  } catch {
    return fallback;
  }
}

function helpCard(dialect, indexBase, close) {
  const card = document.createElement('div');
  card.className = 'pc-help-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Pseudocode help');
  const first = indexBase === 1 ? 1 : 0;
  const builtinRows = BUILTIN_INFO.map((info) => `
      <tr><td><code>${info.name}</code></td><td><code>${info.signature}</code></td><td>${info.description}</td></tr>`).join('');
  card.innerHTML = `
    <div class="pc-help-head">
      <h2>Pseudocode</h2>
      <button type="button" class="pc-btn">Close</button>
    </div>
    <p>Keywords ignore case. In Simple mode, variable and routine names do not. A semicolon can separate statements on one line. Run uses the standard selected above.</p>
    <h3>${escapeHtml(dialect.label)}</h3>
    <p>${escapeHtml(dialect.summary)}</p>
    <h3>Editor</h3>
    <table>
      <tr><th>Command</th><th>What it does</th></tr>
      <tr><td>Run ▶</td><td>Runs the program. Ctrl+Enter or Cmd+Enter does the same.</td></tr>
      <tr><td>Stop ■</td><td>Stops the running program. Escape does the same.</td></tr>
      <tr><td>Save</td><td>Downloads the editor text. Ctrl+S or Cmd+S does the same.</td></tr>
      <tr><td>Clear</td><td>Empties the terminal.</td></tr>
      <tr><td>Upload</td><td>Replaces the editor text with a file you choose.</td></tr>
      <tr><td>Help</td><td>Opens this guide. Escape closes it.</td></tr>
      <tr><td>Samples</td><td>Opens the sample list. A page address ending in <code>#Hello</code> loads <code>samples/Hello.pseudo</code>.</td></tr>
    </table>
    <h3>Comments</h3>
    <pre>// rest of the line
# rest of the line
/* until the closing mark */</pre>
    <h3>Commands</h3>
    <table>
      <tr><th>Command</th><th>Form</th></tr>
      <tr><td>Assign</td><td><code>name ← value</code> &nbsp; <code>name &lt;- value</code> &nbsp; <code>name = value</code> &nbsp; <code>SET name TO value</code></td></tr>
      <tr><td>Assign a slot</td><td><code>name[index] ← value</code></td></tr>
      <tr><td>OUTPUT</td><td><code>OUTPUT value, value</code> &nbsp; Also <code>PRINT</code> and <code>DISPLAY</code>. No values prints a blank line.</td></tr>
      <tr><td>INPUT</td><td><code>name ← INPUT("prompt")</code> &nbsp; <code>INPUT "prompt" name</code> &nbsp; <code>INPUT name</code> &nbsp; Also <code>READ</code>.</td></tr>
      <tr><td>IF</td><td><code>IF condition THEN</code> … <code>ELSE IF condition THEN</code> … <code>ELSE</code> … <code>END IF</code></td></tr>
      <tr><td>WHILE</td><td><code>WHILE condition DO</code> … <code>END WHILE</code></td></tr>
      <tr><td>REPEAT</td><td><code>REPEAT</code> … <code>UNTIL condition</code></td></tr>
      <tr><td>FOR</td><td><code>FOR name FROM start TO end STEP step</code> … <code>END FOR</code></td></tr>
      <tr><td>FOR EACH</td><td><code>FOR EACH name IN array</code> … <code>END FOR</code></td></tr>
      <tr><td>BREAK</td><td><code>BREAK</code> leaves the innermost loop.</td></tr>
      <tr><td>CONTINUE</td><td><code>CONTINUE</code> starts the next pass of the innermost loop.</td></tr>
      <tr><td>PROCEDURE</td><td><code>PROCEDURE name(params)</code> … <code>END PROCEDURE</code></td></tr>
      <tr><td>FUNCTION</td><td><code>FUNCTION name(params)</code> … <code>RETURN value</code> … <code>END FUNCTION</code></td></tr>
      <tr><td>CALL</td><td><code>CALL name(arguments)</code> or <code>name(arguments)</code></td></tr>
      <tr><td>RETURN</td><td><code>RETURN value</code> from a function. <code>RETURN</code> with no value ends a procedure.</td></tr>
      <tr><td>DECLARE</td><td><code>DECLARE name AS type</code> &nbsp; <code>DECLARE name AS ARRAY OF length</code></td></tr>
    </table>
    <h3>Values and assignment</h3>
    <pre>name ← "Ada"
SET age TO 16
flag ← age >= 18
items ← [10, 20, 30]
items[0] ← 12</pre>
    <p>Inside an expression, <code>=</code> and <code>==</code> compare. <code>TRUE</code> and <code>FALSE</code> are booleans. <code>NULL</code> and <code>NOTHING</code> are empty. Strings use <code>"</code> or <code>'</code>, with <code>\\n</code>, <code>\\t</code>, <code>\\\\</code>, <code>\\"</code>, and <code>\\'</code>.</p>
    <h3>Input and output</h3>
    <pre>name ← INPUT("Enter your name: ")
INPUT "Age? " ageText
OUTPUT "Hello", name</pre>
    <p>What you type stays text until <code>INT</code> or <code>FLOAT</code> converts it. <code>INPUT("prompt")</code> on its own line reads a line and discards it.</p>
    <h3>Decisions</h3>
    <pre>IF age >= 18 THEN
  OUTPUT "Adult"
ELSE IF age >= 13 THEN
  OUTPUT "Teen"
ELSE
  OUTPUT "Child"
END IF</pre>
    <p><code>THEN</code> is optional. <code>ELSE IF</code> stays on one line. <code>ELSEIF</code> and <code>ELIF</code> are the same. <code>ENDIF</code> closes the decision. A condition must be <code>TRUE</code> or <code>FALSE</code>.</p>
    <h3>Loops</h3>
    <pre>WHILE n &lt;= 5
  n ← n + 1
END WHILE

REPEAT
  n ← n + 1
UNTIL n = 5

FOR i FROM 1 TO 10 STEP 2
  OUTPUT i
END FOR

FOR EACH item IN items
  OUTPUT item
END FOR</pre>
    <p><code>DO</code> after <code>WHILE</code> is optional. <code>FOR i ← start TO end</code> and <code>FOR i = start TO end</code> are allowed. <code>STEP</code> defaults to 1 and can be negative. <code>ENDWHILE</code> and <code>ENDFOR</code> close the loop. <code>FOR EACH</code> walks an array or a string. <code>END</code> and the closing word may be on different lines.</p>
    <h3>Procedures and functions</h3>
    <pre>PROCEDURE greet(person)
  OUTPUT "Hi", person
END PROCEDURE

FUNCTION square(n)
  RETURN n * n
END FUNCTION

greet("Ada")
OUTPUT square(4)</pre>
    <p>Parentheses are optional when there are no parameters. <code>ENDPROCEDURE</code> and <code>ENDFUNCTION</code> also close a routine. Routines are defined at the top level. Parameters are local. Every other name is global, including names assigned inside a routine and <code>FOR</code> variables. A function must <code>RETURN</code> a value. A procedure cannot return one. A procedure cannot be used where a value is required.</p>
    <h3>DECLARE</h3>
    <pre>DECLARE score AS INTEGER
DECLARE label AS STRING
DECLARE ready AS BOOLEAN
DECLARE slots AS ARRAY OF 5</pre>
    <p><code>INTEGER</code> and <code>INT</code> start at 0. <code>REAL</code>, <code>FLOAT</code>, and <code>NUMBER</code> start at 0. <code>STRING</code> and <code>TEXT</code> start as <code>""</code>. <code>BOOLEAN</code> and <code>BOOL</code> start as <code>FALSE</code>. <code>DECLARE name</code> starts as <code>NULL</code>. <code>ARRAY</code> with no length starts empty. <code>ARRAY OF n</code> has <code>n</code> slots, each <code>NULL</code>.</p>
    <h3>Operators</h3>
    <table>
      <tr><th>Operator</th><th>Meaning</th></tr>
      <tr><td><code>^</code></td><td>Power. Evaluated from the right. <code>2 ^ 3 ^ 2</code> is 512.</td></tr>
      <tr><td><code>-</code> <code>+</code></td><td>Negate or keep the sign of a number.</td></tr>
      <tr><td><code>*</code> <code>×</code> <code>/</code> <code>÷</code></td><td>Multiply. <code>/</code> and <code>÷</code> divide and keep the fraction.</td></tr>
      <tr><td><code>DIV</code> <code>MOD</code></td><td>Integer quotient and remainder.</td></tr>
      <tr><td><code>+</code> <code>-</code></td><td>Add or subtract. <code>+</code> joins text when either side is text.</td></tr>
      <tr><td><code>&amp;</code></td><td>Always joins the two sides as text.</td></tr>
      <tr><td><code>=</code> <code>==</code></td><td>Equal. Numbers that are very close count as equal.</td></tr>
      <tr><td><code>&lt;&gt;</code> <code>!=</code> <code>≠</code></td><td>Not equal.</td></tr>
      <tr><td><code>&lt;</code> <code>&gt;</code> <code>&lt;=</code> <code>&gt;=</code> <code>≤</code> <code>≥</code></td><td>Order, for numbers or text. <code>1 &lt;= n &lt;= 10</code> checks both and evaluates <code>n</code> once.</td></tr>
      <tr><td><code>NOT</code></td><td>Opposite of a boolean.</td></tr>
      <tr><td><code>AND</code></td><td>Both sides are true. The right side is skipped when the left is false.</td></tr>
      <tr><td><code>OR</code></td><td>Either side is true. The right side is skipped when the left is true.</td></tr>
    </table>
    <h3>Arrays and strings</h3>
    <p>Indexes start at ${first}. <code>APPEND(items, value)</code> adds to the end and returns the same array. <code>LENGTH</code> and <code>LEN</code> count characters or slots. <code>SUBSTRING(text, start, length)</code> uses that same first index. Leave off <code>length</code> to take the rest of the text.</p>
    <h3>Built-in functions</h3>
    <table>
      <tr><th>Name</th><th>Form</th><th>What it does</th></tr>
      ${builtinRows}
    </table>
    <p><code>RANDOM()</code> returns a number from 0 up to, but not including, 1. <code>ROUND</code> with no digit count rounds to a whole number. <code>TYPE</code> returns <code>NUMBER</code>, <code>STRING</code>, <code>BOOLEAN</code>, <code>ARRAY</code>, or <code>NULL</code>.</p>
  `;
  card.querySelector('button').addEventListener('click', close);
  return card;
}
