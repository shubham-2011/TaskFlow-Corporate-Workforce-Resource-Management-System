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
const { Membership } = await import('../src/models/Membership.js');
const { Session } = await import('../src/models/Session.js');
const { User } = await import('../src/models/User.js');
const { Workspace } = await import('../src/models/Workspace.js');

const app = createApp();
const origin = process.env.APP_ORIGIN;
let mongo;
const testMongoUri = process.env.TEST_MONGODB_URI;

async function csrfToken(agent) {
  const response = await agent.get('/api/auth/csrf').expect(200);
  return response.body.data.csrfToken;
}

function protectedPost(agent, path, token, body) {
  return agent
    .post(path)
    .set('Origin', origin)
    .set('X-CSRF-Token', token)
    .send(body);
}

function register(agent, token, overrides = {}) {
  return protectedPost(agent, '/api/auth/register', token, {
    name: 'Test Employee',
    email: 'employee@example.com',
    password: 'a long test passphrase',
    ...overrides,
  });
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

describe('authentication API', () => {
  it('registers a user, creates an owner workspace, and never returns the password hash', async () => {
    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    const response = await register(agent, csrf, {
      name: 'Team Owner',
      email: ' OWNER@EXAMPLE.COM ',
      workspaceName: 'Product Team',
    });

    assert.equal(response.status, 201);
    const returnedUser = response.body.data.user;
    assert.match(returnedUser.id, /^[a-f\d]{24}$/i);
    assert.deepEqual(
      { name: returnedUser.name, email: returnedUser.email },
      { name: 'Team Owner', email: 'owner@example.com' },
    );
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
    assert.equal(
      response.headers['set-cookie'].some((cookie) => cookie.startsWith('tf_access=')),
      true,
    );

    const user = await User.findOne({ email: 'owner@example.com' }).select('+passwordHash');
    assert.match(user.passwordHash, /^\$argon2id\$/);
    assert.equal(user.passwordHash.includes('a long test passphrase'), false);

    const workspace = await Workspace.findOne({ createdBy: user._id });
    assert.equal(workspace.name, 'Product Team');
    assert.ok(
      await Membership.findOne({
        workspaceId: workspace._id,
        userId: user._id,
        role: 'super_admin',
      }),
    );
    assert.equal(await Session.countDocuments({ userId: user._id }), 1);
    assert.equal(await AuditEvent.countDocuments({ actorId: user._id }), 1);
  });

  it('leaves later registrants without a workspace until an admin adds them', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminResponse = await register(admin, adminCsrf, {
      name: 'Workspace Owner',
      email: 'owner@example.com',
    }).expect(201);
    const workspaceId = adminResponse.body.data.workspace.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const response = await register(employee, employeeCsrf, {
      name: 'New Employee',
      email: 'new-employee@example.com',
    }).expect(201);

    assert.equal(response.body.data.workspace, null);
    const employeeUser = await User.findOne({ email: 'new-employee@example.com' });
    assert.equal(await Membership.countDocuments({ userId: employeeUser._id }), 0);

    await protectedPost(
      admin,
      `/api/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'new-employee@example.com', role: 'employee' },
    ).expect(201);

    assert.ok(
      await Membership.findOne({
        workspaceId,
        userId: employeeUser._id,
        role: 'employee',
      }),
    );
  });

  it('allows only one concurrent initial registration to become super admin', async () => {
    const first = request.agent(app);
    const second = request.agent(app);
    const [firstCsrf, secondCsrf] = await Promise.all([
      csrfToken(first),
      csrfToken(second),
    ]);

    const responses = await Promise.all([
      register(first, firstCsrf, {
        name: 'First Owner',
        email: 'first-owner@example.com',
      }),
      register(second, secondCsrf, {
        name: 'Second Account',
        email: 'second-account@example.com',
      }),
    ]);

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 201]);
    assert.equal(await Membership.countDocuments({ role: 'super_admin' }), 1);
    assert.equal(await Workspace.countDocuments(), 1);
  });

  it('rejects unsafe requests without a valid CSRF token', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({
        name: 'Test Employee',
        email: 'employee@example.com',
        password: 'a long test passphrase',
      });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_INVALID');
  });

  it('logs in, reads the current user, and revokes the session on logout', async () => {
    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    await register(agent, csrf).expect(201);

    await agent.post('/api/auth/logout')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .expect(204);

    await agent.get('/api/auth/me').expect(401);

    const loginCsrf = await csrfToken(agent);
    await protectedPost(agent, '/api/auth/login', loginCsrf, {
      email: 'employee@example.com',
      password: 'a long test passphrase',
    }).expect(200);

    const me = await agent.get('/api/auth/me').expect(200);
    assert.equal(me.body.data.user.email, 'employee@example.com');
  });

  it('rotates refresh tokens and revokes a session when a rotated token is reused', async () => {
    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    const registration = await register(agent, csrf).expect(201);
    const refreshCookie = registration.headers['set-cookie'].find((cookie) =>
      cookie.startsWith('tf_refresh='),
    );
    const oldToken = refreshCookie.split(';')[0].slice('tf_refresh='.length);

    await agent.post('/api/auth/refresh')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .expect(200);

    const replay = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('Cookie', `tf_csrf=${csrf}; tf_refresh=${oldToken}`)
      .expect(401);
    assert.equal(replay.body.error.code, 'REFRESH_REUSED');

    await agent.get('/api/auth/me').expect(401);
  });

  it('returns a generic error for incorrect credentials', async () => {
    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    await register(agent, csrf).expect(201);

    const response = await protectedPost(agent, '/api/auth/login', csrf, {
      email: 'employee@example.com',
      password: 'incorrect password',
    }).expect(401);

    assert.equal(response.body.error.message, 'Email or password is incorrect');
  });
});

describe('workspace role authorization', () => {
  it('allows a super admin to add a member and denies that action to an employee', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminResponse = await register(admin, adminCsrf, {
      name: 'Workspace Admin',
      email: 'admin@example.com',
    }).expect(201);
    const workspaceId = adminResponse.body.data.workspace.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    await register(employee, employeeCsrf, {
      name: 'Regular Employee',
      email: 'member@example.com',
    }).expect(201);

    await protectedPost(
      admin,
      `/api/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'member@example.com', role: 'employee' },
    ).expect(201);

    const members = await admin.get(`/api/workspaces/${workspaceId}/members`).expect(200);
    assert.equal(members.body.data.length, 2);

    const denied = await protectedPost(
      employee,
      `/api/workspaces/${workspaceId}/members`,
      employeeCsrf,
      { email: 'admin@example.com', role: 'employee' },
    ).expect(403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
  });
});

describe('project and task API', () => {
  it('creates projects and tasks with version checks and server-generated activity', async () => {
    const owner = request.agent(app);
    const csrf = await csrfToken(owner);
    const registration = await register(owner, csrf, {
      name: 'Project Owner',
      email: 'project-owner@example.com',
    }).expect(201);
    const workspaceId = registration.body.data.workspace.id;
    const userId = registration.body.data.user.id;

    const projectResponse = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      csrf,
      { name: 'Launch plan' },
    ).expect(201);
    const projectId = projectResponse.body.data._id;
    assert.equal(projectResponse.headers.etag, `"project-${projectId}-v0"`);
    assert.deepEqual(projectResponse.body.data.memberIds, [userId]);

    const taskResponse = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      csrf,
      {
        projectId,
        title: 'Prepare release checklist',
        assigneeId: userId,
      },
    ).expect(201);
    const taskId = taskResponse.body.data._id;
    assert.equal(taskResponse.headers.etag, `"task-${taskId}-v0"`);

    const updatedProject = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/projects/${projectId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('If-Match', projectResponse.headers.etag)
      .send({ name: 'Release plan' })
      .expect(200);
    assert.equal(updatedProject.headers.etag, `"project-${projectId}-v1"`);

    const staleProject = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/projects/${projectId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('If-Match', projectResponse.headers.etag)
      .send({ name: 'Overwritten plan' })
      .expect(409);
    assert.equal(staleProject.body.error.code, 'PROJECT_VERSION_CONFLICT');

    const updatedTask = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('If-Match', taskResponse.headers.etag)
      .send({ status: 'in_progress' })
      .expect(200);
    assert.equal(updatedTask.headers.etag, `"task-${taskId}-v1"`);
    assert.equal(updatedTask.body.data.status, 'in_progress');

    const dashboard = await owner
      .get(`/api/v1/workspaces/${workspaceId}/dashboard/summary`)
      .expect(200);
    assert.equal(dashboard.body.data.totalTasks, 1);
    assert.equal(dashboard.body.data.activeProjects, 1);
    assert.equal(dashboard.body.data.tasksByStatus.in_progress, 1);

    const filteredTasks = await owner
      .get(`/api/v1/workspaces/${workspaceId}/tasks?status=in_progress&page=1&limit=5`)
      .expect(200);
    assert.equal(filteredTasks.body.data.length, 1);
    assert.equal(filteredTasks.body.pagination.total, 1);

    const staleTask = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('If-Match', taskResponse.headers.etag)
      .send({ status: 'completed' })
      .expect(409);
    assert.equal(staleTask.body.error.code, 'TASK_VERSION_CONFLICT');

    const activity = await owner
      .get(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/activity`)
      .expect(200);
    assert.deepEqual(
      activity.body.data.map((event) => event.action),
      ['task.status_changed', 'task.created'],
    );
    assert.ok(activity.body.data.every((event) => event.actorId === userId));
  });

  it('enforces project membership, valid assignees, and workspace isolation', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Team Manager',
      email: 'team-manager@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const employeeRegistration = await register(employee, employeeCsrf, {
      name: 'Team Employee',
      email: 'team-employee@example.com',
    }).expect(201);
    const employeeId = employeeRegistration.body.data.user.id;
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'team-employee@example.com', role: 'employee' },
    ).expect(201);

    const project = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      { name: 'Private project' },
    ).expect(201);
    const projectId = project.body.data._id;

    const invalidAssignment = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      {
        projectId,
        title: 'Assigned outside project',
        assigneeId: employeeId,
      },
    ).expect(400);
    assert.equal(invalidAssignment.body.error.code, 'ASSIGNEE_NOT_IN_PROJECT');

    const hiddenProject = await employee
      .get(`/api/v1/workspaces/${workspaceId}/projects/${projectId}`)
      .expect(404);
    assert.equal(hiddenProject.body.error.code, 'PROJECT_NOT_FOUND');

    const otherUser = request.agent(app);
    const otherCsrf = await csrfToken(otherUser);
    const otherRegistration = await register(otherUser, otherCsrf, {
      name: 'Other User',
      email: 'other-user@example.com',
    }).expect(201);
    const otherWorkspace = await Workspace.create({
      name: 'Other workspace',
      createdBy: otherRegistration.body.data.user.id,
    });
    await Membership.create({
      workspaceId: otherWorkspace._id,
      userId: otherRegistration.body.data.user.id,
      role: 'owner',
    });

    const crossWorkspace = await owner
      .get(`/api/v1/workspaces/${otherWorkspace._id}/projects`)
      .expect(404);
    assert.equal(crossWorkspace.body.error.code, 'WORKSPACE_NOT_FOUND');
  });
});

describe('employee leave workflow', () => {
  it('requires an assigned manager, prevents overlap/self-approval, and records task impact', async () => {
    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Leave Manager',
      email: 'leave-manager@example.com',
    }).expect(201);
    const workspaceId = managerRegistration.body.data.workspace.id;
    const managerId = managerRegistration.body.data.user.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const employeeRegistration = await register(employee, employeeCsrf, {
      name: 'Employee On Leave',
      email: 'leave-employee@example.com',
    }).expect(201);
    const employeeId = employeeRegistration.body.data.user.id;
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'leave-employee@example.com', role: 'employee', managerId },
    ).expect(201);

    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      managerCsrf,
      {
        title: 'Release coverage',
        assigneeId: employeeId,
        dueDate: '2030-01-05',
      },
    ).expect(201);

    const draftResponse = await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      employeeCsrf,
      {
        leaveType: 'annual',
        startDate: '2030-01-04',
        endDate: '2030-01-06',
        reason: 'Private leave details',
      },
    ).expect(201);
    const leaveId = draftResponse.body.data._id;
    assert.equal(draftResponse.body.data.reason, 'Private leave details');
    assert.equal(draftResponse.headers.etag, `"leave-${leaveId}-v0"`);

    const pending = await employee
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveId}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', draftResponse.headers.etag)
      .expect(200);
    assert.equal(pending.body.data.status, 'pending');
    assert.equal(pending.body.data.approverId, managerId);

    const selfApproval = await employee
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveId}/approve`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', pending.headers.etag)
      .send({})
      .expect(403);
    assert.equal(selfApproval.body.error.code, 'SELF_APPROVAL_FORBIDDEN');

    const impact = await manager
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveId}/impact`)
      .expect(200);
    assert.equal(impact.body.data.tasks.length, 1);
    assert.equal(impact.body.data.tasks[0].recommendedAction, 'manager_review');
    assert.equal(impact.body.data.reassignmentRequiresManagerConfirmation, true);

    const approved = await manager
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveId}/approve`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', pending.headers.etag)
      .send({ reason: 'Coverage reviewed' })
      .expect(200);
    assert.equal(approved.body.data.status, 'approved');
    assert.equal(approved.body.data.decidedById, managerId);

    const overlappingDraft = await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      employeeCsrf,
      {
        leaveType: 'casual',
        startDate: '2030-01-05',
        endDate: '2030-01-07',
      },
    ).expect(201);
    const overlap = await employee
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${overlappingDraft.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', overlappingDraft.headers.etag)
      .expect(409);
    assert.equal(overlap.body.error.code, 'LEAVE_DATE_OVERLAP');

    const parallelDrafts = await Promise.all(
      [1, 2].map((number) =>
        protectedPost(
          employee,
          `/api/v1/workspaces/${workspaceId}/leave-requests`,
          employeeCsrf,
          {
            leaveType: 'annual',
            startDate: '2030-01-10',
            endDate: '2030-01-11',
            reason: `Parallel draft ${number}`,
          },
        ),
      ),
    );
    const parallelSubmissions = await Promise.all(
      parallelDrafts.map((draft) =>
        employee
          .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${draft.body.data._id}/submit`)
          .set('Origin', origin)
          .set('X-CSRF-Token', employeeCsrf)
          .set('If-Match', draft.headers.etag),
      ),
    );
    assert.deepEqual(parallelSubmissions.map((response) => response.status).sort(), [200, 409]);
    assert.equal(
      parallelSubmissions.find((response) => response.status === 409).body.error.code,
      'LEAVE_DATE_OVERLAP',
    );

    const events = await employee
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveId}/events`)
      .expect(200);
    assert.deepEqual(events.body.data.map((event) => event.action), [
      'created',
      'submitted',
      'approved',
    ]);
  });

  it('does not expose a leave request to unrelated workspace members', async () => {
    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Privacy Manager',
      email: 'privacy-manager@example.com',
    }).expect(201);
    const workspaceId = managerRegistration.body.data.workspace.id;
    const managerId = managerRegistration.body.data.user.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    await register(employee, employeeCsrf, {
      name: 'Private Requester',
      email: 'private-requester@example.com',
    }).expect(201);
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'private-requester@example.com', role: 'employee', managerId },
    ).expect(201);
    const requestResponse = await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      employeeCsrf,
      {
        leaveType: 'sick',
        startDate: '2030-02-01',
        endDate: '2030-02-02',
        reason: 'Sensitive medical information',
      },
    ).expect(201);

    const unrelated = request.agent(app);
    const unrelatedCsrf = await csrfToken(unrelated);
    await register(unrelated, unrelatedCsrf, {
      name: 'Unrelated Employee',
      email: 'unrelated-employee@example.com',
    }).expect(201);
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'unrelated-employee@example.com', role: 'employee', managerId },
    ).expect(201);

    const hidden = await unrelated
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${requestResponse.body.data._id}`)
      .expect(404);
    assert.equal(hidden.body.error.code, 'LEAVE_REQUEST_NOT_FOUND');
    assert.equal(JSON.stringify(hidden.body).includes('Sensitive medical information'), false);
  });
});
