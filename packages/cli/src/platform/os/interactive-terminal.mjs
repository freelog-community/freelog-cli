import { PassThrough } from 'node:stream';

/**
 * Restore Windows readline editing when a real console inherits TERM=dumb.
 * Inquirer already requires terminal control; Node otherwise appends Backspace
 * to the answer instead of editing it. Keep platform handling in this boundary.
 * Only this process environment (and subsequent children) changes, never the
 * persistent shell/user configuration. Remove when supported Node/Inquirer no
 * longer needs this adjustment, with both Backspace encodings verified.
 */
export function prepareInteractiveTerminal({
  platform = process.platform,
  input = process.stdin,
  output = process.stdout,
  env = process.env,
} = {}) {
  if (platform === 'win32' && input.isTTY && output.isTTY && env.TERM === 'dumb') {
    delete env.TERM;
  }
}

/**
 * Own the Windows console input lifecycle while Inquirer owns its bridge.
 * Closing readline directly on stdin can leave a native read pending after
 * Ctrl+C. Stop reading before restoring cooked mode so Node can exit naturally.
 */
export async function withTerminalInput(question, { platform = process.platform, input = process.stdin } = {}) {
  if (platform !== 'win32' || !input.isTTY) return question(undefined);
  const bridge = new PassThrough();
  const raw = input.isRaw;
  const flowing = input.readableFlowing === true;
  try {
    input.setRawMode(true);
    input.pipe(bridge);
    return await question(bridge);
  } finally {
    input.unpipe(bridge);
    if (flowing) input.resume();
    else input.pause();
    bridge.destroy();
    // Let the paused read stop before changing console mode (no timed delay).
    await new Promise((resolve) => setImmediate(resolve));
    input.setRawMode(raw);
  }
}
