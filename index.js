/**
 * Host half of the interaction-mode bundle.
 *
 * Two modes, one for the whole profile:
 *   code    — writing and changing code is allowed;
 *   discuss — only discussion, no code writing.
 *
 * The mode is persisted next to the DSH home so it survives restarts and applies
 * to every session, and a dynamic system-prompt section tells the model which
 * mode is active on every request. The browser half owns the two icon buttons
 * and talks to the small same-origin route below.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'mode-switch';
export const inject = ['systemPrompt', 'webServer', 'tools'];

const ROUTE = '/mode-switch';
const MODES = new Set(['code', 'discuss']);
const DEFAULT_MODE = 'code';
const MODE_FILE = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'mode-switch.json');

/**
 * Tools that can write or change code/files. In Discussion mode they are denied
 * before execution, so the mode is not just an instruction the model could miss.
 */
const MUTATING_TOOLS = new Set([
  'write',
  'edit',
  'apply_patch',
  'pwsh',
  'bash',
  'terminal',
  'run_code',
  'notebook_edit',
  'subagent',
  'workflow',
  'computer_use',
  'plugin_manager',
]);

const state = { mode: DEFAULT_MODE };

/** Read the persisted mode; a missing or broken file keeps the default. */
function loadMode() {
  try {
    const parsed = JSON.parse(readFileSync(MODE_FILE, 'utf8'));
    if (parsed !== null && typeof parsed === 'object' && MODES.has(parsed.mode)) {
      state.mode = parsed.mode;
    }
  } catch {
    // First run or unreadable file: keep the default.
  }
}

function saveMode() {
  try {
    mkdirSync(path.dirname(MODE_FILE), { recursive: true });
    writeFileSync(MODE_FILE, JSON.stringify({ mode: state.mode }), 'utf8');
  } catch {
    // Persistence is best effort; the in-process mode still applies.
  }
}

/** The instruction the model reads on every assembly. */
function promptText() {
  if (state.mode === 'discuss') {
    return [
      'Режим взаимодействия пользователя: ОБСУЖДЕНИЕ.',
      'Сейчас писать код запрещено: не создавай и не изменяй файлы, не запускай команды, которые меняют проект, и не выводи готовые блоки кода.',
      'Обсуждай идеи, архитектуру и варианты, задавай уточняющие вопросы, помогай принять решение.',
      'Если пользователь просит написать код, напомни переключить режим на «Код» кнопкой в панели ввода.',
      'Не переключай режим самостоятельно — это делает только пользователь.',
    ].join('\n');
  }
  return [
    'Режим взаимодействия пользователя: КОД.',
    'Можно писать код и изменять файлы, если это требуется запросом.',
    'Режим держится до переключения пользователем; не переключай его самостоятельно.',
  ].join('\n');
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error('request body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('request body is not JSON'));
      }
    });
    request.on('error', reject);
  });
}

async function handleMode(request, response) {
  if (request.method === 'GET') {
    sendJson(response, 200, { mode: state.mode });
    return;
  }
  if (request.method !== 'POST') {
    response.setHeader('allow', 'GET, POST');
    sendJson(response, 405, { error: 'method not allowed' });
    return;
  }
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin !== '') {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = undefined;
    }
    if (originHost === undefined || originHost !== request.headers.host) {
      sendJson(response, 403, { error: 'cross-origin request refused' });
      return;
    }
  }
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : 'invalid request' });
    return;
  }
  if (body === null || typeof body !== 'object' || !MODES.has(body.mode)) {
    sendJson(response, 400, { error: 'mode must be "code" or "discuss"' });
    return;
  }
  state.mode = body.mode;
  saveMode();
  sendJson(response, 200, { mode: state.mode });
}

export function apply(ctx) {
  loadMode();

  const disposePrompt = ctx.systemPrompt.section({
    name: 'deployment:mode-switch',
    order: 10160,
    interpolate: false,
    text: () => promptText(),
  });
  ctx.effect(() => disposePrompt, 'mode-switch: interaction-mode prompt');

  const disposeRoute = ctx.webServer.register({
    kind: 'exact',
    path: ROUTE,
    handler: (request, response) => handleMode(request, response),
  });
  ctx.effect(() => disposeRoute, 'mode-switch: mode route');

  const disposeGuard = ctx.tools.guard((execution) => {
    if (state.mode !== 'discuss') return undefined;
    if (!MUTATING_TOOLS.has(execution.name)) return undefined;
    return `Режим обсуждения: инструмент «${execution.name}» недоступен. `
      + 'Переключите режим на «Код» кнопкой в панели ввода, если нужно писать код.';
  });
  ctx.effect(() => disposeGuard, 'mode-switch: discussion tool guard');
}
