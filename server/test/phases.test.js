import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.PORT = '4000';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
process.env.CSRF_SECRET = 'test-csrf-secret-at-least-32-characters-long';

const [{ default: mongoose }, { MongoMemoryReplSet }, { default: request }, { createApp }] =
  await Promise.all([
    import('mongoose'),
    import('mongodb-memory-server'),
    import('supertest'),
    import('../src/app.js'),
  ]);
const { AuditEvent } = await import('../src/models/AuditEvent.js');
const { AssetAssignment } = await import('../src/models/AssetAssignment.js');
const { AssetMaintenanceEvent } = await import('../src/models/AssetMaintenanceEvent.js');
const { ApprovalDelegation } = await import('../src/models/ApprovalDelegation.js');
const { IdempotencyRecord } = await import('../src/models/IdempotencyRecord.js');
const { LicenceAssignment } = await import('../src/models/LicenceAssignment.js');
const { LeaveEvent } = await import('../src/models/LeaveEvent.js');
const { LeaveRequest } = await import('../src/models/LeaveRequest.js');
const { Notification } = await import('../src/models/Notification.js');
const { NotificationOutbox } = await import('../src/models/NotificationOutbox.js');
const { PurchaseOrder } = await import('../src/models/PurchaseOrder.js');
const { ResourceRequest } = await import('../src/models/ResourceRequest.js');
const { ResourceRequestEvent } = await import('../src/models/ResourceRequestEvent.js');
const { Task } = await import('../src/models/Task.js');
const { TaskAssignment } = await import('../src/models/TaskAssignment.js');
const { TaskHandover } = await import('../src/models/TaskHandover.js');
const { processNotificationOutbox } = await import('../src/services/notificationOutboxService.js');

const app = createApp();
const origin = process.env.APP_ORIGIN;
let mongo;
const testMongoUri = process.env.TEST_MONGODB_URI;

async function csrfToken(agent) {
  const response = await agent.get('/api/v1/auth/csrf').expect(200);
  return response.body.data.csrfToken;
}

function protectedRequest(agent, method, path, token, body, headers = {}) {
  let req = agent[method](path)
    .set('Origin', origin)
    .set('X-CSRF-Token', token);
  for (const [key, value] of Object.entries(headers)) {
    req = req.set(key, value);
  }
  return body !== undefined ? req.send(body) : req;
}

async function setupWorkspaceUsers() {
  const adminAgent = request.agent(app);
  const adminCsrf = await csrfToken(adminAgent);
  const adminReg = await protectedRequest(adminAgent, 'post', '/api/v1/auth/register', adminCsrf, {
    name: 'Admin User',
    email: 'admin@example.com',
    password: 'a long test passphrase',
    workspaceName: 'Phase Ops',
  }).expect(201);
  const workspaceId = adminReg.body.data.workspace.id;
  const adminId = adminReg.body.data.user.id;

  async function registerAndAddMember({ name, email, role, managerId }) {
    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    const reg = await protectedRequest(agent, 'post', '/api/v1/auth/register', csrf, {
      name,
      email,
      password: 'a long test passphrase',
    }).expect(201);
    const userId = reg.body.data.user.id;
    await protectedRequest(
      adminAgent,
      'post',
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email, role, ...(managerId ? { managerId } : {}) },
    ).expect(201);
    return { agent, csrf, userId };
  }

  const manager = await registerAndAddMember({
    name: 'Manager One',
    email: 'manager@example.com',
    role: 'manager',
  });
  const managerB = await registerAndAddMember({
    name: 'Manager Two',
    email: 'manager-two@example.com',
    role: 'manager',
  });
  const empA = await registerAndAddMember({
    name: 'Employee A',
    email: 'empa@example.com',
    role: 'employee',
    managerId: manager.userId,
  });
  const empB = await registerAndAddMember({
    name: 'Employee B',
    email: 'empb@example.com',
    role: 'employee',
    managerId: manager.userId,
  });
  const itAdmin = await registerAndAddMember({
    name: 'IT Admin',
    email: 'it@example.com',
    role: 'it_admin',
  });
  const finance = await registerAndAddMember({
    name: 'Finance User',
    email: 'finance@example.com',
    role: 'finance',
  });
  const procurement = await registerAndAddMember({
    name: 'Procurement User',
    email: 'procurement@example.com',
    role: 'procurement',
  });

  return {
    workspaceId,
    admin: { agent: adminAgent, csrf: adminCsrf, userId: adminId },
    manager,
    managerB,
    empA,
    empB,
    itAdmin,
    finance,
    procurement,
  };
}

before(async () => {
  if (testMongoUri) {
    await mongoose.connect(testMongoUri);
  } else {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    await mongoose.connect(mongo.getUri());
  }
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});

afterEach(async () => {
  await Promise.all(
    Object.values(mongoose.connection.collections).map((collection) =>
      collection.deleteMany({}),
    ),
  );
});

after(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (mongo) {
    await mongo.stop();
  }
});

describe('Phase 3: assignment history, completion timestamps, and handovers', () => {
  it('records append-only assignment periods, enforces single active owner, and tracks completedAt transitions', async () => {
    const { workspaceId, admin, manager, empA, empB } = await setupWorkspaceUsers();

    const projectRes = await protectedRequest(
      admin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/projects`,
      admin.csrf,
      { name: 'Phase 3 Project', memberIds: [empA.userId, empB.userId, manager.userId] },
    ).expect(201);
    const projectId = projectRes.body.data._id;

    const createRes = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/tasks`,
      empA.csrf,
      {
        title: 'Build handover flow',
        projectId,
        priority: 'high',
        assigneeId: empA.userId,
      },
    ).expect(201);
    const task = createRes.body.data;
    assert.equal(task.completedAt, null);

    const assignRes = await protectedRequest(
      manager.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/tasks/${task._id}/assignee`,
      manager.csrf,
      {
        assigneeId: empB.userId,
        reason: 'Leave coverage',
        handover: {
          completedWork: 'Schema drafted',
          pendingWork: 'Complete API tests',
          blockers: 'None',
          nextAction: 'Run integration suite',
          riskLevel: 'high',
        },
      },
      { 'If-Match': createRes.headers.etag },
    ).expect(200);
    assert.equal(assignRes.body.data.assigneeId, empB.userId);
    assert.equal(assignRes.body.data.status, 'todo');

    const activeCount = await TaskAssignment.countDocuments({
      workspaceId,
      taskId: task._id,
      status: 'active',
    });
    assert.equal(activeCount, 1);

    const assignmentsRes = await empB.agent
      .get(`/api/v1/workspaces/${workspaceId}/tasks/${task._id}/assignments`)
      .expect(200);
    assert.equal(assignmentsRes.body.data.length, 2);
    assert.equal(assignmentsRes.body.data[0].status, 'active');
    assert.equal(assignmentsRes.body.data[0].priorAssigneeId, empA.userId);
    assert.equal(assignmentsRes.body.data[0].assigneeId, empB.userId);
    assert.equal(assignmentsRes.body.data[0].reason, 'Leave coverage');
    assert.ok(assignmentsRes.body.data[0].handoverId);
    assert.equal(assignmentsRes.body.data[1].status, 'ended');
    assert.ok(assignmentsRes.body.data[1].endedAt);

    // Employee B completes task -> sets completedAt & completedBy; reopening clears them
    const completeRes = await protectedRequest(
      empB.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/tasks/${task._id}/status`,
      empB.csrf,
      { status: 'completed' },
      { 'If-Match': assignRes.headers.etag },
    ).expect(200);
    assert.ok(completeRes.body.data.completedAt);
    assert.equal(completeRes.body.data.completedBy, empB.userId);

    const reopenRes = await protectedRequest(
      empB.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/tasks/${task._id}/status`,
      empB.csrf,
      { status: 'in_progress' },
      { 'If-Match': completeRes.headers.etag },
    ).expect(200);
    assert.equal(reopenRes.body.data.completedAt, null);
    assert.equal(reopenRes.body.data.completedBy, null);

    // Handover clarification & acceptance with ETag concurrency
    const handoversRes = await empB.agent
      .get(`/api/v1/workspaces/${workspaceId}/tasks/${task._id}/handovers`)
      .expect(200);
    const handover = handoversRes.body.data[0];
    assert.equal(handover.status, 'pending');

    // Outgoing assignee (empA) cannot accept handover on behalf of empB
    await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/handovers/${handover._id}/accept`,
      empA.csrf,
      {},
      { 'If-Match': `"handover-${handover._id}-v${handover.version}"` },
    ).expect(403);

    const clarifyRes = await protectedRequest(
      empB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/handovers/${handover._id}/clarifications`,
      empB.csrf,
      { note: 'Which endpoint needs tests first?' },
      { 'If-Match': `"handover-${handover._id}-v${handover.version}"` },
    ).expect(200);
    assert.equal(clarifyRes.body.data.status, 'clarification_requested');

    // Stale ETag rejected
    await protectedRequest(
      empB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/handovers/${handover._id}/accept`,
      empB.csrf,
      {},
      { 'If-Match': `"handover-${handover._id}-v${handover.version}"` },
    ).expect(409);

    const acceptRes = await protectedRequest(
      empB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/handovers/${handover._id}/accept`,
      empB.csrf,
      {},
      { 'If-Match': clarifyRes.headers.etag },
    ).expect(200);
    assert.equal(acceptRes.body.data.status, 'accepted');
    assert.equal(acceptRes.body.data.acknowledgedBy, empB.userId);

    const handoverPath = `/api/v1/workspaces/${workspaceId}/tasks/${task._id}/handovers`;
    const handoverDetails = {
      pendingWork: 'Finish the remaining test coverage',
      nextAction: 'Add the integration test',
    };
    await protectedRequest(
      manager.agent,
      'post',
      handoverPath,
      manager.csrf,
      handoverDetails,
    ).expect(400);
    await protectedRequest(
      manager.agent,
      'post',
      handoverPath,
      manager.csrf,
      { ...handoverDetails, toUserId: empB.userId },
    ).expect(400);
    const replacementHandover = await protectedRequest(
      manager.agent,
      'post',
      handoverPath,
      manager.csrf,
      { ...handoverDetails, toUserId: empA.userId },
    ).expect(201);
    assert.equal(replacementHandover.body.data.fromUserId, empB.userId);
    assert.equal(replacementHandover.body.data.toUserId, empA.userId);

    // Partial unique index prevents two active assignments on the same task
    await assert.rejects(
      TaskAssignment.create({
        workspaceId,
        taskId: task._id,
        priorAssigneeId: empB.userId,
        assigneeId: empA.userId,
        assignedBy: admin.userId,
        taskVersion: 99,
        status: 'active',
      }),
    );
    assert.equal(await TaskHandover.countDocuments({ workspaceId, taskId: task._id }), 2);
    assert.equal(await Task.countDocuments({ workspaceId }), 1);
  });
});

describe('Phase 4: contextual performance reporting', () => {
  it('enforces role-scoped access, audits admin reads, attributes completions by completedBy, and excludes legacy missing timestamps', async () => {
    const { workspaceId, admin, manager, empA, empB } = await setupWorkspaceUsers();

    const projectRes = await protectedRequest(
      admin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/projects`,
      admin.csrf,
      { name: 'Perf Project', memberIds: [empA.userId, empB.userId, manager.userId] },
    ).expect(201);
    const projectId = projectRes.body.data._id;

    const tomorrow = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const taskRes = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/tasks`,
      empA.csrf,
      { title: 'Reassigned delivery', projectId, assigneeId: empA.userId, dueDate: `${tomorrow}T00:00:00.000Z` },
    ).expect(201);

    const assignRes = await protectedRequest(
      manager.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/tasks/${taskRes.body.data._id}/assignee`,
      manager.csrf,
      { assigneeId: empB.userId, reason: 'Load balance' },
      { 'If-Match': taskRes.headers.etag },
    ).expect(200);

    await protectedRequest(
      empB.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/tasks/${taskRes.body.data._id}/status`,
      empB.csrf,
      { status: 'completed' },
      { 'If-Match': assignRes.headers.etag },
    ).expect(200);

    // Pre-rollout legacy task with status completed but completedAt=null
    await Task.create({
      workspaceId,
      projectId,
      title: 'Legacy completed',
      status: 'completed',
      assigneeId: empA.userId,
      createdBy: admin.userId,
      completedAt: null,
    });

    // Employee A cannot view Employee B's indicators
    await empA.agent
      .get(`/api/v1/workspaces/${workspaceId}/performance?memberId=${empB.userId}`)
      .expect(403);

    // Manager can view direct report B; completion is attributed to B with numerator/denominator
    const mgrRes = await manager.agent
      .get(`/api/v1/workspaces/${workspaceId}/performance?memberId=${empB.userId}`)
      .expect(200);
    assert.equal(mgrRes.body.data.length, 1);
    assert.equal(mgrRes.body.data[0].period.completedTasks, 1);
    assert.equal(mgrRes.body.data[0].period.onTimeCompletion.numerator, 1);
    assert.equal(mgrRes.body.data[0].period.onTimeCompletion.denominator, 1);
    assert.equal(mgrRes.body.data[0].period.reassignedInCount, 1);
    assert.ok(mgrRes.body.limitations.length >= 2);

    // Employee A sees legacy completed excluded from onTimeCompletion and 1 reassignedOut
    const empARes = await empA.agent
      .get(`/api/v1/workspaces/${workspaceId}/performance`)
      .expect(200);
    assert.equal(empARes.body.data[0].period.completedTasks, 0);
    assert.equal(empARes.body.data[0].period.legacyCompletedWithoutTimestamp, 1);
    assert.equal(empARes.body.data[0].period.reassignedOutCount, 1);

    // Admin read creates an audit event
    await admin.agent
      .get(`/api/v1/workspaces/${workspaceId}/performance?memberId=${empB.userId}`)
      .expect(200);
    const audit = await AuditEvent.findOne({
      workspaceId,
      actorId: admin.userId,
      action: 'performance.indicators_read',
    });
    assert.ok(audit);
  });
});

describe('Phase 5: capacity-aware planning', () => {
  it('computes schedule/holiday/leave availability, handles missing data, and enriches leave-impact factors', async () => {
    const { workspaceId, admin, manager, empA, empB } = await setupWorkspaceUsers();

    // Without schedules/estimates, workload returns insufficient_data
    const initialWorkload = await manager.agent
      .get(`/api/v1/workspaces/${workspaceId}/workload/team`)
      .expect(200);
    assert.ok(initialWorkload.body.data.every((item) => item.dataStatus === 'insufficient_data'));

    // Configure default Mon-Fri 8h/day schedule
    await protectedRequest(
      admin.agent,
      'put',
      `/api/v1/workspaces/${workspaceId}/capacity/schedules`,
      admin.csrf,
      { workingDays: [1, 2, 3, 4, 5], hoursPerDay: 8 },
    ).expect(200);

    // Zero available hours edge case (0h/day schedule for empA -> insufficient_data)
    await protectedRequest(
      admin.agent,
      'put',
      `/api/v1/workspaces/${workspaceId}/capacity/schedules`,
      admin.csrf,
      { userId: empA.userId, workingDays: [1, 2, 3, 4, 5], hoursPerDay: 0 },
    ).expect(200);

    const zeroScheduleWorkload = await empA.agent
      .get(`/api/v1/workspaces/${workspaceId}/workload/team`)
      .expect(200);
    assert.equal(zeroScheduleWorkload.body.data[0].availableHours, 0);
    assert.equal(zeroScheduleWorkload.body.data[0].dataStatus, 'insufficient_data');

    // Add skills for empB and project + task with estimate & requiredSkills
    await protectedRequest(
      manager.agent,
      'put',
      `/api/v1/workspaces/${workspaceId}/capacity/skills/${empB.userId}`,
      manager.csrf,
      { skills: [{ name: 'nodejs', level: 5, verified: true }] },
    ).expect(200);

    const projectRes = await protectedRequest(
      admin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/projects`,
      admin.csrf,
      { name: 'Capacity Project', memberIds: [empA.userId, empB.userId, manager.userId] },
    ).expect(201);

    const dayOffset = (offset) => {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    };

    // Find next Monday-based 5-day leave window so availableHours > 0
    const start = dayOffset(7);
    const end = dayOffset(14);
    await protectedRequest(
      admin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/capacity/holidays`,
      admin.csrf,
      { date: dayOffset(8), name: 'Workspace Holiday' },
    ).expect(201);

    await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/tasks`,
      empA.csrf,
      {
        title: 'API Migration',
        projectId: projectRes.body.data._id,
        assigneeId: empA.userId,
        dueDate: dayOffset(10),
        estimateHours: 8,
        remainingEstimateHours: 8,
        requiredSkills: ['nodejs'],
      },
    ).expect(201);

    const leaveDraft = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      empA.csrf,
      { leaveType: 'annual', startDate: start, endDate: end },
    ).expect(201);
    await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/submit`,
      empA.csrf,
      {},
      { 'If-Match': leaveDraft.headers.etag },
    ).expect(200);

    const impactRes = await manager.agent
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/impact`)
      .expect(200);
    const candidate = impactRes.body.data.tasks[0].eligibleCandidates.find(
      (item) => item.userId === empB.userId,
    );
    assert.ok(candidate);
    assert.equal(candidate.capacityFactors.mode, 'capacity_aware');
    assert.equal(candidate.capacityFactors.dataStatus, 'sufficient');
    assert.equal(candidate.capacityFactors.skillMatch, 100);
    assert.ok(candidate.capacityFactors.availableHours > 0);
  });
});

describe('Phase 6: tracked inventory and procurement', () => {
  it('prevents concurrent asset/seat over-allocation and preserves maintenance/assignment history', async () => {
    const { workspaceId, itAdmin, empA, empB } = await setupWorkspaceUsers();
    const assetResponse = await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resources`,
      itAdmin.csrf,
      { assetTag: 'LAP-001', name: 'Laptop 1' },
    ).expect(201);
    const asset = assetResponse.body.data;
    const assetIfMatch = assetResponse.headers.etag;

    const allocations = await Promise.all([
      protectedRequest(
        itAdmin.agent,
        'post',
        `/api/v1/workspaces/${workspaceId}/resources/${asset._id}/assignments`,
        itAdmin.csrf,
        { assigneeId: empA.userId },
        { 'If-Match': assetIfMatch },
      ),
      protectedRequest(
        itAdmin.agent,
        'post',
        `/api/v1/workspaces/${workspaceId}/resources/${asset._id}/assignments`,
        itAdmin.csrf,
        { assigneeId: empB.userId },
        { 'If-Match': assetIfMatch },
      ),
    ]);
    assert.deepEqual(allocations.map((response) => response.status).sort(), [201, 409]);
    const winningAllocation = allocations.find((response) => response.status === 201);
    const assignmentId = winningAllocation.body.data.assignment._id;
    assert.equal(
      await AssetAssignment.countDocuments({ workspaceId, assetId: asset._id, returnedAt: null }),
      1,
    );

    const returnResponse = await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/assignments/${assignmentId}/returns`,
      itAdmin.csrf,
      { nextStatus: 'maintenance', returnCondition: 'Battery replacement needed' },
    ).expect(200);
    const returnedAsset = returnResponse.body.data.asset;
    const maintenanceComplete = await protectedRequest(
      itAdmin.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/resources/${asset._id}`,
      itAdmin.csrf,
      { status: 'available', maintenanceNote: 'Battery replaced' },
      { 'If-Match': `"asset-${asset._id}-v${returnedAsset.version}"` },
    ).expect(200);
    await protectedRequest(
      itAdmin.agent,
      'patch',
      `/api/v1/workspaces/${workspaceId}/resources/${asset._id}`,
      itAdmin.csrf,
      { status: 'maintenance', maintenanceNote: 'Annual inspection' },
      { 'If-Match': maintenanceComplete.headers.etag },
    ).expect(200);
    const listedAssets = await itAdmin.agent
      .get(`/api/v1/workspaces/${workspaceId}/resources`)
      .expect(200);
    const listedAsset = listedAssets.body.data.find((item) => item._id === asset._id);
    assert.equal(listedAsset.maintenanceHistory.length, 3);
    assert.equal(listedAsset.maintenanceHistory[0].toStatus, 'maintenance');
    assert.equal(listedAsset.maintenanceHistory[1].toStatus, 'available');
    assert.equal(listedAsset.maintenanceHistory[2].fromStatus, 'assigned');
    assert.equal(await AssetMaintenanceEvent.countDocuments({ workspaceId, assetId: asset._id }), 3);

    const licenceResponse = await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/licences`,
      itAdmin.csrf,
      { name: 'Editor Pro', vendor: 'Example Vendor', totalSeats: 1 },
    ).expect(201);
    const licence = licenceResponse.body.data;
    const seatAllocations = await Promise.all([
      protectedRequest(
        itAdmin.agent,
        'post',
        `/api/v1/workspaces/${workspaceId}/licences/${licence._id}/assignments`,
        itAdmin.csrf,
        { assigneeId: empA.userId },
        { 'If-Match': licenceResponse.headers.etag },
      ),
      protectedRequest(
        itAdmin.agent,
        'post',
        `/api/v1/workspaces/${workspaceId}/licences/${licence._id}/assignments`,
        itAdmin.csrf,
        { assigneeId: empB.userId },
        { 'If-Match': licenceResponse.headers.etag },
      ),
    ]);
    assert.deepEqual(seatAllocations.map((response) => response.status).sort(), [201, 409]);
    const winningSeat = seatAllocations.find((response) => response.status === 201);
    const seatHolder = winningSeat.body.data.assignment.assigneeId === empA.userId ? empA : empB;
    const otherEmployee = seatHolder === empA ? empB : empA;
    const holderLicences = await seatHolder.agent
      .get(`/api/v1/workspaces/${workspaceId}/licences`)
      .expect(200);
    const otherLicences = await otherEmployee.agent
      .get(`/api/v1/workspaces/${workspaceId}/licences`)
      .expect(200);
    assert.equal(holderLicences.body.data.length, 1);
    assert.equal(otherLicences.body.data.length, 0);
    await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/licence-assignments/${winningSeat.body.data.assignment._id}/revocations`,
      itAdmin.csrf,
      {},
    ).expect(200);
    const listedLicences = await itAdmin.agent
      .get(`/api/v1/workspaces/${workspaceId}/licences`)
      .expect(200);
    assert.equal(listedLicences.body.data.find((item) => item._id === licence._id).availableSeats, 1);
    assert.equal(
      await LicenceAssignment.countDocuments({ workspaceId, licenceId: licence._id, revokedAt: null }),
      0,
    );
  });

  it('keeps finance review, ordering, receipt, and fulfilment as separate audited transitions', async () => {
    const { workspaceId, empA, manager, itAdmin, procurement } = await setupWorkspaceUsers();
    const requestResponse = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests`,
      empA.csrf,
      {
        category: 'hardware',
        description: 'Replacement laptop',
        quantity: 1,
        businessJustification: 'Replace a broken work laptop',
        requiresPurchase: true,
      },
    ).expect(201);
    const resourceRequest = requestResponse.body.data;

    const submitted = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/submissions`,
      empA.csrf,
      {},
      { 'If-Match': requestResponse.headers.etag },
    ).expect(200);
    const managerApproved = await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/decisions`,
      manager.csrf,
      { decision: 'approve' },
      { 'If-Match': submitted.headers.etag },
    ).expect(200);
    const itApproved = await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/decisions`,
      itAdmin.csrf,
      { decision: 'approve' },
      { 'If-Match': managerApproved.headers.etag },
    ).expect(200);
    assert.equal(itApproved.body.data.status, 'finance_review');

    const procurementApproved = await protectedRequest(
      procurement.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/decisions`,
      procurement.csrf,
      { decision: 'approve' },
      { 'If-Match': itApproved.headers.etag },
    ).expect(200);
    assert.equal(procurementApproved.body.data.status, 'approved');
    const ordered = await protectedRequest(
      procurement.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/orders`,
      procurement.csrf,
      { vendor: 'Example Vendor', amount: 1250, orderReference: 'PO-001' },
      { 'If-Match': procurementApproved.headers.etag },
    ).expect(200);
    assert.equal(ordered.body.data.status, 'ordered');

    const received = await protectedRequest(
      procurement.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/receipts`,
      procurement.csrf,
      { notes: 'Received in inventory' },
      { 'If-Match': ordered.headers.etag },
    ).expect(200);
    assert.equal(received.body.data.status, 'approved');
    assert.ok(received.body.data.receivedAt);
    await protectedRequest(
      procurement.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/orders`,
      procurement.csrf,
      { vendor: 'Example Vendor', amount: 1250 },
      { 'If-Match': received.headers.etag },
    ).expect(409);

    const fulfilled = await protectedRequest(
      itAdmin.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceRequest._id}/fulfillments`,
      itAdmin.csrf,
      { details: 'Laptop issued to employee' },
      { 'If-Match': received.headers.etag },
    ).expect(200);
    assert.equal(fulfilled.body.data.status, 'fulfilled');
    const recordedActions = await ResourceRequestEvent.find({ workspaceId, requestId: resourceRequest._id })
      .distinct('action');
    assert.deepEqual(
      new Set(recordedActions),
      new Set(['created', 'submitted', 'approved', 'ordered', 'received', 'fulfilled']),
    );
    const purchaseOrders = await PurchaseOrder.find({ workspaceId, requestId: resourceRequest._id }).lean();
    assert.equal(purchaseOrders.length, 1);
    assert.equal(purchaseOrders[0].status, 'received');
  });
});

describe('Phase 7: outbox, idempotency, and approval delegation', () => {
  it('replays keyed commands and retries outbox delivery without exposing request details', async () => {
    const { workspaceId, manager, empA } = await setupWorkspaceUsers();
    const body = {
      category: 'hardware',
      description: 'Development laptop',
      quantity: 1,
      businessJustification: 'Needed for a project workstation',
    };
    const requestPath = `/api/v1/workspaces/${workspaceId}/resource-requests`;
    const created = await protectedRequest(
      empA.agent,
      'post',
      requestPath,
      empA.csrf,
      body,
      { 'Idempotency-Key': 'resource-create-key-001' },
    ).expect(201);
    const replay = await protectedRequest(
      empA.agent,
      'post',
      requestPath,
      empA.csrf,
      body,
      { 'Idempotency-Key': 'resource-create-key-001' },
    ).expect(201);
    assert.equal(replay.headers['idempotency-replayed'], 'true');
    assert.equal(replay.body.data._id, created.body.data._id);
    await protectedRequest(
      empA.agent,
      'post',
      requestPath,
      empA.csrf,
      { ...body, quantity: 2 },
      { 'Idempotency-Key': 'resource-create-key-001' },
    ).expect(409);
    const concurrentBody = {
      ...body,
      description: 'Backup development laptop',
    };
    const concurrentCreates = await Promise.all([
      protectedRequest(
        empA.agent,
        'post',
        requestPath,
        empA.csrf,
        concurrentBody,
        { 'Idempotency-Key': 'resource-race-key-001' },
      ),
      protectedRequest(
        empA.agent,
        'post',
        requestPath,
        empA.csrf,
        concurrentBody,
        { 'Idempotency-Key': 'resource-race-key-001' },
      ),
    ]);
    assert.ok(concurrentCreates.every((response) => [201, 409].includes(response.status)));
    assert.equal(
      new Set(concurrentCreates.filter((response) => response.status === 201)
        .map((response) => response.body.data._id)).size,
      1,
    );
    assert.equal(await ResourceRequest.countDocuments({ workspaceId }), 2);
    assert.equal(await IdempotencyRecord.countDocuments({ workspaceId, status: 'completed' }), 2);

    const submitted = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${created.body.data._id}/submissions`,
      empA.csrf,
      {},
      {
        'If-Match': created.headers.etag,
        'Idempotency-Key': 'resource-submit-key-001',
      },
    ).expect(200);
    assert.equal(submitted.body.data.status, 'manager_review');
    const outboxMessage = await NotificationOutbox.findOne({
      workspaceId,
      recipientId: manager.userId,
    });
    assert.ok(outboxMessage);

    const originalCreate = Notification.create;
    const originalConsoleError = console.error;
    Notification.create = async () => {
      throw new Error('injected delivery failure');
    };
    console.error = () => {};
    try {
      await processNotificationOutbox({ batchSize: 1 });
    } finally {
      Notification.create = originalCreate;
      console.error = originalConsoleError;
    }
    const pending = await NotificationOutbox.findById(outboxMessage._id);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.attempts, 1);
    await NotificationOutbox.updateOne({ _id: pending._id }, { $set: { availableAt: new Date(0) } });
    await processNotificationOutbox({ batchSize: 1 });

    const notifications = await manager.agent
      .get(`/api/v1/workspaces/${workspaceId}/notifications`)
      .expect(200);
    assert.equal(notifications.body.data.length, 1);
    assert.equal(notifications.body.data[0].resourceId, created.body.data._id);
    assert.equal(notifications.body.data[0].message.includes(body.description), false);
    await empA.agent
      .post(`/api/v1/workspaces/${workspaceId}/notifications/${notifications.body.data[0]._id}/read`)
      .set('Origin', origin)
      .set('X-CSRF-Token', empA.csrf)
      .send({})
      .expect(404);
    await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/notifications/${notifications.body.data[0]._id}/read`,
      manager.csrf,
      {},
    ).expect(200);
    assert.equal(
      await NotificationOutbox.countDocuments({ workspaceId, status: 'delivered' }),
      1,
    );
  });

  it('enforces delegation scope, eligibility, overlap, expiry, revocation, and original-approver audit', async () => {
    const { workspaceId, manager, managerB, empA } = await setupWorkspaceUsers();
    const startsAt = new Date(Date.now() - 30_000);
    const endsAt = new Date(Date.now() + 24 * 60 * 60_000);
    const delegationResponse = await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/approval-delegations`,
      manager.csrf,
      {
        delegateId: managerB.userId,
        scope: 'leave',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
      { 'Idempotency-Key': 'leave-delegation-key-001' },
    ).expect(201);
    const leaveDelegationId = delegationResponse.body.data._id;

    await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/approval-delegations`,
      manager.csrf,
      {
        delegateId: managerB.userId,
        scope: 'leave',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
      { 'Idempotency-Key': 'leave-delegation-key-002' },
    ).expect(409);
    await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/approval-delegations`,
      manager.csrf,
      {
        delegateId: manager.userId,
        scope: 'leave',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
      { 'Idempotency-Key': 'leave-delegation-self-001' },
    ).expect(400);

    const resourceDelegation = await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/approval-delegations`,
      manager.csrf,
      {
        delegateId: managerB.userId,
        scope: 'resource_manager',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
      { 'Idempotency-Key': 'resource-delegation-key-001' },
    ).expect(201);

    const futureDate = (offset) => {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };
    const leaveDraft = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      empA.csrf,
      { leaveType: 'annual', startDate: futureDate(30), endDate: futureDate(31) },
    ).expect(201);
    const leavePending = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/submit`,
      empA.csrf,
      {},
      { 'If-Match': leaveDraft.headers.etag },
    ).expect(200);
    const delegatedLeaveList = await managerB.agent
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests?status=pending`)
      .expect(200);
    assert.ok(delegatedLeaveList.body.data.some((item) => item._id === leaveDraft.body.data._id));
    const decidedLeave = await protectedRequest(
      managerB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/approve`,
      managerB.csrf,
      { reason: 'Coverage confirmed' },
      { 'If-Match': leavePending.headers.etag },
    ).expect(200);
    assert.equal(decidedLeave.body.data.approverId, manager.userId);
    assert.equal(decidedLeave.body.data.decidedById, managerB.userId);
    const leaveEvents = await LeaveEvent.find({
      workspaceId,
      leaveRequestId: leaveDraft.body.data._id,
      action: 'approved',
    }).lean();
    assert.equal(leaveEvents[0].delegatedFromId.toString(), manager.userId);
    assert.equal(leaveEvents[0].delegationId.toString(), leaveDelegationId);
    assert.equal((await ApprovalDelegation.findById(leaveDelegationId)).usageCount, 1);
    assert.ok(await AuditEvent.exists({ workspaceId, actorId: managerB.userId, action: 'leave.approved_delegated' }));

    const resourceDraft = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests`,
      empA.csrf,
      {
        category: 'access',
        description: 'Repository access',
        quantity: 1,
        businessJustification: 'Required to complete assigned development tasks',
      },
    ).expect(201);
    const resourcePending = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceDraft.body.data._id}/submissions`,
      empA.csrf,
      {},
      { 'If-Match': resourceDraft.headers.etag },
    ).expect(200);
    const delegatedResource = await managerB.agent
      .get(`/api/v1/workspaces/${workspaceId}/resource-requests/${resourceDraft.body.data._id}`)
      .expect(200);
    const resourceApproved = await protectedRequest(
      managerB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/resource-requests/${resourceDraft.body.data._id}/decisions`,
      managerB.csrf,
      { decision: 'approve' },
      { 'If-Match': delegatedResource.headers.etag ?? resourcePending.headers.etag },
    ).expect(200);
    assert.equal(resourceApproved.body.data.status, 'it_review');
    const resourceEvents = await ResourceRequestEvent.find({
      workspaceId,
      requestId: resourceDraft.body.data._id,
      action: 'approved',
    }).lean();
    assert.equal(resourceEvents[0].delegatedFromId.toString(), manager.userId);
    assert.equal(resourceEvents[0].delegationId.toString(), resourceDelegation.body.data._id);
    assert.equal((await ApprovalDelegation.findById(resourceDelegation.body.data._id)).usageCount, 1);

    await ApprovalDelegation.collection.updateMany(
      { workspaceId: new mongoose.Types.ObjectId(workspaceId) },
      { $set: { endsAt: new Date(Date.now() - 1000) } },
    );
    const expiredList = await managerB.agent
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests?status=pending`)
      .expect(200);
    assert.equal(expiredList.body.data.some((item) => item._id === leaveDraft.body.data._id), false);

    const secondLeaveDraft = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      empA.csrf,
      { leaveType: 'annual', startDate: futureDate(40), endDate: futureDate(41) },
    ).expect(201);
    const secondLeavePending = await protectedRequest(
      empA.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests/${secondLeaveDraft.body.data._id}/submit`,
      empA.csrf,
      {},
      { 'If-Match': secondLeaveDraft.headers.etag },
    ).expect(200);
    await managerB.agent
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${secondLeaveDraft.body.data._id}`)
      .expect(404);
    await protectedRequest(
      managerB.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/leave-requests/${secondLeaveDraft.body.data._id}/approve`,
      managerB.csrf,
      { reason: 'Not delegated' },
      {
        'If-Match': secondLeavePending.headers.etag,
        'Idempotency-Key': 'expired-approval-key-001',
      },
    ).expect(403);
    await protectedRequest(
      manager.agent,
      'post',
      `/api/v1/workspaces/${workspaceId}/approval-delegations/${leaveDelegationId}/revocations`,
      manager.csrf,
      {},
      { 'Idempotency-Key': 'leave-delegation-revoke-001' },
    ).expect(200);
    assert.equal(
      await LeaveRequest.countDocuments({ workspaceId, decidedById: managerB.userId }),
      1,
    );
  });
});
