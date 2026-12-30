// Cross-platform process-tree termination for spawned child workers (uv python stubs, browsers, etc.).
import { spawn } from 'node:child_process';

/**
 * Terminate a spawned child process and any descendants it created.
 * On Windows, venv launcher stubs (uv) spawn a child python.exe, so plain child.kill()
 * leaves the real worker alive; taskkill /F /T kills the entire tree.
 */
export function killProcessTree(proc) {
  if (!proc || proc.pid == null) return false;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/F', '/T', '/PID', String(proc.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try {
          proc.kill();
        } catch {}
      });
      killer.unref?.();
    } else {
      try {
        process.kill(-proc.pid, 'SIGTERM');
      } catch {
        proc.kill('SIGTERM');
      }
    }
    return true;
  } catch {
    return false;
  }
}
