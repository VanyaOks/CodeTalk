/**
 * Browser half of the interaction-mode bundle.
 *
 * Adds two icon-only buttons to the composer tool row: Code and Discussion.
 * The active mode is stored by the Host half per session (chat), so switching
 * conversations keeps each chat's own choice.
 */

window.__ModuleLoader__.load({
  id: 'dsh-mode-switch',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NAMESPACE = 'modeSwitch';
    const ROUTE = '/mode-switch';
    const POLL_MS = 15000;

    const RU = {
      groupLabel: 'Режим взаимодействия',
      codeModeTitle: 'Режим кода — писать код разрешено',
      discussModeTitle: 'Режим обсуждения — писать код запрещено, только рассуждаем',
      codeModeLabel: 'Код',
      discussModeLabel: 'Обсуждение',
    };

    const EN = {
      groupLabel: 'Interaction mode',
      codeModeTitle: 'Code mode — writing code is allowed',
      discussModeTitle: 'Discussion mode — no code, reasoning only',
      codeModeLabel: 'Code',
      discussModeLabel: 'Discussion',
    };

    const CSS = `
.ms-group{display:inline-flex;align-items:stretch;height:28px;padding:0;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.16));border-radius:8px;background:transparent;overflow:hidden;box-sizing:border-box}
.ms-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;padding:0;border:0;border-radius:0;background:transparent;color:var(--dsw-alias-label-secondary,#9aa1af);cursor:pointer;box-sizing:border-box;transition:background .12s,color .12s}
.ms-btn + .ms-btn{border-left:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.16))}
.ms-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.1));color:var(--dsw-alias-label-primary,#e8eaf0)}
.ms-btn.ms-active{background:var(--dsw-alias-accent,#4d6bfe);color:#fff}
.ms-btn.ms-active:hover{background:var(--dsw-alias-accent-hover,#637ffe);color:#fff}
.ms-btn:focus-visible{outline:2px solid var(--dsw-alias-accent,#4d6bfe);outline-offset:-2px}
`;

    function CodeIcon() {
      return h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M9 7L4 12l5 5' }),
      h('path', { d: 'M15 7l5 5-5 5' }));
    }

    function DiscussionIcon() {
      return h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M20 15a3 3 0 01-3 3H9l-5 3V7a3 3 0 013-3h10a3 3 0 013 3z' }),
      h('path', { d: 'M8 10h8M8 13h5' }));
    }

    function ModeSwitch(props) {
      const t = props.__t;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      const [mode, setMode] = React.useState(null);

      React.useEffect(() => {
        if (sessionId === '') {
          setMode(null);
          return undefined;
        }
        let alive = true;
        setMode(null);
        const load = async () => {
          try {
            const response = await fetch(`${ROUTE}?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
            const payload = await response.json();
            if (alive && payload !== null && typeof payload === 'object'
              && (payload.mode === 'code' || payload.mode === 'discuss')) {
              setMode(payload.mode);
            }
          } catch {
            // The Host half may be restarting; the next poll retries.
          }
        };
        void load();
        const timer = setInterval(() => { void load(); }, POLL_MS);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [sessionId]);

      const choose = async (next) => {
        if (next === mode || sessionId === '') return;
        const previous = mode;
        setMode(next);
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, mode: next }),
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload?.error ?? `HTTP ${response.status}`);
          if (payload !== null && typeof payload === 'object'
            && (payload.mode === 'code' || payload.mode === 'discuss')) {
            setMode(payload.mode);
          }
        } catch {
          if (previous !== null) setMode(previous);
        }
      };

      const button = (id, title, icon) => h('button', {
        type: 'button',
        className: `ms-btn${mode === id ? ' ms-active' : ''}`,
        title,
        'aria-label': title,
        'aria-pressed': mode === id,
        onClick: () => { void choose(id); },
      }, icon);

      return h('div', {
        className: 'ms-group',
        role: 'group',
        'aria-label': t('groupLabel'),
      },
      button('code', t('codeModeTitle'), h(CodeIcon)),
      button('discuss', t('discussModeTitle'), h(DiscussionIcon)));
    }

    const withText = (Component) => {
      const Wrapped = (props) => h(Component, { ...props, __t: t });
      Wrapped.displayName = 'ModeSwitch';
      return Wrapped;
    };

    let t;

    return {
      inject: ['locale', 'slots'],
      apply(ctx) {
        const locale = ctx.locale;
        const effects = [];
        effects.push(locale.register(NAMESPACE, 'ru', RU));
        effects.push(locale.register(NAMESPACE, 'en', EN));
        t = locale.bind(NAMESPACE);

        const style = document.createElement('style');
        style.textContent = CSS;
        document.head.appendChild(style);
        effects.push(() => style.remove());

        const disposeSlot = ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'mode-switch',
          order: 60,
        }, withText(ModeSwitch)));
        effects.push(disposeSlot);

        ctx.effect(() => () => {
          for (const dispose of effects.reverse()) {
            try {
              const result = dispose();
              if (result !== undefined && typeof result.then === 'function') result.catch(() => {});
            } catch {
              // Each remaining disposer still runs.
            }
          }
        }, 'mode-switch: client resources');
      },
    };
  },
});
