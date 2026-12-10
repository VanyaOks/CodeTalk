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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'mode-switch';
export const inject = ['systemPrompt', 'webServer', 'tools', 'workingDirectory'];

const ROUTE = '/mode-switch';
const MODES = new Set(['code', 'discuss']);
const DEFAULT_MODE = 'code';
const MODE_FILE = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'mode-switch.json');

const MAX_SVG_BYTES = 512 * 1024;
const MAX_SCALE = 2;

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
      'Сейчас писать код запрещено: не создавай и не изменяй файлы проекта (кроме PNG через render_diagram), не запускай команды, которые меняют проект, и не выводи готовые блоки кода.',
      'Обсуждай идеи, архитектуру и варианты, задавай уточняющие вопросы, помогай принять решение.',
      'Визуальные схемы и PNG-мокапы разрешены через инструмент render_diagram: он создаёт только картинку в .dsh/generated и не меняет код проекта. После генерации покажи результат через read_image.',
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

/** Reject SVG features that can execute code or reach the network. */
function sanitizeSvg(input) {
  if (input.length > MAX_SVG_BYTES) {
    throw new Error(`SVG is too large (${input.length} bytes; limit ${MAX_SVG_BYTES})`);
  }
  if (!/<svg[\s>]/i.test(input)) {
    throw new Error('svg must contain a root <svg> element');
  }
  const forbidden = [
    [/<script[\s>]/i, '<script>'],
    [/<foreignObject[\s>]/i, '<foreignObject>'],
    [/<(?:iframe|object|embed)[\s>]/i, 'iframe/object/embed'],
    [/\son[a-z]+\s*=/i, 'event handler attributes'],
    [/javascript:/i, 'javascript: URLs'],
    [/<!DOCTYPE/i, '<!DOCTYPE>'],
    [/@import/i, '@import'],
    [/(?:href|xlink:href)\s*=\s*["']\s*(?!#)/i, 'external or data URLs'],
    [/\burl\(\s*(?!#)/i, 'external CSS URLs'],
  ];
  for (const [pattern, label] of forbidden) {
    if (pattern.test(input)) throw new Error(`SVG contains forbidden ${label}`);
  }
  return input;
}

function safeBaseName(input) {
  const fallback = `diagram-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`;
  if (typeof input !== 'string') return fallback;
  const cleaned = input.trim().replace(/\.png$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return cleaned === '' ? fallback : cleaned;
}

function sendJson(response, status, body) {  response.writeHead(status, {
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

  const disposeRender = ctx.tools.register({
    name: 'render_diagram',
    description: 'Render a complete SVG mockup or diagram into a PNG file in the session workspace. '
      + 'Use it for UI mockups, diagrams, and visual explanations — including in Discussion mode, '
      + 'where this is the only writing tool allowed. Provide a full SVG document with width, height, '
      + 'and viewBox; use system fonts (Segoe UI, sans-serif) and embedded shapes only. '
      + 'No scripts, external images, links, or event handlers are accepted. '
      + 'The PNG is written to <workspace>/.dsh/generated/ and can be shown with read_image.',
    parameters: {
      type: 'object',
      properties: {
        svg: {
          type: 'string',
          description: 'Complete SVG document as a string, including width/height/viewBox and a background if needed.',
        },
        name: {
          type: 'string',
          description: 'Optional output base name (letters, digits, dot, dash, underscore); .png is added automatically.',
        },
        scale: {
          type: 'number',
          description: `Optional raster scale from 1 to ${MAX_SCALE}; 1 keeps the SVG dimensions.`,
        },
      },
      required: ['svg'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace-relative path to the PNG.' },
          absolutePath: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          bytes: { type: 'integer' },
        },
        required: ['path', 'absolutePath', 'width', 'height', 'bytes'],
        additionalProperties: false,
      },
      render(args, value) {
        const info = value !== null && typeof value === 'object' ? value : {};
        const size = typeof info.width === 'number' && typeof info.height === 'number'
          ? `${info.width}×${info.height}`
          : 'unknown size';
        return [{
          type: 'text',
          text: `PNG saved: ${String(info.path ?? '?')} (${size}, ${String(info.bytes ?? '?')} bytes)`,
        }];
      },
    },
    timeoutMs: 20000,
    async execute(args, exec) {
      const input = args !== null && typeof args === 'object' ? args : null;
      if (input === null || typeof input.svg !== 'string') {
        throw new Error('svg must be a non-empty string');
      }
      const svg = sanitizeSvg(input.svg);
      const rawScale = Number(input.scale);
      const scale = Number.isFinite(rawScale)
        ? Math.min(MAX_SCALE, Math.max(1, rawScale))
        : 1;

      const { Resvg } = await import('@resvg/resvg-js');
      const renderer = new Resvg(svg, {
        fitTo: scale === 1 ? { mode: 'original' } : { mode: 'zoom', value: scale },
        font: { loadSystemFonts: true, defaultFontFamily: 'Segoe UI' },
        background: 'transparent',
      });
      const image = renderer.render();
      const png = image.asPng();

      let baseDir;
      try {
        baseDir = exec.agent !== undefined
          ? await ctx.workingDirectory.ensure(exec.agent, exec.signal)
          : ctx.workingDirectory.defaultDirectory;
      } catch {
        baseDir = ctx.workingDirectory.defaultDirectory;
      }
      const dir = path.join(baseDir, '.dsh', 'generated');
      mkdirSync(dir, { recursive: true });

      const base = safeBaseName(input.name);
      let file = path.join(dir, `${base}.png`);
      for (let counter = 2; existsSync(file); counter += 1) {
        file = path.join(dir, `${base}-${counter}.png`);
      }
      writeFileSync(file, png);

      const relative = path.relative(baseDir, file).split(path.sep).join('/');
      return {
        path: relative,
        absolutePath: file,
        width: image.width,
        height: image.height,
        bytes: png.length,
      };
    },
  });
  ctx.effect(() => disposeRender, 'mode-switch: render_diagram tool');
}
