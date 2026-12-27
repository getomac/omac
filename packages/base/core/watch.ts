// omac — a folder followed for its changes (#1844): a watch that could not start or that stops (the folder removed, no
// inotify watch left) is said once in the server's log, never dropped in silence nor left to crash the server.

import fs from 'node:fs';

export function watchFolder(folder: string, name: string, changed: (file: string) => void): fs.FSWatcher | null {
  try {
    const watcher = fs.watch(folder, (_event, file) => changed(String(file ?? '')));
    let stopped = false;
    watcher.on('error', (error) => {
      if (stopped) return;
      stopped = true;
      console.error(`omac serve: the ${name} watch stopped: ${error.message}`);
      watcher.close();
    });
    watcher.unref();
    return watcher;
  } catch (error) {
    console.error(`omac serve: the ${name} watch could not start: ${(error as Error).message}`);
    return null;
  }
}
