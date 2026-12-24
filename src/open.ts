import { spawn } from 'node:child_process';

/** The command that opens a URL in the default browser on each platform. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]];
  return ['xdg-open', [url]];
}

/** Opens a URL in the default browser. Does nothing if no browser can be started. */
export function openBrowser(url: string): void {
  const [command, args] = openCommand(url);
  // Detached, so Ctrl+C stops the server without closing a browser this started.
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.once('error', () => {});
  child.unref();
}
