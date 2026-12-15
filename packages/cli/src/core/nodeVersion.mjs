/** Node.js minimum shared by CLI startup and installed-package evidence. */
export const MIN_NODE_VERSION = '22.14.0';

export function isSupportedNodeVersion(value) {
  if (typeof value !== 'string') return false;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(value);
  if (!match) return false;
  const actual = match.slice(1).map(Number);
  if (!actual.every(Number.isSafeInteger)) return false;
  const minimum = MIN_NODE_VERSION.split('.').map(Number);
  for (let index = 0; index < minimum.length; index++) {
    if (actual[index] !== minimum[index]) return actual[index] > minimum[index];
  }
  return true;
}
