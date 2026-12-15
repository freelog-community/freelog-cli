/** Keep the existing node-pty Windows ConPTY DLL choice in the shared OS boundary. */
export function ptyPlatformOptions(platform = process.platform) {
  return platform === 'win32' ? { useConptyDll: true } : {};
}
