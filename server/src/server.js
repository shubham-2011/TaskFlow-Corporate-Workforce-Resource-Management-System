import mongoose from 'mongoose';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { initializeEmailAvailabilityFilter } from './services/emailAvailabilityService.js';
import {
  startNotificationWorker,
  stopNotificationWorker,
} from './services/notificationOutboxService.js';

if (!env.MONGODB_URI) {
  throw new Error('MONGODB_URI is required to start the API server');
}

await mongoose.connect(env.MONGODB_URI);
await initializeEmailAvailabilityFilter();
startNotificationWorker();
const server = createApp().listen(env.PORT, () => {
  console.log(`TaskFlow API listening on port ${env.PORT}`);
});

async function shutdown() {
  await stopNotificationWorker();
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
