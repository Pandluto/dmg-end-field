import { webDatabase } from '../database/webDatabase';
import { flushPersistentStorage } from '../storage/persistentStorage';

export async function downloadBrowserBackup() {
  await flushPersistentStorage();
  const bytes = await webDatabase.exportFile();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const url = URL.createObjectURL(new Blob([copy], { type: 'application/vnd.sqlite3' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `dmg-web-lts-backup-${new Date().toISOString().slice(0, 10)}.sqlite3`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
