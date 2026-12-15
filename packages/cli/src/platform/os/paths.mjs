import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Interpret evidence paths using the producing system, independently of the inspecting host. */
export function pathsForPlatform(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** Name of the real Node executable expected in installation evidence. */
export function nodeExecutableName(platform) {
  return platform === 'win32' ? 'node.exe' : 'node';
}

/** Delegate escaping and UNC authority handling to Node rather than assembling file URLs. */
export function fileUrlForPlatform(file, platform) {
  return pathToFileURL(file, { windows: platform === 'win32' }).href;
}

/** Name of npm's generated command launcher; this function never creates one. */
export function npmLauncherName(command, platform = process.platform) {
  return `${command}${platform === 'win32' ? '.cmd' : ''}`;
}
