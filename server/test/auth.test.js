import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const { MemberInvitation } = await import('../src/models/MemberInvitation.js');
const { PasswordResetToken } = await import('../src/models/PasswordResetToken.js');
const { Session } = await import('../src/models/Session.js');
const { User } = await import('../src/models/User.js');
const { Workspace } = await import('../src/models/Workspace.js');
const { EncodedBloomFilter } = await import('../src/lib/encodedBloomFilter.js');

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
  it('checks email availability using the encoded Bloom filter and exact-confirms possible matches', async () => {
    const filter = new EncodedBloomFilter({ capacity: 100 });
    filter.add('Person@Example.com');
    const restoredFilter = EncodedBloomFilter.decode(filter.encode());
    assert.equal(restoredFilter.mightContain('person@example.com'), true);

    const agent = request.agent(app);
    const csrf = await csrfToken(agent);
    const email = 'bloom-check@example.com';
    const initialCheck = await protectedPost(
      agent,
      '/api/v1/auth/email-availability',
      csrf,
      { email },
    ).expect(200);
    assert.equal(initialCheck.body.data.available, true);
    assert.equal(initialCheck.headers['cache-control'], 'no-store');

    await register(agent, csrf, { email, name: 'Bloom Check User' }).expect(201);
    const registeredCheck = await protectedPost(
      agent,
      '/api/v1/auth/email-availability',
      csrf,
      { email: email.toUpperCase() },
    ).expect(200);
    assert.equal(registeredCheck.body.data.available, false);
  });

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

  it('creates a hashed, single-use invitation and activates the account with a new password', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminResponse = await register(admin, adminCsrf, {
      name: 'Workspace Owner',
      email: 'owner@example.com',
    }).expect(201);
    const workspaceId = adminResponse.body.data.workspace.id;
    const invitationResponse = await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      {
        name: 'Invited Employee',
        email: 'invitee@example.com',
        role: 'employee',
        managerId: adminResponse.body.data.user.id,
        jobTitle: 'Operations Analyst',
      },
    ).expect(201);
    assert.equal(invitationResponse.headers['cache-control'], 'no-store');
    const inviteUrl = new URL(invitationResponse.body.data.invitationUrl);
    assert.equal(inviteUrl.origin, origin);
    assert.equal(inviteUrl.pathname, '/accept-invitation');
    const token = inviteUrl.searchParams.get('token');
    assert.ok(token);
    const invitation = await MemberInvitation.findOne({ email: 'invitee@example.com' })
      .select('+tokenHash');
    assert.notEqual(invitation.tokenHash, token);
    assert.equal(await User.exists({ email: 'invitee@example.com' }), null);
    assert.equal(await Membership.countDocuments({ workspaceId }), 1);

    const recipient = request.agent(app);
    const recipientCsrf = await csrfToken(recipient);
    const accepted = await protectedPost(
      recipient,
      '/api/v1/auth/accept-invitation',
      recipientCsrf,
      { token, password: 'a secure invitation passphrase' },
    ).expect(201);
    assert.equal(accepted.body.data.user.name, 'Invited Employee');

    const member = await Membership.findOne({
      workspaceId,
      userId: accepted.body.data.user.id,
    });
    assert.equal(member.role, 'employee');
    assert.equal(member.managerId.toString(), adminResponse.body.data.user.id);
    assert.equal(member.jobTitle, 'Operations Analyst');
    const consumedInvitation = await MemberInvitation.findById(invitation._id).select('+tokenHash');
    assert.equal(consumedInvitation.status, 'accepted');
    assert.equal(consumedInvitation.tokenHash, null);

    await protectedPost(
      recipient,
      '/api/v1/auth/accept-invitation',
      recipientCsrf,
      { token, password: 'a secure invitation passphrase' },
    ).expect(400);
    await protectedPost(recipient, '/api/v1/auth/login', recipientCsrf, {
      email: 'invitee@example.com',
      password: 'a secure invitation passphrase',
    }).expect(200);
  });

  it('rotates an expired pending invitation when the admin re-adds the email', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminResponse = await register(admin, adminCsrf, {
      name: 'Workspace Owner',
      email: 'owner@example.com',
    }).expect(201);
    const workspaceId = adminResponse.body.data.workspace.id;
    const path = `/api/v1/workspaces/${workspaceId}/members`;
    const memberInfo = {
      name: 'New Employee',
      email: 'new-employee@example.com',
      role: 'employee',
    };
    const first = await protectedPost(admin, path, adminCsrf, memberInfo).expect(201);
    const firstToken = new URL(first.body.data.invitationUrl).searchParams.get('token');
    const invitation = await MemberInvitation.findOne({ email: memberInfo.email });
    invitation.expiresAt = new Date(Date.now() - 1000);
    await invitation.save();

    const second = await protectedPost(admin, path, adminCsrf, memberInfo).expect(201);
    const secondToken = new URL(second.body.data.invitationUrl).searchParams.get('token');
    assert.notEqual(firstToken, secondToken);
    assert.equal(await MemberInvitation.countDocuments({ workspaceId, email: memberInfo.email }), 1);

    const recipient = request.agent(app);
    const recipientCsrf = await csrfToken(recipient);
    await protectedPost(recipient, '/api/v1/auth/accept-invitation', recipientCsrf, {
      token: firstToken,
      password: 'a secure invitation passphrase',
    }).expect(400);
    await protectedPost(recipient, '/api/v1/auth/accept-invitation', recipientCsrf, {
      token: secondToken,
      password: 'a secure invitation passphrase',
    }).expect(201);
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
  it('searches unassigned accounts and lets a super admin approve and later change their role', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminResponse = await register(admin, adminCsrf, {
      name: 'Workspace Admin',
      email: 'admin@example.com',
    }).expect(201);
    const workspaceId = adminResponse.body.data.workspace.id;

    const candidate = request.agent(app);
    const candidateCsrf = await csrfToken(candidate);
    await register(candidate, candidateCsrf, {
      name: 'Morgan Candidate',
      email: 'morgan.candidate@example.com',
    }).expect(201);

    const search = await admin
      .get(`/api/v1/workspaces/${workspaceId}/member-candidates?search=morgan`)
      .expect(200);
    assert.deepEqual(
      search.body.data.map(({ name, email }) => ({ name, email })),
      [{ name: 'Morgan Candidate', email: 'morgan.candidate@example.com' }],
    );

    const memberResponse = await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      {
        email: 'morgan.candidate@example.com',
        role: 'manager',
        managerId: adminResponse.body.data.user.id,
      },
    ).expect(201);
    const memberId = memberResponse.body.data.membership.userId;
    assert.equal(memberResponse.body.data.user.name, 'Morgan Candidate');

    const updatedRole = await admin
      .patch(`/api/v1/workspaces/${workspaceId}/members/${memberId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ role: 'employee' })
      .expect(200);
    assert.equal(updatedRole.body.data.role, 'employee');
    assert.equal(
      (await AuditEvent.find({ workspaceId })).some(
        (event) => event.action === 'workspace.member_role_changed',
      ),
      true,
    );
    const duplicateMember = await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      {
        email: 'MORGAN.CANDIDATE@EXAMPLE.COM',
        role: 'employee',
      },
    ).expect(409);
    assert.equal(duplicateMember.body.error.code, 'MEMBER_ALREADY_EXISTS');

    const noLongerCandidate = await admin
      .get(`/api/v1/workspaces/${workspaceId}/member-candidates?search=morgan`)
      .expect(200);
    assert.deepEqual(noLongerCandidate.body.data, []);

    await candidate
      .get(`/api/v1/workspaces/${workspaceId}/member-candidates?search=morgan`)
      .expect(403);
  });

  it('does not allow task assignment when a workspace member has no assigned role', async () => {
    const owner = request.agent(app);
    const csrf = await csrfToken(owner);
    const registration = await register(owner, csrf, {
      name: 'Workspace Owner',
      email: 'owner@example.com',
    }).expect(201);
    const workspaceId = registration.body.data.workspace.id;
    const userId = registration.body.data.user.id;

    await Membership.collection.updateOne(
      { workspaceId: new mongoose.Types.ObjectId(workspaceId), userId: new mongoose.Types.ObjectId(userId) },
      { $unset: { role: 1 } },
    );

    const response = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      csrf,
      { title: 'Role validation task', assigneeId: userId },
    ).expect(400);
    assert.equal(response.body.error.code, 'ASSIGNEE_ROLE_REQUIRED');
  });

  it('denies task mutations to resource-only workspace roles', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const registration = await register(admin, adminCsrf, {
      name: 'Resource Workflow Admin',
      email: 'resource-workflow-admin@example.com',
    }).expect(201);
    const workspaceId = registration.body.data.workspace.id;

    for (const role of ['it_admin', 'procurement', 'finance']) {
      const member = request.agent(app);
      const memberCsrf = await csrfToken(member);
      const memberRegistration = await register(member, memberCsrf, {
        name: `${role} Member`,
        email: `${role}-member@example.com`,
      }).expect(201);
      const memberId = memberRegistration.body.data.user.id;

      await protectedPost(
        admin,
        `/api/v1/workspaces/${workspaceId}/members`,
        adminCsrf,
        { email: `${role}-member@example.com`, role },
      ).expect(201);

      const task = await protectedPost(
        admin,
        `/api/v1/workspaces/${workspaceId}/tasks`,
        adminCsrf,
        { title: `Task assigned to ${role}`, assigneeId: memberId },
      ).expect(201);
      const taskUrl = `/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}`;

      await protectedPost(
        member,
        `/api/v1/workspaces/${workspaceId}/tasks`,
        memberCsrf,
        { title: `${role} cannot create tasks` },
      ).expect(403);
      await member
        .patch(`${taskUrl}/status`)
        .set('Origin', origin)
        .set('X-CSRF-Token', memberCsrf)
        .set('If-Match', task.headers.etag)
        .send({ status: 'in_progress' })
        .expect(403);
      await member
        .patch(taskUrl)
        .set('Origin', origin)
        .set('X-CSRF-Token', memberCsrf)
        .set('If-Match', task.headers.etag)
        .send({ title: `${role} cannot edit tasks` })
        .expect(403);
      await member
        .delete(taskUrl)
        .set('Origin', origin)
        .set('X-CSRF-Token', memberCsrf)
        .set('If-Match', task.headers.etag)
        .expect(403);
    }
  });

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
      {
        email: 'member@example.com',
        role: 'employee',
        managerId: adminResponse.body.data.user.id,
        jobTitle: 'Software Engineer',
      },
    ).expect(201);

    const members = await admin.get(`/api/workspaces/${workspaceId}/members`).expect(200);
    assert.equal(members.body.data.length, 2);
    const addedMember = members.body.data.find((member) => member.user.email === 'member@example.com');
    assert.equal(addedMember.managerId, adminResponse.body.data.user.id);
    assert.equal(addedMember.jobTitle, 'Software Engineer');

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Team Manager',
      email: 'manager@example.com',
    }).expect(201);
    const managerId = managerRegistration.body.data.user.id;
    await protectedPost(
      admin,
      `/api/workspaces/${workspaceId}/members`,
      adminCsrf,
      {
        email: 'manager@example.com',
        role: 'manager',
        managerId: adminResponse.body.data.user.id,
        jobTitle: 'Team Lead',
      },
    ).expect(201);
    const seniorManager = request.agent(app);
    const seniorManagerCsrf = await csrfToken(seniorManager);
    const seniorManagerRegistration = await register(seniorManager, seniorManagerCsrf, {
      name: 'Senior Manager',
      email: 'senior-manager@example.com',
    }).expect(201);
    const seniorManagerId = seniorManagerRegistration.body.data.user.id;
    await protectedPost(
      admin,
      `/api/workspaces/${workspaceId}/members`,
      adminCsrf,
      {
        email: 'senior-manager@example.com',
        role: 'manager',
        managerId,
        jobTitle: 'Department Head',
      },
    ).expect(201);

    const managedEmployee = request.agent(app);
    const managedEmployeeCsrf = await csrfToken(managedEmployee);
    await register(managedEmployee, managedEmployeeCsrf, {
      name: 'Manager Report',
      email: 'manager-report@example.com',
    }).expect(201);
    const managerAddedEmployee = await protectedPost(
      manager,
      `/api/workspaces/${workspaceId}/members`,
      managerCsrf,
      {
        email: 'manager-report@example.com',
        role: 'owner',
        managerId: adminResponse.body.data.user.id,
      },
    ).expect(201);
    assert.equal(managerAddedEmployee.body.data.membership.role, 'employee');
    assert.equal(managerAddedEmployee.body.data.membership.managerId, managerId);

    await manager
      .patch(`/api/workspaces/${workspaceId}/members/${managerAddedEmployee.body.data.membership.userId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .send({ jobTitle: 'Developer' })
      .expect(200);
    await manager
      .patch(`/api/workspaces/${workspaceId}/members/${managerAddedEmployee.body.data.membership.userId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .send({ role: 'owner' })
      .expect(403);
    await manager
      .patch(`/api/workspaces/${workspaceId}/members/${managerAddedEmployee.body.data.membership.userId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .send({ managerId: null })
      .expect(200);
    const stillWorkspaceMember = await managedEmployee
      .get(`/api/workspaces/${workspaceId}/members`)
      .expect(200);
    assert.ok(stillWorkspaceMember.body.data.some(
      (member) => member.user.id === managerAddedEmployee.body.data.membership.userId,
    ));

    await manager
      .patch(`/api/workspaces/${workspaceId}/members/${addedMember.user.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .send({ jobTitle: 'Unauthorized report' })
      .expect(403);

    await admin
      .patch(`/api/workspaces/${workspaceId}/members/${addedMember.user.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ managerId, jobTitle: 'Senior Developer' })
      .expect(200);
    const updatedMembers = await admin.get(`/api/workspaces/${workspaceId}/members`).expect(200);
    const updatedEmployee = updatedMembers.body.data.find(
      (member) => member.user.id === addedMember.user.id,
    );
    assert.equal(updatedEmployee.managerId, managerId);
    assert.equal(updatedEmployee.jobTitle, 'Senior Developer');

    const managerRoleChange = await admin
      .patch(`/api/workspaces/${workspaceId}/members/${managerId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ role: 'employee' })
      .expect(409);
    assert.equal(managerRoleChange.body.error.code, 'MEMBER_HAS_REPORTS');

    const cycle = await admin
      .patch(`/api/workspaces/${workspaceId}/members/${managerId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ managerId: seniorManagerId })
      .expect(400);
    assert.equal(cycle.body.error.code, 'REPORTING_CYCLE');

    const deniedUpdate = await employee
      .patch(`/api/workspaces/${workspaceId}/members/${addedMember.user.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .send({ jobTitle: 'Unauthorized title' })
      .expect(403);
    assert.equal(deniedUpdate.body.error.code, 'FORBIDDEN');

    const denied = await protectedPost(
      employee,
      `/api/workspaces/${workspaceId}/members`,
      employeeCsrf,
      { email: 'admin@example.com', role: 'employee' },
    ).expect(403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
  });

  it('allows users to update their own profile and password with current-password confirmation', async () => {
    const user = request.agent(app);
    const csrf = await csrfToken(user);
    await register(user, csrf, {
      name: 'Profile User',
      email: 'profile@example.com',
    }).expect(201);

    const otherSession = request.agent(app);
    const otherCsrf = await csrfToken(otherSession);
    await protectedPost(otherSession, '/api/auth/login', otherCsrf, {
      email: 'profile@example.com',
      password: 'a long test passphrase',
    }).expect(200);

    const profileUpdate = await user
      .patch('/api/auth/me')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .send({
        name: 'Updated Profile',
        email: 'updated-profile@example.com',
        currentPassword: 'a long test passphrase',
      })
      .expect(200);
    assert.deepEqual(
      { name: profileUpdate.body.data.user.name, email: profileUpdate.body.data.user.email },
      { name: 'Updated Profile', email: 'updated-profile@example.com' },
    );

    await user
      .post('/api/auth/change-password')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .send({
        currentPassword: 'a long test passphrase',
        newPassword: 'a newly chosen secure passphrase',
      })
      .expect(204);
    await otherSession.get('/api/auth/me').expect(401);

    const signedIn = request.agent(app);
    const signInCsrf = await csrfToken(signedIn);
    await protectedPost(signedIn, '/api/auth/login', signInCsrf, {
      email: 'updated-profile@example.com',
      password: 'a newly chosen secure passphrase',
    }).expect(200);
  });

  it('consumes a single-use password reset token and revokes existing sessions', async () => {
    const user = request.agent(app);
    const csrf = await csrfToken(user);
    const registration = await register(user, csrf, {
      email: 'reset@example.com',
    }).expect(201);
    const rawToken = 'password-reset-token-for-integration-test-123456';
    await PasswordResetToken.create({
      userId: registration.body.data.user.id,
      tokenHash: createHash('sha256').update(rawToken).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await protectedPost(user, '/api/auth/reset-password', csrf, {
      token: rawToken,
      password: 'a fresh secure password for recovery',
    }).expect(204);
    await user.get('/api/auth/me').expect(401);
    await protectedPost(user, '/api/auth/reset-password', csrf, {
      token: rawToken,
      password: 'another fresh secure password',
    }).expect(400);

    const signedIn = request.agent(app);
    const signInCsrf = await csrfToken(signedIn);
    await protectedPost(signedIn, '/api/auth/login', signInCsrf, {
      email: 'reset@example.com',
      password: 'a fresh secure password for recovery',
    }).expect(200);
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

    const teammate = request.agent(app);
    const teammateCsrf = await csrfToken(teammate);
    const teammateRegistration = await register(teammate, teammateCsrf, {
      name: 'Project Teammate',
      email: 'project-teammate@example.com',
    }).expect(201);
    const teammateId = teammateRegistration.body.data.user.id;
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      csrf,
      { email: 'project-teammate@example.com', role: 'employee' },
    ).expect(201);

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
      .send({ name: 'Release plan', memberIds: [userId, teammateId] })
      .expect(200);
    assert.equal(updatedProject.headers.etag, `"project-${projectId}-v1"`);
    assert.deepEqual(updatedProject.body.data.memberIds.map(String), [userId, teammateId]);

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

    const reassignedTask = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('If-Match', updatedTask.headers.etag)
      .send({ assigneeId: teammateId })
      .expect(200);
    assert.equal(reassignedTask.body.data.assigneeId, teammateId);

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
      ['task.assignee_changed', 'task.status_changed', 'task.created'],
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
    const ownerId = ownerRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Project Restricted Manager',
      email: 'project-restricted-manager@example.com',
    }).expect(201);
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      {
        email: 'project-restricted-manager@example.com',
        role: 'manager',
        managerId: ownerId,
      },
    ).expect(201);
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/projects`,
      managerCsrf,
      { name: 'Manager project should be denied' },
    ).expect(403);
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      managerCsrf,
      { title: 'Manager task should be denied' },
    ).expect(403);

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
      {
        email: 'team-employee@example.com',
        role: 'employee',
        managerId: managerRegistration.body.data.user.id,
      },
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

    await owner
      .patch(`/api/v1/workspaces/${workspaceId}/projects/${projectId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', ownerCsrf)
      .set('If-Match', project.headers.etag)
      .send({
        memberIds: [
          ownerRegistration.body.data.user.id,
          managerRegistration.body.data.user.id,
          employeeId,
        ],
      })
      .expect(200);
    const task = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      { projectId, title: 'Assign within project', assigneeId: ownerRegistration.body.data.user.id },
    ).expect(201);
    await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', task.headers.etag)
      .send({ title: 'Manager cannot edit task details' })
      .expect(403);
    await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', task.headers.etag)
      .send({ status: 'in_progress' })
      .expect(403);
    const assigned = await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', task.headers.etag)
      .send({ assigneeId: employeeId })
      .expect(200);
    assert.equal(assigned.body.data.assigneeId, employeeId);

    await User.findByIdAndUpdate(employeeId, { disabledAt: new Date() });
    const disabledAssignee = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', ownerCsrf)
      .set('If-Match', assigned.headers.etag)
      .send({ assigneeId: employeeId })
      .expect(400);
    assert.equal(disabledAssignee.body.error.code, 'ASSIGNEE_INACTIVE');

    const updatedTaskWithInactiveOwner = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${task.body.data._id}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', ownerCsrf)
      .set('If-Match', assigned.headers.etag)
      .send({ status: 'in_progress' })
      .expect(200);
    assert.equal(updatedTaskWithInactiveOwner.body.data.assigneeId, employeeId);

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

describe('resource request workflow', () => {
  it('runs a scoped resource request through manager review, IT approval, and separate fulfilment', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminRegistration = await register(admin, adminCsrf, {
      name: 'Resource Super Admin',
      email: 'resource-admin@example.com',
    }).expect(201);
    const workspaceId = adminRegistration.body.data.workspace.id;
    const adminId = adminRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Resource Manager',
      email: 'resource-manager@example.com',
    }).expect(201);
    const managerId = managerRegistration.body.data.user.id;
    await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'resource-manager@example.com', role: 'manager', managerId: adminId },
    ).expect(201);

    const itAdmin = request.agent(app);
    const itCsrf = await csrfToken(itAdmin);
    await register(itAdmin, itCsrf, {
      name: 'Resource IT Admin',
      email: 'resource-it@example.com',
    }).expect(201);
    await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'resource-it@example.com', role: 'it_admin', managerId: adminId },
    ).expect(201);

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    await register(employee, employeeCsrf, {
      name: 'Resource Requester',
      email: 'resource-employee@example.com',
    }).expect(201);
    await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'resource-employee@example.com', role: 'employee', managerId },
    ).expect(201);

    const basePath = `/api/v1/workspaces/${workspaceId}/resource-requests`;
    await protectedPost(employee, basePath, employeeCsrf, {
      category: 'access',
      description: 'password=do-not-save',
      quantity: 1,
      businessJustification: 'Required to complete assigned work',
    }).expect(400);

    await protectedPost(employee, basePath, employeeCsrf, {
      category: 'payment_gateway',
      description: 'Unsupported example category',
      quantity: 1,
      businessJustification: 'This category is not part of the resource workflow',
    }).expect(400);

    const created = await protectedPost(employee, basePath, employeeCsrf, {
      category: 'software',
      description: 'Code editor licence',
      quantity: 1,
      businessJustification: 'Required for the assigned project work',
      neededBy: '2030-03-01',
    }).expect(201);
    const requestId = created.body.data._id;
    assert.equal(created.headers.etag, `"resource-${requestId}-v0"`);
    assert.equal(created.headers.location, `${basePath}/${requestId}`);

    const edited = await employee
      .patch(`${basePath}/${requestId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', created.headers.etag)
      .send({ description: 'Code editor licence for the release team' })
      .expect(200);
    const submitted = await employee
      .post(`${basePath}/${requestId}/submissions`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', edited.headers.etag)
      .expect(200);
    assert.equal(submitted.body.data.status, 'manager_review');

    const managerQueue = await manager.get(basePath).expect(200);
    assert.equal(managerQueue.body.data.some((item) => item._id === requestId), true);
    const itQueueBeforeReview = await itAdmin.get(basePath).expect(200);
    assert.equal(itQueueBeforeReview.body.data.some((item) => item._id === requestId), false);

    const managerDecision = await manager
      .post(`${basePath}/${requestId}/decisions`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', submitted.headers.etag)
      .send({ decision: 'approve' })
      .expect(200);
    assert.equal(managerDecision.body.data.status, 'it_review');

    const itQueue = await itAdmin.get(basePath).expect(200);
    assert.equal(itQueue.body.data.some((item) => item._id === requestId), true);
    const wrongStage = await manager
      .post(`${basePath}/${requestId}/decisions`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', managerDecision.headers.etag)
      .send({ decision: 'approve' })
      .expect(403);
    assert.equal(wrongStage.body.error.code, 'RESOURCE_STAGE_FORBIDDEN');

    const itDecision = await itAdmin
      .post(`${basePath}/${requestId}/decisions`)
      .set('Origin', origin)
      .set('X-CSRF-Token', itCsrf)
      .set('If-Match', managerDecision.headers.etag)
      .send({ decision: 'approve' })
      .expect(200);
    assert.equal(itDecision.body.data.status, 'approved');
    assert.notEqual(itDecision.body.data.status, 'fulfilled');

    const fulfilled = await itAdmin
      .post(`${basePath}/${requestId}/fulfillments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', itCsrf)
      .set('If-Match', itDecision.headers.etag)
      .send({ details: 'Licence provisioned' })
      .expect(200);
    assert.equal(fulfilled.body.data.status, 'fulfilled');

    const history = await employee.get(`${basePath}/${requestId}/events`).expect(200);
    assert.deepEqual(history.body.data.map((event) => event.action), [
      'created',
      'updated',
      'submitted',
      'approved',
      'approved',
      'fulfilled',
    ]);
  });

  it('only lets employees relate requests to tasks they created or are assigned', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Resource Link Owner',
      email: 'resource-link-owner@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;
    const ownerId = ownerRegistration.body.data.user.id;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const employeeRegistration = await register(employee, employeeCsrf, {
      name: 'Resource Link Employee',
      email: 'resource-link-employee@example.com',
    }).expect(201);
    const employeeId = employeeRegistration.body.data.user.id;
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'resource-link-employee@example.com', role: 'employee', managerId: ownerId },
    ).expect(201);

    const teammate = request.agent(app);
    const teammateCsrf = await csrfToken(teammate);
    const teammateRegistration = await register(teammate, teammateCsrf, {
      name: 'Other Task Assignee',
      email: 'resource-link-teammate@example.com',
    }).expect(201);
    const teammateId = teammateRegistration.body.data.user.id;
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'resource-link-teammate@example.com', role: 'employee', managerId: ownerId },
    ).expect(201);

    const project = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      { name: 'Login access project', memberIds: [employeeId, teammateId] },
    ).expect(201);
    const taskForTeammate = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      {
        projectId: project.body.data._id,
        title: 'Login authentication',
        assigneeId: teammateId,
      },
    ).expect(201);
    const taskForEmployee = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      {
        projectId: project.body.data._id,
        title: 'Employee login access',
        assigneeId: employeeId,
      },
    ).expect(201);

    const tasks = await employee.get(`/api/v1/workspaces/${workspaceId}/tasks`).expect(200);
    assert.ok(tasks.body.data.some((task) => task._id === taskForTeammate.body.data._id));
    const basePath = `/api/v1/workspaces/${workspaceId}/resource-requests`;
    const requestBody = {
      category: 'access',
      description: 'Development login access',
      quantity: 1,
      businessJustification: 'Required to complete assigned development work.',
    };
    const forbiddenCreate = await protectedPost(employee, basePath, employeeCsrf, {
      ...requestBody,
      projectId: project.body.data._id,
      taskId: taskForTeammate.body.data._id,
    }).expect(404);
    assert.equal(forbiddenCreate.body.error.code, 'TASK_NOT_FOUND');

    const created = await protectedPost(employee, basePath, employeeCsrf, {
      ...requestBody,
      projectId: project.body.data._id,
      taskId: taskForEmployee.body.data._id,
    }).expect(201);
    const forbiddenUpdate = await employee
      .patch(`${basePath}/${created.body.data._id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', created.headers.etag)
      .send({ taskId: taskForTeammate.body.data._id })
      .expect(404);
    assert.equal(forbiddenUpdate.body.error.code, 'TASK_NOT_FOUND');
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

    const coverageTask = await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      managerCsrf,
      { title: 'Reassign around leave', assigneeId: managerId, dueDate: '2030-01-05' },
    ).expect(201);
    const unavailableAssignee = await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${coverageTask.body.data._id}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', coverageTask.headers.etag)
      .send({ assigneeId: employeeId })
      .expect(409);
    assert.equal(unavailableAssignee.body.error.code, 'ASSIGNEE_ON_LEAVE');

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

  it('recommends available project members by explainable workload without assigning automatically', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Cover Owner',
      email: 'cover-owner@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;
    const ownerId = ownerRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    await register(manager, managerCsrf, {
      name: 'Cover Manager',
      email: 'cover-manager@example.com',
    }).expect(201);
    const managerMember = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'cover-manager@example.com', role: 'manager', managerId: ownerId },
    ).expect(201);
    const managerId = managerMember.body.data.membership.userId;

    async function addEmployee(name, email, assignedManagerId) {
      const agent = request.agent(app);
      const csrf = await csrfToken(agent);
      const registration = await register(agent, csrf, { name, email }).expect(201);
      await protectedPost(
        owner,
        `/api/v1/workspaces/${workspaceId}/members`,
        ownerCsrf,
        { email, role: 'employee', managerId: assignedManagerId },
      ).expect(201);
      return { agent, csrf, id: registration.body.data.user.id };
    }

    const requester = await addEmployee('Cover Requester', 'cover-requester@example.com', managerId);
    const lightCandidate = await addEmployee('Light Workload', 'cover-light@example.com', managerId);
    const busyCandidate = await addEmployee('Busy Workload', 'cover-busy@example.com', managerId);
    const unavailableCandidate = await addEmployee('On Leave', 'cover-away@example.com', managerId);
    const pendingCandidate = await addEmployee('Pending Leave', 'cover-pending@example.com', managerId);
    const outsideCandidate = await addEmployee('Outside Team', 'cover-outside@example.com', ownerId);

    const dayOffset = (offset) => {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };
    const leaveStart = dayOffset(1);
    const leaveEnd = dayOffset(3);
    const project = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      {
        name: 'Cover recommendations',
        memberIds: [
          requester.id,
          lightCandidate.id,
          busyCandidate.id,
          unavailableCandidate.id,
          pendingCandidate.id,
          outsideCandidate.id,
        ],
      },
    ).expect(201);
    const isolatedProject = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      { name: 'No eligible cover', memberIds: [requester.id] },
    ).expect(201);
    const mainTask = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      {
        projectId: project.body.data._id,
        title: 'Task needing cover',
        assigneeId: requester.id,
        dueDate: dayOffset(2),
      },
    ).expect(201);
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      {
        projectId: isolatedProject.body.data._id,
        title: 'Task with no candidate',
        assigneeId: requester.id,
        dueDate: dayOffset(2),
      },
    ).expect(201);

    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      { title: 'Light workload', assigneeId: lightCandidate.id, dueDate: dayOffset(20) },
    ).expect(201);
    for (const [title, dueDate] of [
      ['Overdue workload', dayOffset(-2)],
      ['Due soon workload', dayOffset(2)],
      ['Undated workload', null],
    ]) {
      await protectedPost(
        owner,
        `/api/v1/workspaces/${workspaceId}/tasks`,
        ownerCsrf,
        { title, assigneeId: busyCandidate.id, dueDate },
      ).expect(201);
    }

    const candidateLeave = await protectedPost(
      unavailableCandidate.agent,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      unavailableCandidate.csrf,
      { leaveType: 'annual', startDate: leaveStart, endDate: leaveEnd },
    ).expect(201);
    const candidatePending = await unavailableCandidate.agent
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${candidateLeave.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', unavailableCandidate.csrf)
      .set('If-Match', candidateLeave.headers.etag)
      .expect(200);
    await manager
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${candidateLeave.body.data._id}/approve`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', candidatePending.headers.etag)
      .send({})
      .expect(200);

    const pendingCandidateLeave = await protectedPost(
      pendingCandidate.agent,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      pendingCandidate.csrf,
      { leaveType: 'annual', startDate: leaveStart, endDate: leaveEnd },
    ).expect(201);
    await pendingCandidate.agent
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${pendingCandidateLeave.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', pendingCandidate.csrf)
      .set('If-Match', pendingCandidateLeave.headers.etag)
      .expect(200);

    const leaveDraft = await protectedPost(
      requester.agent,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      requester.csrf,
      { leaveType: 'annual', startDate: leaveStart, endDate: leaveEnd },
    ).expect(201);
    const pending = await requester.agent
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', requester.csrf)
      .set('If-Match', leaveDraft.headers.etag)
      .expect(200);
    assert.equal(pending.body.data.approverId, managerId);

    const impact = await manager
      .get(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveDraft.body.data._id}/impact`)
      .expect(200);
    const coveredTask = impact.body.data.tasks.find((task) => task._id === mainTask.body.data._id);
    const light = coveredTask.eligibleCandidates.find((candidate) => candidate.userId === lightCandidate.id);
    const busy = coveredTask.eligibleCandidates.find((candidate) => candidate.userId === busyCandidate.id);
    const pendingRecommendation = coveredTask.eligibleCandidates.find(
      (candidate) => candidate.userId === pendingCandidate.id,
    );
    assert.deepEqual(
      coveredTask.eligibleCandidates.map((candidate) => candidate.userId).sort(),
      [lightCandidate.id, busyCandidate.id, pendingCandidate.id].sort(),
    );
    assert.deepEqual(
      coveredTask.eligibleCandidates.map((candidate) => candidate.userId),
      [pendingCandidate.id, lightCandidate.id, busyCandidate.id],
    );
    assert.equal(pendingRecommendation.recommendationFit, 100);
    assert.equal(light.recommendationFit, 95);
    assert.equal(light.openTasks, 1);
    assert.equal(busy.recommendationFit, 70);
    assert.equal(busy.overdueTasks, 1);
    assert.equal(busy.dueSoonTasks, 1);
    const noCoverTask = impact.body.data.tasks.find((task) => (
      task.projectId === isolatedProject.body.data._id
    ));
    assert.deepEqual(noCoverTask.eligibleCandidates, []);
    assert.equal(coveredTask.assigneeId, requester.id);
    assert.equal(coveredTask.version, 0);
  });

  it('allows a Super Admin to review and decide another employee pending leave as an audited override', async () => {
    const admin = request.agent(app);
    const adminCsrf = await csrfToken(admin);
    const adminRegistration = await register(admin, adminCsrf, {
      name: 'Workspace Super Admin',
      email: 'leave-override-admin@example.com',
    }).expect(201);
    const workspaceId = adminRegistration.body.data.workspace.id;
    const adminId = adminRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    const managerRegistration = await register(manager, managerCsrf, {
      name: 'Assigned Leave Manager',
      email: 'leave-override-manager@example.com',
    }).expect(201);
    const managerId = managerRegistration.body.data.user.id;
    await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'leave-override-manager@example.com', role: 'manager', managerId: adminId },
    ).expect(201);

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    await register(employee, employeeCsrf, {
      name: 'Leave Requester',
      email: 'leave-override-employee@example.com',
    }).expect(201);
    await protectedPost(
      admin,
      `/api/v1/workspaces/${workspaceId}/members`,
      adminCsrf,
      { email: 'leave-override-employee@example.com', role: 'employee', managerId },
    ).expect(201);

    const draft = await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      employeeCsrf,
      {
        leaveType: 'annual',
        startDate: '2030-02-10',
        endDate: '2030-02-12',
        reason: 'Private leave reason',
      },
    ).expect(201);
    const pending = await employee
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${draft.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', draft.headers.etag)
      .expect(200);
    assert.equal(pending.body.data.approverId, managerId);

    const adminQueue = await admin.get(`/api/v1/workspaces/${workspaceId}/leave-requests`).expect(200);
    const queuedRequest = adminQueue.body.data.find((item) => item._id === draft.body.data._id);
    assert.equal(queuedRequest.approverId, managerId);
    assert.equal(queuedRequest.reason, 'Private leave reason');

    const approved = await admin
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${draft.body.data._id}/approve`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .set('If-Match', pending.headers.etag)
      .send({ reason: 'Coverage confirmed' })
      .expect(200);
    assert.equal(approved.body.data.status, 'approved');
    assert.equal(approved.body.data.decidedById, adminId);
    assert.ok(await AuditEvent.exists({
      actorId: adminId,
      workspaceId,
      action: 'leave.approved_override',
    }));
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

  it('limits manager task reassignment to direct reports who belong to the project', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Hierarchy Owner',
      email: 'hierarchy-owner@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;
    const ownerId = ownerRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    await register(manager, managerCsrf, {
      name: 'Team Lead',
      email: 'hierarchy-manager@example.com',
    }).expect(201);
    const managerMember = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'hierarchy-manager@example.com', role: 'manager', managerId: ownerId },
    ).expect(201);
    const managerId = managerMember.body.data.membership.userId;

    const report = request.agent(app);
    const reportCsrf = await csrfToken(report);
    const reportRegistration = await register(report, reportCsrf, {
      name: 'Direct Report',
      email: 'hierarchy-report@example.com',
    }).expect(201);
    const reportId = reportRegistration.body.data.user.id;
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'hierarchy-report@example.com', role: 'employee' },
    ).expect(201);

    const unrelated = request.agent(app);
    const unrelatedCsrf = await csrfToken(unrelated);
    const unrelatedRegistration = await register(unrelated, unrelatedCsrf, {
      name: 'Other Employee',
      email: 'hierarchy-unrelated@example.com',
    }).expect(201);
    const unrelatedId = unrelatedRegistration.body.data.user.id;
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'hierarchy-unrelated@example.com', role: 'employee', managerId: ownerId },
    ).expect(201);

    const projectResponse = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      { name: 'Hierarchy project', memberIds: [ownerId, managerId, reportId, unrelatedId] },
    ).expect(201);
    const taskResponse = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/tasks`,
      ownerCsrf,
      { projectId: projectResponse.body.data._id, title: 'Reassign within team' },
    ).expect(201);
    const taskId = taskResponse.body.data._id;

    const assignedToReport = await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', taskResponse.headers.etag)
      .send({ assigneeId: reportId })
      .expect(200);
    assert.equal(assignedToReport.body.data.assigneeId, reportId);

    const reportTasks = await report
      .get(`/api/v1/workspaces/${workspaceId}/tasks`)
      .expect(200);
    assert.ok(reportTasks.body.data.some((task) => (
      task._id === taskId && task.assigneeId === reportId
    )));
    await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', assignedToReport.headers.etag)
      .send({ status: 'in_progress' })
      .expect(403);
    const reportStartedTask = await report
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/status`)
      .set('Origin', origin)
      .set('X-CSRF-Token', reportCsrf)
      .set('If-Match', assignedToReport.headers.etag)
      .send({ status: 'in_progress' })
      .expect(200);
    assert.equal(reportStartedTask.body.data.status, 'in_progress');

    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members/${reportId}/feedback`,
      managerCsrf,
      {
        category: 'recognition',
        rating: 4,
        evidence: 'Completed the assigned task and documented the verification steps.',
        expectation: 'Continue to document verification for assigned work.',
        impact: 'The next reviewer could check the result efficiently.',
        nextAction: 'Use the same verification notes on the next task.',
        taskId,
      },
    ).expect(201);
    const takenBack = await owner
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', ownerCsrf)
      .set('If-Match', reportStartedTask.headers.etag)
      .send({ assigneeId: null })
      .expect(200);
    assert.equal(takenBack.body.data.assigneeId, null);
    const reportFeedback = await report
      .get(`/api/v1/workspaces/${workspaceId}/members/${reportId}/feedback`)
      .expect(200);
    assert.equal(reportFeedback.body.summary.averageRating, 4);

    const rejectedAssignment = await manager
      .patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}/assignee`)
      .set('Origin', origin)
      .set('X-CSRF-Token', managerCsrf)
      .set('If-Match', takenBack.headers.etag)
      .send({ assigneeId: unrelatedId })
      .expect(403);
    assert.equal(rejectedAssignment.body.error.code, 'FORBIDDEN');
  });

  it('lists privacy-safe at-risk tasks using UTC due dates and visible leave requests', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Risk Queue Owner',
      email: 'risk-queue-owner@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;
    const ownerId = ownerRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    await register(manager, managerCsrf, {
      name: 'Risk Queue Manager',
      email: 'risk-queue-manager@example.com',
    }).expect(201);
    const managerMember = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'risk-queue-manager@example.com', role: 'manager', managerId: ownerId },
    ).expect(201);
    const managerId = managerMember.body.data.membership.userId;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const employeeRegistration = await register(employee, employeeCsrf, {
      name: 'Risk Queue Employee',
      email: 'risk-queue-employee@example.com',
    }).expect(201);
    const employeeId = employeeRegistration.body.data.user.id;
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'risk-queue-employee@example.com', role: 'employee' },
    ).expect(201);

    const utcDate = (offset) => {
      const now = new Date();
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
    };
    const dateOnly = (date) => date.toISOString().slice(0, 10);
    const projectResponse = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/projects`,
      ownerCsrf,
      {
        name: 'Risk queue project',
        managerId,
        memberIds: [employeeId],
      },
    ).expect(201);
    const projectId = projectResponse.body.data._id;

    const leaveStart = utcDate(1);
    const leaveEnd = utcDate(4);
    const leaveResponse = await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/leave-requests`,
      employeeCsrf,
      {
        leaveType: 'annual',
        startDate: dateOnly(leaveStart),
        endDate: dateOnly(leaveEnd),
        reason: 'Private leave reason must not be exposed',
      },
    ).expect(201);
    await employee
      .post(`/api/v1/workspaces/${workspaceId}/leave-requests/${leaveResponse.body.data._id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', employeeCsrf)
      .set('If-Match', leaveResponse.headers.etag)
      .expect(200);

    async function createTask(title, offset, status = 'todo') {
      return protectedPost(
        owner,
        `/api/v1/workspaces/${workspaceId}/tasks`,
        ownerCsrf,
        {
          projectId,
          title,
          status,
          assigneeId: employeeId,
          dueDate: utcDate(offset),
        },
      ).expect(201);
    }

    await createTask('Overdue work', -1);
    await createTask('Leave overlap work', 2);
    await createTask('Completed work', -1, 'completed');
    const archivedTask = await createTask('Archived work', -2);
    await owner
      .delete(`/api/v1/workspaces/${workspaceId}/tasks/${archivedTask.body.data._id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', ownerCsrf)
      .set('If-Match', archivedTask.headers.etag)
      .expect(204);

    const allRisks = await owner
      .get(`/api/v1/workspaces/${workspaceId}/at-risk?limit=100`)
      .expect(200);
    assert.equal(allRisks.body.pagination.total, 2);
    const overdueTask = allRisks.body.data.find((task) => task.title === 'Overdue work');
    const leaveTask = allRisks.body.data.find((task) => task.title === 'Leave overlap work');
    assert.deepEqual(overdueTask.riskReasons, ['overdue']);
    assert.ok(leaveTask.riskReasons.includes('due_soon'));
    assert.ok(leaveTask.riskReasons.includes('pending_leave_overlap'));
    assert.equal(leaveTask.assigneeName, 'Risk Queue Employee');
    assert.equal(leaveTask.projectName, 'Risk queue project');
    assert.equal(JSON.stringify(allRisks.body).includes('Private leave reason'), false);

    const leaveOnly = await manager
      .get(`/api/v1/workspaces/${workspaceId}/at-risk?riskType=leave_overlap`)
      .expect(200);
    assert.deepEqual(
      leaveOnly.body.data.map((task) => task.title),
      ['Leave overlap work'],
    );
    const dueSoon = await employee
      .get(`/api/v1/workspaces/${workspaceId}/at-risk?riskType=due_soon`)
      .expect(200);
    assert.deepEqual(
      dueSoon.body.data.map((task) => task.title),
      ['Leave overlap work'],
    );

    const noWorkspace = request.agent(app);
    const noWorkspaceCsrf = await csrfToken(noWorkspace);
    await register(noWorkspace, noWorkspaceCsrf, {
      name: 'No Workspace User',
      email: 'risk-queue-outsider@example.com',
    }).expect(201);
    const denied = await noWorkspace
      .get(`/api/v1/workspaces/${workspaceId}/at-risk`)
      .expect(404);
    assert.equal(denied.body.error.code, 'WORKSPACE_NOT_FOUND');
  });

  it('adds role-scoped feedback, employee responses, and an audited average rating', async () => {
    const owner = request.agent(app);
    const ownerCsrf = await csrfToken(owner);
    const ownerRegistration = await register(owner, ownerCsrf, {
      name: 'Feedback Owner',
      email: 'feedback-owner@example.com',
    }).expect(201);
    const workspaceId = ownerRegistration.body.data.workspace.id;
    const ownerId = ownerRegistration.body.data.user.id;

    const manager = request.agent(app);
    const managerCsrf = await csrfToken(manager);
    await register(manager, managerCsrf, {
      name: 'Feedback Manager',
      email: 'feedback-manager@example.com',
    }).expect(201);
    const managerMember = await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'feedback-manager@example.com', role: 'manager', managerId: ownerId },
    ).expect(201);
    const managerId = managerMember.body.data.membership.userId;

    const employee = request.agent(app);
    const employeeCsrf = await csrfToken(employee);
    const employeeRegistration = await register(employee, employeeCsrf, {
      name: 'Feedback Employee',
      email: 'feedback-employee@example.com',
    }).expect(201);
    const employeeId = employeeRegistration.body.data.user.id;
    await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members`,
      managerCsrf,
      { email: 'feedback-employee@example.com', role: 'employee' },
    ).expect(201);
    const unrelated = request.agent(app);
    const unrelatedCsrf = await csrfToken(unrelated);
    await register(unrelated, unrelatedCsrf, {
      name: 'Unrelated Feedback Reader',
      email: 'feedback-unrelated@example.com',
    }).expect(201);
    await protectedPost(
      owner,
      `/api/v1/workspaces/${workspaceId}/members`,
      ownerCsrf,
      { email: 'feedback-unrelated@example.com', role: 'employee' },
    ).expect(201);

    const feedbackPath = `/api/v1/workspaces/${workspaceId}/members/${employeeId}/feedback`;
    const managerFeedback = await protectedPost(manager, feedbackPath, managerCsrf, {
      category: 'recognition',
      rating: 4,
      evidence: 'Delivered the planned integration ahead of the review.',
      expectation: 'Keep documenting test coverage with the work.',
      impact: 'The team could verify the changes earlier.',
      nextAction: 'Share the integration checklist with the team.',
    }).expect(201);
    const feedbackId = managerFeedback.body.data._id;

    const unauthorizedWrite = await protectedPost(
      manager,
      `/api/v1/workspaces/${workspaceId}/members/${ownerId}/feedback`,
      managerCsrf,
      {
        category: 'coaching',
        rating: 2,
        evidence: 'This example is long enough to pass validation.',
        expectation: 'Use the standard review checklist.',
        impact: 'The missing check delayed verification.',
        nextAction: 'Review the checklist before the next release.',
      },
    ).expect(403);
    assert.equal(unauthorizedWrite.body.error.code, 'FORBIDDEN');
    const unauthorizedRead = await unrelated.get(feedbackPath).expect(403);
    assert.equal(unauthorizedRead.body.error.code, 'FORBIDDEN');

    await protectedPost(
      owner,
      feedbackPath,
      ownerCsrf,
      {
        category: 'coaching',
        rating: 2,
        evidence: 'A required status update was not provided before the deadline.',
        expectation: 'Post a status update before the daily handoff.',
        impact: 'The team could not plan the dependent work.',
        nextAction: 'Agree on a daily update time with the manager.',
      },
    ).expect(400);

    await protectedPost(
      owner,
      feedbackPath,
      ownerCsrf,
      {
        category: 'coaching',
        rating: 2,
        evidence: 'A required status update was not provided before the deadline.',
        expectation: 'Post a status update before the daily handoff.',
        impact: 'The team could not plan the dependent work.',
        nextAction: 'Agree on a daily update time with the manager.',
        reason: 'Workspace oversight requires a documented coaching reason.',
      },
    ).expect(201);

    const employeeFeedback = await employee.get(feedbackPath).expect(200);
    assert.equal(employeeFeedback.body.summary.count, 2);
    assert.equal(employeeFeedback.body.summary.averageRating, 3);
    await protectedPost(
      employee,
      `/api/v1/workspaces/${workspaceId}/feedback/${feedbackId}/responses`,
      employeeCsrf,
      { message: 'I acknowledge this and will share the checklist.' },
    ).expect(200);

    const managerRead = await manager.get(feedbackPath).expect(200);
    assert.equal(managerRead.body.data.length, 2);
    assert.equal(
      managerRead.body.data.find((entry) => entry._id === feedbackId).responses.length,
      1,
    );
    await owner.get(feedbackPath).expect(200);
    const auditCount = await AuditEvent.countDocuments({
      workspaceId,
      action: 'performance.feedback_read',
    });
    assert.equal(auditCount, 1);
    const privilegedReadAudit = await AuditEvent.findOne({
      workspaceId,
      action: 'performance.feedback_read',
    }).lean();
    assert.equal(privilegedReadAudit.targetId.toString(), employeeId);
    assert.ok(await AuditEvent.exists({ actorId: managerId, action: 'performance.feedback_created' }));
  });
});
