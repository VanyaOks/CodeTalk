# CodeTalk for DSH

Two icon-only buttons in the composer tool row switch how the agent should work:

- **Code** — writing and changing code is allowed.
- **Discussion** — reasoning and conversation only: no code writing, no file
  changes, no shell commands that mutate the project.

The mode is **per chat/session**: each conversation remembers its own choice and
stays in that mode for every following request until you click the other button.
Switching to another chat does not change the mode of this one.

## What happens in each mode

- **Code mode**: the normal behaviour; the agent may edit files and run commands.
- **Discussion mode**:
  - a system-prompt section tells the model to discuss instead of writing code;
  - a tool guard **blocks** `write`, `edit`, `apply_patch`, `pwsh`, `bash`,
    `terminal`, `run_code`, `notebook_edit`, `subagent`, `workflow`,
    `computer_use`, and `plugin_manager` before execution.
  - Reading, searching, and web tools remain available.
  - **Visuals are allowed**: the `render_diagram` tool renders SVG mockups and
    diagrams into PNG files under `<workspace>/.dsh/generated/` without touching
    project code. Scripts, external URLs, event handlers, and `foreignObject` are
    rejected before rasterization.

The plugin also tells the model to **prefer a real PNG over ASCII/Unicode
diagrams** for layouts, screens, and mockups — in both modes. ASCII art is only
used when the user explicitly asks for it or `render_diagram` is unavailable.

If you ask for code while Discussion is active, the agent should remind you to
switch to Code first.

## Storage

The mode is stored per session id in `~/.dsh/mode-switch.json` (or under
`DSH_HOME`) and read when that chat's prompt is assembled, so a reload or restart
keeps each conversation's own mode.

## UI

Two icon buttons without text, with tooltips: `</>` for Code and a speech bubble
for Discussion. The active one is filled with the accent colour. The mode is not
a security boundary — it is a workflow guard for the agent, controlled by you.

## Installation

The repository is the finished bundle — there is no build step.

1. Open the DSH Web UI → **Settings → Plugins**.
2. Install a bundle from the URL `https://github.com/VanyaOks/CodeTalk`.
3. Refresh the page; the two buttons appear in the composer tool row.
