import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

let appPromise: ReturnType<typeof createApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = createApp({ serveFrontend: false, serverless: true }).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  const app = await appPromise;
  await new Promise<void>((resolve, reject) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    res.once('error', reject);
    app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  });
}
