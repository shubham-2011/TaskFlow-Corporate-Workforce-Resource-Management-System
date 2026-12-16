import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export async function logApiError(entry) {
  const filePath = process.env.TASKFLOW_LOG_FILE
    ? resolve(process.env.TASKFLOW_LOG_FILE)
    : resolve(process.cwd(), 'logs', 'api.log');
  const directory = dirname(filePath);

  await mkdir(directory, { recursive: true });
  await appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
}
