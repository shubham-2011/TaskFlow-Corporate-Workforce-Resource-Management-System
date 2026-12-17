import { withTransaction } from '../lib/withTransaction.js';
import { Notification } from '../models/Notification.js';
import { NotificationOutbox } from '../models/NotificationOutbox.js';

export async function enqueueNotifications({
  session,
  workspaceId,
  recipientIds,
  sourceEventId,
  type,
  resourceType,
  resourceId,
  title,
  message,
}) {
  const recipients = [...new Set(recipientIds.map((id) => String(id)))];
  if (!recipients.length) return;
  await NotificationOutbox.insertMany(
    recipients.map((recipientId) => ({
      workspaceId,
      recipientId,
      sourceEventId,
      type,
      resourceType,
      resourceId,
      title,
      message,
    })),
    { session, ordered: true },
  );
}

export async function processNotificationOutbox({ batchSize = 25, now = new Date() } = {}) {
  let processed = 0;
  for (let index = 0; index < batchSize; index += 1) {
    const message = await NotificationOutbox.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', availableAt: { $lte: now } },
          { status: 'processing', leaseUntil: { $lte: now } },
        ],
      },
      {
        $set: { status: 'processing', leaseUntil: new Date(now.getTime() + 60_000) },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1, _id: 1 }, returnDocument: 'after' },
    );
    if (!message) break;

    try {
      await withTransaction(async (session) => {
        const alreadyDelivered = await Notification.exists({
          workspaceId: message.workspaceId,
          recipientId: message.recipientId,
          outboxId: message._id,
        }).session(session);
        if (!alreadyDelivered) {
          await Notification.create(
            [{
              workspaceId: message.workspaceId,
              recipientId: message.recipientId,
              outboxId: message._id,
              type: message.type,
              resourceType: message.resourceType,
              resourceId: message.resourceId,
              title: message.title,
              message: message.message,
            }],
            { session },
          );
        }
        const completed = await NotificationOutbox.findOneAndUpdate(
          { _id: message._id, status: 'processing' },
          {
            $set: { status: 'delivered', deliveredAt: new Date(), leaseUntil: null },
            $unset: { lastErrorCode: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!completed) throw new Error('Outbox claim was lost before delivery completed');
      });
      processed += 1;
    } catch (error) {
      const delayMs = Math.min(60_000 * (2 ** Math.min(message.attempts, 6)), 3_600_000);
      const errorCode = typeof error.code === 'string' ? error.code.slice(0, 80) : 'DELIVERY_FAILED';
      await NotificationOutbox.updateOne(
        { _id: message._id, status: 'processing' },
        {
          $set: {
            status: 'pending',
            availableAt: new Date(now.getTime() + delayMs),
            leaseUntil: null,
            lastErrorCode: errorCode,
          },
        },
      );
      console.error('Notification outbox delivery failed', {
        outboxId: message._id.toString(),
        errorCode,
      });
      processed += 1;
    }
  }
  return processed;
}

let workerTimer;
let workerRunning = false;
let workerPromise;

export function startNotificationWorker() {
  if (workerTimer) return;
  workerTimer = setInterval(async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      workerPromise = processNotificationOutbox();
      await workerPromise;
    } catch (error) {
      console.error('Notification outbox worker failed', {
        errorCode: typeof error.code === 'string' ? error.code : 'WORKER_FAILED',
      });
    } finally {
      workerRunning = false;
      workerPromise = undefined;
    }
  }, 1000);
  workerTimer.unref();
}

export async function stopNotificationWorker() {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = undefined;
  if (workerPromise) await workerPromise;
}
