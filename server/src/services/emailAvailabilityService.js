import { EncodedBloomFilter } from '../lib/encodedBloomFilter.js';
import { MemberInvitation } from '../models/MemberInvitation.js';
import { User } from '../models/User.js';

const BASE_CAPACITY = 100_000;
let emailFilter;
let initialization;
let encodedSnapshot;

export function initializeEmailAvailabilityFilter() {
  if (!initialization) {
    initialization = (async () => {
      const [users, invitations] = await Promise.all([
        User.find().select('email').lean(),
        MemberInvitation.find({
          status: 'pending',
          expiresAt: { $gt: new Date() },
        }).select('email').lean(),
      ]);
      const emails = new Set([
        ...users.map((user) => user.email),
        ...invitations.map((invitation) => invitation.email),
      ]);
      emailFilter = new EncodedBloomFilter({
        capacity: Math.max(BASE_CAPACITY, emails.size * 2),
      });
      for (const email of emails) emailFilter.add(email);
      encodedSnapshot = emailFilter.encode();
      emailFilter = EncodedBloomFilter.decode(encodedSnapshot);
    })().catch((error) => {
      initialization = undefined;
      throw error;
    });
  }
  return initialization;
}

export async function addEmailToAvailabilityFilter(email) {
  if (initialization) await initialization;
  if (!emailFilter) return;
  emailFilter.add(email);
  encodedSnapshot = emailFilter.encode();
}

export async function isEmailAvailable(email) {
  await initializeEmailAvailabilityFilter();
  if (!emailFilter.mightContain(email)) return true;

  const [user, invitation] = await Promise.all([
    User.exists({ email }),
    MemberInvitation.exists({
      email,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }),
  ]);
  return !user && !invitation;
}
