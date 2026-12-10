# CodeTalk for DSH

Two icon-only buttons in the composer tool row switch how the agent should work:

- **Code** — writing and changing code is allowed.
- **Discussion** — reasoning and conversation only: no code writing, no file
  changes, no shell commands that mutate the project.

The mode is **profile-wide** and stays active for every following request until
you click the other button. It is not a per-message toggle, and it survives page
reloads and app restarts.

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

If you ask for code while Discussion is active, the agent should remind you to
switch to Code first.

## Storage

The mode is stored in `~/.dsh/mode-switch.json` (or under `DSH_HOME`) and read on
every model assembly, so all sessions share the same state.

## UI

Two icon buttons without text, with tooltips: `</>` for Code and a speech bubble
for Discussion. The active one is filled with the accent colour. The mode is not
a security boundary — it is a workflow guard for the agent, controlled by you.

## Installation

The repository is the finished bundle — there is no build step.

1. Open the DSH Web UI → **Settings → Plugins**.
2. Install a bundle from the URL `https://github.com/VanyaOks/CodeTalk`.
3. Refresh the page; the two buttons appear in the composer tool row.
