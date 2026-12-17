import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';

const taskStatuses = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
];
const priorities = ['low', 'medium', 'high', 'critical'];
const jobTitles = [
  'Chief Executive Officer',
  'Chief Operating Officer',
  'Chief Technology Officer',
  'Chief Financial Officer',
  'Director',
  'Department Head',
  'Department Manager',
  'Engineering Manager',
  'Project Manager',
  'Product Manager',
  'Team Lead',
  'Senior Developer',
  'Software Engineer',
  'Operations Analyst',
  'IT Administrator',
  'Finance Manager',
  'HR Manager',
  'Procurement Specialist',
  'Employee',
];
const leaveTypes = [
  { value: 'annual', label: 'Annual leave' },
  { value: 'sick', label: 'Sick leave' },
  { value: 'casual', label: 'Casual leave' },
  { value: 'emergency', label: 'Emergency leave' },
  { value: 'unpaid', label: 'Unpaid leave' },
  { value: 'work_from_home', label: 'Work from home' },
  { value: 'half_day', label: 'Half-day leave' },
];

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
}

function formatDate(value) {
  return new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' });
}

function leaveEtag(request) {
  return `"leave-${request._id}-v${request.version}"`;
}

function taskEtag(task) {
  return `"task-${task._id}-v${task.version}"`;
}

async function loadProjectTasks(workspaceId, projectId) {
  const path = `/workspaces/${workspaceId}/projects/${projectId}/tasks`;
  const firstPage = await api.get(path, { params: { page: 1, limit: 100 } });
  const remainingPages = firstPage.data.pagination.totalPages - 1;
  const pages = await Promise.all(
    Array.from({ length: remainingPages }, (_, index) => (
      api.get(path, { params: { page: index + 2, limit: 100 } })
    )),
  );
  return [
    ...firstPage.data.data,
    ...pages.flatMap((response) => response.data.data),
  ];
}

function JobTitleSelect({ value, onChange }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Select a job title</option>
      {value && !jobTitles.includes(value) && <option value={value}>{value}</option>}
      {jobTitles.map((jobTitle) => (
        <option key={jobTitle} value={jobTitle}>{jobTitle}</option>
      ))}
    </select>
  );
}

function StatCard({ label, value, tone = 'default' }) {
  return (
    <article className={`stat-card stat-card-${tone}`}>
      <span>{label}</span>
      <strong>{value ?? '—'}</strong>
    </article>
  );
}

function PerformanceFeedbackPanel({ workspaceId, members, tasks, role, user }) {
  const canWrite = ['super_admin', 'owner', 'manager'].includes(role);
  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(role);
  const subjects = role === 'manager'
    ? members.filter((member) => member.role === 'employee' && member.managerId === user?.id)
    : canWrite
      ? members
      : members.filter((member) => member.user.id === user?.id);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [from, setFrom] = useState(() => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - 364);
    return date.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [result, setResult] = useState(null);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackNotice, setFeedbackNotice] = useState('');
  const [loadingFeedback, setLoadingFeedback] = useState(false);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [responseDrafts, setResponseDrafts] = useState({});
  const [form, setForm] = useState({
    category: 'coaching',
    rating: '3',
    evidence: '',
    expectation: '',
    impact: '',
    nextAction: '',
    reviewAt: '',
    taskId: '',
    reason: '',
  });
  const selectedMember = subjects.find((member) => member.user.id === selectedMemberId);
  const relatedTasks = tasks.filter((task) => (
    task.assigneeId === selectedMemberId || task.createdBy === selectedMemberId
  ));

  useEffect(() => {
    if (!subjects.length) {
      setSelectedMemberId('');
      return;
    }
    if (!subjects.some((member) => member.user.id === selectedMemberId)) {
      setSelectedMemberId(subjects[0].user.id);
    }
  }, [selectedMemberId, subjects]);

  useEffect(() => {
    if (!workspaceId || !selectedMemberId || !from || !to) {
      setResult(null);
      return undefined;
    }
    let active = true;
    setLoadingFeedback(true);
    setFeedbackError('');
    api.get(`/workspaces/${workspaceId}/members/${selectedMemberId}/feedback`, {
      params: { from, to, page: 1, limit: 100 },
    })
      .then(({ data }) => {
        if (active) setResult(data);
      })
      .catch((requestError) => {
        if (active) setFeedbackError(requestMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingFeedback(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, selectedMemberId, from, to, refreshKey]);

  async function submitFeedback(event) {
    event.preventDefault();
    if (!selectedMemberId) return;
    setSavingFeedback(true);
    setFeedbackError('');
    setFeedbackNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/members/${selectedMemberId}/feedback`, {
        category: form.category,
        rating: Number(form.rating),
        evidence: form.evidence,
        expectation: form.expectation,
        impact: form.impact,
        nextAction: form.nextAction,
        reviewAt: form.reviewAt ? `${form.reviewAt}T00:00:00.000Z` : null,
        taskId: form.taskId || null,
        ...(isWorkspaceAdmin ? { reason: form.reason } : {}),
      });
      setForm({
        category: 'coaching',
        rating: '3',
        evidence: '',
        expectation: '',
        impact: '',
        nextAction: '',
        reviewAt: '',
        taskId: '',
        reason: '',
      });
      setFeedbackNotice('Feedback saved.');
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setFeedbackError(requestMessage(requestError));
    } finally {
      setSavingFeedback(false);
    }
  }

  async function submitResponse(feedbackId) {
    const message = (responseDrafts[feedbackId] ?? '').trim();
    if (!message) return;
    setSavingFeedback(true);
    setFeedbackError('');
    setFeedbackNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/feedback/${feedbackId}/responses`, { message });
      setResponseDrafts((drafts) => ({ ...drafts, [feedbackId]: '' }));
      setFeedbackNotice('Your response was added.');
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setFeedbackError(requestMessage(requestError));
    } finally {
      setSavingFeedback(false);
    }
  }

  return (
    <section className="feedback-panel">
      <div className="feedback-panel-heading">
        <div>
          <p className="eyebrow">PERFORMANCE & COACHING</p>
          <h2>Feedback and ratings</h2>
          <p className="muted-copy">
            Ratings are the average of written feedback entries in the selected period, not an automated ranking.
            Taking back or reassigning a task does not change this rating; add separate evidence-based feedback if warranted.
          </p>
        </div>
      </div>

      <div className="feedback-filters">
        <label>
          Employee
          <select
            value={selectedMemberId}
            onChange={(event) => setSelectedMemberId(event.target.value)}
            disabled={subjects.length === 0 || !canWrite}
          >
            {subjects.map((member) => (
              <option value={member.user.id} key={member.user.id}>{member.user.name}</option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} min={from} max={new Date().toISOString().slice(0, 10)} onChange={(event) => setTo(event.target.value)} />
        </label>
      </div>

      {!subjects.length ? (
        <p className="empty-state">
          {role === 'manager'
            ? 'No direct employee reports are assigned to you yet.'
            : 'No workspace members are available.'}
        </p>
      ) : (
        <>
          <div className="feedback-summary" aria-live="polite">
            <div>
              <span>Average rating</span>
              <strong>{result?.summary?.averageRating ?? '—'} / 5</strong>
            </div>
            <div>
              <span>Feedback entries</span>
              <strong>{result?.summary?.count ?? 0}</strong>
            </div>
            {selectedMember && <span className="muted-copy">For {selectedMember.user.name}</span>}
          </div>

          {canWrite && selectedMember && (
            <form className="inline-form feedback-create-form" onSubmit={submitFeedback}>
              <h3>Add feedback</h3>
              <div className="feedback-form-grid">
                <label>
                  Type
                  <select
                    value={form.category}
                    onChange={(event) => setForm({ ...form, category: event.target.value })}
                  >
                    <option value="recognition">Recognition</option>
                    <option value="coaching">Coaching</option>
                    <option value="concern">Concern</option>
                  </select>
                </label>
                <label>
                  Rating
                  <select
                    value={form.rating}
                    onChange={(event) => setForm({ ...form, rating: event.target.value })}
                  >
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <option value={rating} key={rating}>{rating} / 5</option>
                    ))}
                  </select>
                </label>
                <label>
                  Related task <span className="optional-label">Optional</span>
                  <select
                    value={form.taskId}
                    onChange={(event) => setForm({ ...form, taskId: event.target.value })}
                  >
                    <option value="">No linked task</option>
                    {relatedTasks.map((task) => (
                      <option value={task._id} key={task._id}>{task.title}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Review date <span className="optional-label">Optional</span>
                  <input
                    type="date"
                    value={form.reviewAt}
                    onChange={(event) => setForm({ ...form, reviewAt: event.target.value })}
                  />
                </label>
              </div>
              <label>
                Observable work evidence
                <textarea
                  required
                  minLength={10}
                  maxLength={1000}
                  rows={3}
                  value={form.evidence}
                  onChange={(event) => setForm({ ...form, evidence: event.target.value })}
                />
              </label>
              <label>
                Expectation
                <textarea
                  required
                  minLength={2}
                  maxLength={500}
                  rows={2}
                  value={form.expectation}
                  onChange={(event) => setForm({ ...form, expectation: event.target.value })}
                />
              </label>
              <label>
                Impact on work
                <textarea
                  required
                  minLength={2}
                  maxLength={500}
                  rows={2}
                  value={form.impact}
                  onChange={(event) => setForm({ ...form, impact: event.target.value })}
                />
              </label>
              <label>
                Agreed next action or support
                <textarea
                  required
                  minLength={2}
                  maxLength={500}
                  rows={2}
                  value={form.nextAction}
                  onChange={(event) => setForm({ ...form, nextAction: event.target.value })}
                />
              </label>
              {isWorkspaceAdmin && (
                <label>
                  Reason for workspace-admin feedback
                  <textarea
                    required
                    minLength={10}
                    maxLength={500}
                    rows={2}
                    value={form.reason}
                    onChange={(event) => setForm({ ...form, reason: event.target.value })}
                  />
                </label>
              )}
              <p className="field-hint">Do not include leave reasons, health information, or other sensitive personal details.</p>
              <div className="form-actions">
                <button className="primary-button compact-button" type="submit" disabled={savingFeedback}>
                  {savingFeedback ? 'Saving…' : 'Save feedback'}
                </button>
              </div>
            </form>
          )}

          {feedbackError && <p className="form-error" role="alert">{feedbackError}</p>}
          {feedbackNotice && <p className="member-notice" role="status">{feedbackNotice}</p>}
          {loadingFeedback ? (
            <p className="empty-state">Loading feedback…</p>
          ) : result?.data?.length ? (
            <div className="feedback-list">
              {result.data.map((entry) => (
                <article className="feedback-card" key={entry._id}>
                  <div className="feedback-card-heading">
                    <div>
                      <strong>{entry.category} · {entry.rating} / 5</strong>
                      <span>
                        By {entry.authorId?.name ?? 'Workspace manager'} · {formatDate(entry.createdAt)}
                        {entry.taskId?.title ? ` · ${entry.taskId.title}` : ''}
                      </span>
                    </div>
                    <span className={`feedback-category feedback-category-${entry.category}`}>{entry.category}</span>
                  </div>
                  <dl className="feedback-details">
                    <div><dt>Evidence</dt><dd>{entry.evidence}</dd></div>
                    <div><dt>Expectation</dt><dd>{entry.expectation}</dd></div>
                    <div><dt>Impact</dt><dd>{entry.impact}</dd></div>
                    <div><dt>Next action</dt><dd>{entry.nextAction}</dd></div>
                  </dl>
                  {entry.reviewAt && <p className="muted-copy">Review by {formatDate(entry.reviewAt)}</p>}
                  {entry.responses?.map((response, index) => (
                    <p className="feedback-response" key={`${entry._id}-response-${index}`}>
                      Employee response: {response.message}
                    </p>
                  ))}
                  {selectedMemberId === user?.id && (
                    <div className="feedback-response-form">
                      <label>
                        Your response
                        <textarea
                          rows={2}
                          maxLength={1000}
                          value={responseDrafts[entry._id] ?? ''}
                          onChange={(event) => setResponseDrafts((drafts) => ({
                            ...drafts,
                            [entry._id]: event.target.value,
                          }))}
                        />
                      </label>
                      <button
                        className="text-button"
                        type="button"
                        disabled={savingFeedback || !(responseDrafts[entry._id] ?? '').trim()}
                        onClick={() => submitResponse(entry._id)}
                      >
                        Add response
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-state">No feedback was recorded in this period.</p>
          )}
        </>
      )}
    </section>
  );
}

function ReportingGraphNode({ member, members, ancestorIds = [] }) {
  const memberId = member.user.id;
  if (ancestorIds.includes(memberId)) return null;
  const nextAncestors = [...ancestorIds, memberId];
  const reports = members.filter(
    (candidate) => candidate.managerId === memberId && !nextAncestors.includes(candidate.user.id),
  );

  return (
    <li className="reporting-chart-node">
      <article className="reporting-chart-person">
        <strong>{member.user.name}</strong>
        <span>{member.jobTitle || member.role?.replace(/_/g, ' ') || 'Role not assigned'}</span>
      </article>
      {reports.length > 0 && (
        <ul className={`reporting-chart-children${reports.length > 1 ? ' has-multiple-reports' : ''}`}>
          {reports.map((report) => (
            <ReportingGraphNode
              key={report.user.id}
              member={report}
              members={members}
              ancestorIds={nextAncestors}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function HierarchyNode({
  member,
  members,
  isSuperAdmin,
  isManager,
  currentUserId,
  managerDrafts,
  roleDrafts,
  jobTitleDrafts,
  managerMessages,
  managerSavingId,
  onManagerDraftChange,
  onRoleDraftChange,
  onJobTitleDraftChange,
  onSaveMember,
  onRemoveReportingLine,
  ancestorIds = [],
}) {
  const memberId = member.user.id;
  if (ancestorIds.includes(memberId)) return null;
  const nextAncestors = [...ancestorIds, memberId];
  const manager = members.find((candidate) => candidate.user.id === member.managerId);
  const selectedManagerId = managerDrafts[memberId] ?? member.managerId ?? '';
  const selectedRole = roleDrafts[memberId] ?? member.role ?? 'employee';
  const selectedJobTitle = jobTitleDrafts[memberId] ?? member.jobTitle ?? '';
  const hasManagerDraft = managerDrafts[memberId] !== undefined
    && managerDrafts[memberId] !== (member.managerId ?? '');
  const hasJobTitleDraft = jobTitleDrafts[memberId] !== undefined
    && jobTitleDrafts[memberId] !== (member.jobTitle ?? '');
  const hasRoleDraft = roleDrafts[memberId] !== undefined
    && roleDrafts[memberId] !== member.role;
  const canEditThisMember = isSuperAdmin || (
    isManager && member.role === 'employee' && member.managerId === currentUserId
  );
  const canEditThisManager = canEditThisMember && member.role !== 'super_admin';
  const reports = members.filter(
    (candidate) => candidate.managerId === memberId && !nextAncestors.includes(candidate.user.id),
  );
  return (
    <li className="hierarchy-node">
      <div className="hierarchy-person">
        <div>
          <strong>{member.user.name}</strong>
          <span className="hierarchy-job-title">{member.jobTitle || member.role?.replace(/_/g, ' ') || 'Role not assigned'}</span>
          <span>{member.user.email}</span>
          <span className="hierarchy-reporting-line">
            {manager
              ? `Reports to ${manager.user.name}`
              : member.role === 'super_admin'
                ? 'Top-level administrator'
                : member.managerId
                  ? 'Reporting manager unavailable'
                  : 'No manager assigned'}
          </span>
          {reports.length > 0 && (
            <span className="hierarchy-reporting-line">
              Manages {reports.length} direct report{reports.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
        <span className={member.user.active ? 'role-badge' : 'role-badge is-inactive'}>
          {member.user.active
            ? `Access: ${member.role?.replace(/_/g, ' ') ?? 'role not assigned'}`
            : `Access: ${member.role?.replace(/_/g, ' ') ?? 'role not assigned'} · inactive`}
        </span>
      </div>
      {canEditThisMember && (
        <div className="hierarchy-manager-control">
          {isSuperAdmin && member.role !== 'super_admin' && (
            <label>
              Workspace role
              <select
                value={selectedRole}
                onChange={(event) => onRoleDraftChange(memberId, event.target.value)}
              >
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
                <option value="owner">Owner</option>
                <option value="it_admin">IT admin</option>
                <option value="procurement">Procurement</option>
                <option value="finance">Finance</option>
              </select>
            </label>
          )}
          {canEditThisManager && (
            <label>
              Reports to
              <select
                value={selectedManagerId}
                onChange={(event) => onManagerDraftChange(memberId, event.target.value)}
              >
                <option value="">No manager assigned</option>
                {members
                  .filter((candidate) => candidate.user.active
                    && candidate.user.id !== memberId
                    && ['super_admin', 'owner', 'manager'].includes(candidate.role))
                  .map((candidate) => (
                    <option key={candidate.user.id} value={candidate.user.id}>
                      {candidate.user.name} · {candidate.jobTitle || candidate.role.replace(/_/g, ' ')}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            Job title
            <JobTitleSelect
              value={selectedJobTitle}
              onChange={(jobTitle) => onJobTitleDraftChange(memberId, jobTitle)}
            />
          </label>
          {(hasManagerDraft || hasRoleDraft || hasJobTitleDraft) && (
            <button
              className="retry-button"
              type="button"
              disabled={managerSavingId === memberId}
              onClick={() => onSaveMember(member)}
            >
              {managerSavingId === memberId ? 'Saving…' : 'Save member details'}
            </button>
          )}
          {isManager && member.managerId === currentUserId && (
            <button
              className="text-button"
              type="button"
              disabled={managerSavingId === memberId}
              onClick={() => onRemoveReportingLine(member)}
            >
              Remove from hierarchy
            </button>
          )}
          {managerMessages[memberId] && (
            <p className="task-row-message" role="status">{managerMessages[memberId]}</p>
          )}
        </div>
      )}
      {reports.length > 0 && (
        <ul className="hierarchy-children">
          {reports.map((report) => (
            <HierarchyNode
              key={report.user.id}
              member={report}
              members={members}
              isSuperAdmin={isSuperAdmin}
              isManager={isManager}
              currentUserId={currentUserId}
              managerDrafts={managerDrafts}
              roleDrafts={roleDrafts}
              jobTitleDrafts={jobTitleDrafts}
              managerMessages={managerMessages}
              managerSavingId={managerSavingId}
              onManagerDraftChange={onManagerDraftChange}
              onRoleDraftChange={onRoleDraftChange}
              onJobTitleDraftChange={onJobTitleDraftChange}
              onSaveMember={onSaveMember}
              onRemoveReportingLine={onRemoveReportingLine}
              ancestorIds={nextAncestors}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { projectId: routeProjectId } = useParams();
  const [searchParams] = useSearchParams();
  const activeView = location.pathname.slice(1).split('/')[0] || 'dashboard';
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [projectDetail, setProjectDetail] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [summary, setSummary] = useState(null);
  const [projectFilter, setProjectFilter] = useState('');
  const [statusDrafts, setStatusDrafts] = useState({});
  const [assigneeDrafts, setAssigneeDrafts] = useState({});
  const [managerDrafts, setManagerDrafts] = useState({});
  const [roleDrafts, setRoleDrafts] = useState({});
  const [jobTitleDrafts, setJobTitleDrafts] = useState({});
  const [managerMessages, setManagerMessages] = useState({});
  const [managerSavingId, setManagerSavingId] = useState('');
  const [taskBusyId, setTaskBusyId] = useState('');
  const [rowMessages, setRowMessages] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [creatingProject, setCreatingProject] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [creatingLeave, setCreatingLeave] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [savingMember, setSavingMember] = useState(false);
  const [invitationLink, setInvitationLink] = useState(null);
  const [invitationCopied, setInvitationCopied] = useState(false);
  const [memberNotice, setMemberNotice] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [memberCandidates, setMemberCandidates] = useState([]);
  const [memberSearchMessage, setMemberSearchMessage] = useState('');
  const [searchingCandidates, setSearchingCandidates] = useState(false);
  const [leaveBusyId, setLeaveBusyId] = useState('');
  const [leaveMessages, setLeaveMessages] = useState({});
  const [leaveImpacts, setLeaveImpacts] = useState({});
  const [approvalReasons, setApprovalReasons] = useState({});
  const [leaveForm, setLeaveForm] = useState({
    leaveType: 'annual',
    startDate: '',
    endDate: '',
    reason: '',
    halfDayPeriod: 'morning',
  });
  const [projectForm, setProjectForm] = useState({ name: '', description: '', memberIds: [] });
  const [memberForm, setMemberForm] = useState({
    name: '',
    email: '',
    role: 'employee',
    managerId: '',
    jobTitle: '',
  });
  const [taskForm, setTaskForm] = useState({
    title: '',
    projectId: '',
    priority: 'medium',
    dueDate: '',
    assigneeId: user?.id ?? '',
  });
  const workspace = useMemo(
    () => workspaces.find((item) => item.id === workspaceId),
    [workspaces, workspaceId],
  );
  const currentProject = routeProjectId
    ? (projectDetail?._id === routeProjectId
      ? projectDetail
      : projects.find((project) => project._id === routeProjectId))
    : null;
  const canAssignTasks = ['super_admin', 'owner', 'manager'].includes(workspace?.role);
  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(workspace?.role);
  const isSuperAdmin = workspace?.role === 'super_admin';
  const isManager = workspace?.role === 'manager';
  const canManageHierarchy = isSuperAdmin || isManager;
  const canCreateTasks = workspace?.role !== 'manager';
  const selectedProject = projects.find((project) => project._id === taskForm.projectId)
    ?? (projectDetail?._id === taskForm.projectId ? projectDetail : null);
  const assignableMembers = selectedProject
    ? members.filter((member) => member.user.active && member.role && selectedProject.memberIds.some(
      (memberId) => String(memberId) === member.user.id,
    ))
    : members.filter((member) => member.user.active && member.role);
  const memberIds = new Set(members.map((member) => member.user.id));
  const hierarchyRoots = members.filter(
    (member) => !member.managerId || !memberIds.has(member.managerId),
  );

  useEffect(() => {
    let active = true;
    api.get('/workspaces')
      .then(({ data }) => {
        if (!active) return;
        const available = data.data;
        setWorkspaces(available);
        setWorkspaceId((current) => current || available[0]?.id || '');
      })
      .catch((loadError) => {
        if (active) setError(requestMessage(loadError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setProjects([]);
      setTasks([]);
      setMembers([]);
      setLeaveRequests([]);
      setSummary(null);
      return undefined;
    }

    let active = true;
    setLoading(true);
    const taskParams = {
      ...(projectFilter ? { projectId: projectFilter } : {}),
      ...(activeView === 'tasks' && searchParams.get('assigneeId')
        ? { assigneeId: searchParams.get('assigneeId') }
        : {}),
      limit: 100,
    };
    const needsTasks = ['dashboard', 'tasks', 'performance'].includes(activeView) || Boolean(routeProjectId);
    const needsMembers = ['tasks', 'team'].includes(activeView)
      || activeView === 'performance'
      || Boolean(routeProjectId)
      || (activeView === 'projects' && isSuperAdmin);
    Promise.all([
      api.get(`/workspaces/${workspaceId}/projects`),
      needsTasks
        ? routeProjectId
          ? loadProjectTasks(workspaceId, routeProjectId)
          : api.get(`/workspaces/${workspaceId}/tasks`, { params: taskParams })
        : Promise.resolve(null),
      routeProjectId
        ? api.get(`/workspaces/${workspaceId}/projects/${routeProjectId}`)
        : Promise.resolve(null),
      activeView === 'dashboard'
        ? api.get(`/workspaces/${workspaceId}/dashboard/summary`)
        : Promise.resolve(null),
      needsMembers
        ? api.get(`/workspaces/${workspaceId}/members`)
        : Promise.resolve(null),
      activeView === 'leave'
        ? api.get(`/workspaces/${workspaceId}/leave-requests`)
        : Promise.resolve(null),
    ])
      .then(([projectResponse, taskResponse, projectDetailResponse, summaryResponse, memberResponse, leaveResponse]) => {
        if (!active) return;
        setProjects(projectResponse.data.data);
        setProjectDetail(projectDetailResponse?.data.data ?? null);
        setTasks(Array.isArray(taskResponse) ? taskResponse : taskResponse?.data.data ?? []);
        setSummary(summaryResponse?.data.data ?? null);
        setLeaveRequests(leaveResponse?.data.data ?? []);
        setMembers(memberResponse?.data.data ?? []);
        setError('');
      })
      .catch((loadError) => {
        if (active) setError(requestMessage(loadError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, projectFilter, activeView, routeProjectId, searchParams, isSuperAdmin]);

  useEffect(() => {
    const requestedProject = routeProjectId
      ?? (activeView === 'tasks' ? searchParams.get('project') : '')
      ?? '';
    setProjectFilter((current) => (current === requestedProject ? current : requestedProject));
  }, [activeView, routeProjectId, searchParams]);

  async function refreshData() {
    if (!workspaceId) return;
    const taskParams = {
      ...(projectFilter ? { projectId: projectFilter } : {}),
      ...(activeView === 'tasks' && searchParams.get('assigneeId')
        ? { assigneeId: searchParams.get('assigneeId') }
        : {}),
      limit: 100,
    };
    const needsTasks = ['dashboard', 'tasks', 'performance'].includes(activeView) || Boolean(routeProjectId);
    const needsMembers = ['tasks', 'team'].includes(activeView)
      || activeView === 'performance'
      || Boolean(routeProjectId)
      || (activeView === 'projects' && isSuperAdmin);
    const [projectResponse, taskResponse, projectDetailResponse, summaryResponse, memberResponse, leaveResponse] = await Promise.all([
      api.get(`/workspaces/${workspaceId}/projects`),
      needsTasks
        ? routeProjectId
          ? loadProjectTasks(workspaceId, routeProjectId)
          : api.get(`/workspaces/${workspaceId}/tasks`, { params: taskParams })
        : Promise.resolve(null),
      routeProjectId
        ? api.get(`/workspaces/${workspaceId}/projects/${routeProjectId}`)
        : Promise.resolve(null),
      activeView === 'dashboard'
        ? api.get(`/workspaces/${workspaceId}/dashboard/summary`)
        : Promise.resolve(null),
      needsMembers
        ? api.get(`/workspaces/${workspaceId}/members`)
        : Promise.resolve(null),
      activeView === 'leave'
        ? api.get(`/workspaces/${workspaceId}/leave-requests`)
        : Promise.resolve(null),
    ]);
    setProjects(projectResponse.data.data);
    setProjectDetail(projectDetailResponse?.data.data ?? null);
    setTasks(Array.isArray(taskResponse) ? taskResponse : taskResponse?.data.data ?? []);
    setSummary(summaryResponse?.data.data ?? null);
    setMembers(memberResponse?.data.data ?? []);
    setLeaveRequests(leaveResponse?.data.data ?? []);
  }

  async function handleLogout() {
    try {
      await logout();
      navigate('/login');
    } catch (logoutError) {
      setError(requestMessage(logoutError));
    }
  }

  async function handleCreateProject(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/workspaces/${workspaceId}/projects`, projectForm);
      setProjectForm({ name: '', description: '', memberIds: [] });
      setCreatingProject(false);
    } catch (createError) {
      setError(requestMessage(createError));
      return;
    }
    try {
      await refreshData();
    } catch (refreshError) {
      setError(`Project created, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
    }
  }

  async function handleCreateTask(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/workspaces/${workspaceId}/tasks`, {
        title: taskForm.title,
        projectId: taskForm.projectId || null,
        priority: taskForm.priority,
        dueDate: taskForm.dueDate || null,
        assigneeId: canAssignTasks ? (taskForm.assigneeId || null) : user.id,
      });
      setTaskForm({
        title: '',
        projectId: projectFilter,
        priority: 'medium',
        dueDate: '',
        assigneeId: user.id,
      });
      setCreatingTask(false);
    } catch (createError) {
      setError(requestMessage(createError));
      return;
    }
    try {
      await refreshData();
    } catch (refreshError) {
      setError(`Task created, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
    }
  }

  async function handleAddMember(event) {
    event.preventDefault();
    setSavingMember(true);
    setError('');
    setMemberNotice('');
    setInvitationLink(null);
    try {
      const { data } = await api.post(`/workspaces/${workspaceId}/members`, {
        ...memberForm,
        managerId: memberForm.managerId || undefined,
      });
      setMemberForm({ name: '', email: '', role: 'employee', managerId: '', jobTitle: '' });
      setAddingMember(false);
      if (data.data.invitationUrl) {
        setInvitationLink(data.data);
        setInvitationCopied(false);
      } else {
        setMemberNotice(`${data.data.user.name} already has a TaskFlow account and was added to this workspace.`);
        try {
          await refreshData();
        } catch (refreshError) {
          setError(`Member added, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
        }
      }
    } catch (addError) {
      setError(requestMessage(addError));
    } finally {
      setSavingMember(false);
    }
  }

  async function searchMemberCandidates() {
    const search = memberSearch.trim();
    if (search.length < 2) {
      setMemberSearchMessage('Enter at least two characters to search.');
      setMemberCandidates([]);
      return;
    }
    setSearchingCandidates(true);
    setMemberSearchMessage('');
    try {
      const { data } = await api.get(`/workspaces/${workspaceId}/member-candidates`, {
        params: { search },
      });
      setMemberCandidates(data.data);
      setMemberSearchMessage(
        data.data.length ? '' : 'No unassigned registered account matched. Enter a name and email to create an invitation.',
      );
    } catch (searchError) {
      setMemberSearchMessage(requestMessage(searchError));
      setMemberCandidates([]);
    } finally {
      setSearchingCandidates(false);
    }
  }

  async function copyInvitationLink() {
    try {
      await navigator.clipboard.writeText(invitationLink.invitationUrl);
      setInvitationCopied(true);
    } catch {
      setInvitationCopied(false);
      setError('Clipboard access is unavailable. Select the invitation link to copy it manually.');
    }
  }

  async function saveMemberDetails(member) {
    const userId = member.user.id;
    const updates = {};
    if (managerDrafts[userId] !== undefined) {
      updates.managerId = managerDrafts[userId] || null;
    }
    if (jobTitleDrafts[userId] !== undefined) {
      updates.jobTitle = jobTitleDrafts[userId];
    }
    if (roleDrafts[userId] !== undefined) {
      updates.role = roleDrafts[userId];
    }
    if (Object.keys(updates).length === 0) return;
    setManagerSavingId(userId);
    setManagerMessages((messages) => ({ ...messages, [userId]: '' }));
    try {
      await api.patch(`/workspaces/${workspaceId}/members/${userId}`, updates);
      setManagerDrafts((drafts) => {
        const next = { ...drafts };
        delete next[userId];
        return next;
      });
      setJobTitleDrafts((drafts) => {
        const next = { ...drafts };
        delete next[userId];
        return next;
      });
      setRoleDrafts((drafts) => {
        const next = { ...drafts };
        delete next[userId];
        return next;
      });
      try {
        await refreshData();
      } catch (refreshError) {
        setManagerMessages((messages) => ({
          ...messages,
          [userId]: `Reporting line saved, but the hierarchy could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (saveError) {
      setManagerMessages((messages) => ({ ...messages, [userId]: requestMessage(saveError) }));
    } finally {
      setManagerSavingId('');
    }
  }

  async function removeReportingLine(member) {
    const userId = member.user.id;
    setManagerSavingId(userId);
    setManagerMessages((messages) => ({ ...messages, [userId]: '' }));
    try {
      await api.patch(`/workspaces/${workspaceId}/members/${userId}`, { managerId: null });
      try {
        await refreshData();
        setManagerMessages((messages) => ({
          ...messages,
          [userId]: 'Reporting line removed. Workspace access remains active.',
        }));
      } catch (refreshError) {
        setManagerMessages((messages) => ({
          ...messages,
          [userId]: `Reporting line removed, but the hierarchy could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (removeError) {
      setManagerMessages((messages) => ({ ...messages, [userId]: requestMessage(removeError) }));
    } finally {
      setManagerSavingId('');
    }
  }

  async function handleCreateLeaveRequest(event) {
    event.preventDefault();
    setLeaveBusyId('create');
    setError('');
    try {
      const { data } = await api.post(
        `/workspaces/${workspaceId}/leave-requests`,
        {
          ...leaveForm,
          halfDayPeriod: leaveForm.leaveType === 'half_day' ? leaveForm.halfDayPeriod : undefined,
        },
      );
      setLeaveForm({
        leaveType: 'annual',
        startDate: '',
        endDate: '',
        reason: '',
        halfDayPeriod: 'morning',
      });
      setCreatingLeave(false);
      try {
        await api.post(
          `/workspaces/${workspaceId}/leave-requests/${data.data._id}/submit`,
          {},
          { headers: { 'If-Match': leaveEtag(data.data) } },
        );
        setLeaveMessages((messages) => ({ ...messages, [data.data._id]: '' }));
      } catch (submitError) {
        setLeaveMessages((messages) => ({
          ...messages,
          [data.data._id]: `Draft saved, but it could not be submitted: ${requestMessage(submitError)}`,
        }));
      }
      try {
        await refreshData();
      } catch (refreshError) {
        setError(`Leave request saved, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
      }
    } catch (createError) {
      setError(requestMessage(createError));
    } finally {
      setLeaveBusyId('');
    }
  }

  async function updateLeaveRequest(request, action) {
    const busyKey = `${request._id}:${action}`;
    setLeaveBusyId(busyKey);
    setLeaveMessages((messages) => ({ ...messages, [request._id]: '' }));
    const body = action === 'reject' || action === 'approve'
      ? { reason: approvalReasons[request._id] ?? '' }
      : {};
    try {
      await api.post(
        `/workspaces/${workspaceId}/leave-requests/${request._id}/${action}`,
        body,
        { headers: { 'If-Match': leaveEtag(request) } },
      );
      try {
        await refreshData();
      } catch (refreshError) {
        setLeaveMessages((messages) => ({
          ...messages,
          [request._id]: `Request updated, but the workspace could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (actionError) {
      setLeaveMessages((messages) => ({
        ...messages,
        [request._id]: requestMessage(actionError),
      }));
      if (actionError.response?.status === 409) {
        try {
          await refreshData();
        } catch (refreshError) {
          setLeaveMessages((messages) => ({
            ...messages,
            [request._id]: `${requestMessage(actionError)} ${requestMessage(refreshError)}`,
          }));
        }
      }
    } finally {
      setLeaveBusyId('');
    }
  }

  async function loadLeaveImpact(request) {
    const busyKey = `${request._id}:impact`;
    setLeaveBusyId(busyKey);
    setLeaveMessages((messages) => ({ ...messages, [request._id]: '' }));
    try {
      const { data } = await api.get(
        `/workspaces/${workspaceId}/leave-requests/${request._id}/impact`,
      );
      setLeaveImpacts((impacts) => ({ ...impacts, [request._id]: data.data }));
    } catch (impactError) {
      setLeaveMessages((messages) => ({
        ...messages,
        [request._id]: requestMessage(impactError),
      }));
    } finally {
      setLeaveBusyId('');
    }
  }

  async function saveTaskStatus(task, status) {
    setTaskBusyId(task._id);
    setStatusDrafts((drafts) => ({ ...drafts, [task._id]: status }));
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/tasks/${task._id}/status`,
        { status },
        { headers: { 'If-Match': taskEtag(task) } },
      );
      setTasks((current) => current.map((item) => (item._id === task._id ? data.data : item)));
      setStatusDrafts((drafts) => {
        const next = { ...drafts };
        delete next[task._id];
        return next;
      });
      setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
      try {
        await refreshData();
      } catch (refreshError) {
        setRowMessages((messages) => ({
          ...messages,
          [task._id]: `Status saved, but the workspace could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (updateError) {
      if (updateError.response?.status === 409) {
        try {
          await refreshData();
          setRowMessages((messages) => ({
            ...messages,
            [task._id]: 'This task changed elsewhere. Your selection is saved; review the latest task and retry.',
          }));
        } catch (refreshError) {
          setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(refreshError) }));
        }
      } else {
        setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(updateError) }));
      }
    } finally {
      setTaskBusyId('');
    }
  }

  async function saveTaskAssignee(task, assigneeId) {
    setTaskBusyId(task._id);
    setAssigneeDrafts((drafts) => ({ ...drafts, [task._id]: assigneeId }));
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
    let updatedTask;
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/tasks/${task._id}/assignee`,
        { assigneeId: assigneeId || null },
        { headers: { 'If-Match': taskEtag(task) } },
      );
      updatedTask = data.data;
    } catch (assignError) {
      if (assignError.response?.status === 409) {
        try {
          await refreshData();
          setRowMessages((messages) => ({
            ...messages,
            [task._id]: 'This task changed elsewhere. Your assignee selection is saved; review the latest task and retry.',
          }));
        } catch (refreshError) {
          setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(refreshError) }));
        }
      } else {
        setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(assignError) }));
      }
      setTaskBusyId('');
      return;
    }

    setTasks((current) => current.map((item) => (item._id === task._id ? updatedTask : item)));
    setAssigneeDrafts((drafts) => {
      const next = { ...drafts };
      delete next[task._id];
      return next;
    });
    try {
      await refreshData();
    } catch (refreshError) {
      setRowMessages((messages) => ({
        ...messages,
        [task._id]: `Assignee saved, but the workspace could not be refreshed: ${requestMessage(refreshError)}`,
      }));
    }
    setTaskBusyId('');
  }

  const visibleTasks = tasks.filter((task) => !task.archivedAt);
  const myLeaveRequests = leaveRequests.filter((request) => request.employeeId === user?.id);
  const approvalsToReview = leaveRequests.filter(
    (request) => request.status === 'pending'
      && (request.approverId === user?.id || isSuperAdmin)
      && request.employeeId !== user?.id,
  );

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="brand" to="/dashboard">TaskFlow</Link>
        <div className="header-actions">
          {workspaces.length > 0 && (
            <label className="workspace-picker">
              <span className="sr-only">Active workspace</span>
              <select
                value={workspaceId}
                onChange={(event) => {
                  setWorkspaceId(event.target.value);
                  setProjectFilter('');
                  setTaskForm((form) => ({ ...form, projectId: '', assigneeId: user?.id ?? '' }));
                  setProjectForm({ name: '', description: '', memberIds: [] });
                  setMemberForm({ name: '', email: '', role: 'employee', managerId: '', jobTitle: '' });
                  setMemberCandidates([]);
                  setMemberSearch('');
                  setInvitationLink(null);
                  setInvitationCopied(false);
                  setMemberNotice('');
                  setAssigneeDrafts({});
                  setManagerDrafts({});
                  setRoleDrafts({});
                  setJobTitleDrafts({});
                  setManagerMessages({});
                  setStatusDrafts({});
                  setRowMessages({});
                  setLeaveImpacts({});
                  setLeaveMessages({});
                }}
              >
                {workspaces.map((item) => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
          <button className="text-button" onClick={handleLogout}>Sign out</button>
        </div>
      </header>

      <div className="dashboard-shell">
        <aside className="dashboard-sidebar">
          <p className="eyebrow">WORKSPACE</p>
          <h2>{workspace?.name ?? 'Your team'}</h2>
          <p className="muted-copy">A focused view of projects and team work.</p>
          <nav className="workspace-nav" aria-label="Workspace navigation">
            <Link className={`workspace-nav-link ${activeView === 'dashboard' ? 'is-selected' : ''}`} to="/dashboard">Dashboard</Link>
            <Link className={`workspace-nav-link ${activeView === 'tasks' ? 'is-selected' : ''}`} to="/tasks">Tasks</Link>
            <Link className={`workspace-nav-link ${activeView === 'projects' ? 'is-selected' : ''}`} to="/projects">Projects</Link>
            <Link className={`workspace-nav-link ${activeView === 'team' ? 'is-selected' : ''}`} to="/team">Team</Link>
            <Link className={`workspace-nav-link ${activeView === 'performance' ? 'is-selected' : ''}`} to="/performance">Performance</Link>
            <Link className={`workspace-nav-link ${activeView === 'leave' ? 'is-selected' : ''}`} to="/leave">Leave</Link>
            <Link className="workspace-nav-link" to="/resources">Resources</Link>
            <Link className="workspace-nav-link" to="/account">My account</Link>
          </nav>
          <div className="sidebar-divider" />
          <p className="eyebrow">PROJECT TASKS</p>
          <Link className={`project-nav-item ${activeView === 'tasks' && !projectFilter ? 'is-selected' : ''}`} to="/tasks">
            <span className="project-dot all-projects-dot" /> All tasks
          </Link>
          {projects.map((project) => (
            <Link
              className={`project-nav-item ${projectFilter === project._id ? 'is-selected' : ''}`}
              key={project._id}
              to={`/tasks?project=${project._id}`}
            >
              <span className="project-dot" />
              <span className="project-nav-name">{project.name}</span>
            </Link>
          ))}
          {isSuperAdmin && activeView === 'projects' && !routeProjectId && (
            <button className="sidebar-add" onClick={() => setCreatingProject((open) => !open)}>
              <span aria-hidden="true">+</span> New project
            </button>
          )}
        </aside>

        <section className="dashboard-main">
          <div className="welcome-row">
            <div>
              <p className="eyebrow">{activeView === 'dashboard' ? 'TEAM OVERVIEW' : 'WORKSPACE'}</p>
              <h1>{routeProjectId && currentProject
                ? currentProject.name
                : ({
                dashboard: `Good work starts with clarity, ${user?.name?.split(' ')[0]}.`,
                tasks: 'Tasks',
                projects: 'Projects',
                team: 'Team',
                performance: 'Performance feedback',
                leave: 'Leave requests',
                  }[activeView] ?? 'Workspace')}</h1>
              <p className="intro">{{
                dashboard: 'Here’s what’s moving across your workspace today.',
                tasks: 'Review and update work across your workspace.',
                projects: 'Organize work into focused projects.',
                team: 'Manage workspace access and reporting lines.',
                performance: 'Review evidence-based ratings and coaching feedback.',
                leave: 'Manage your requests and assigned reviews.',
              }[activeView] ?? ''}</p>
            </div>
            {canCreateTasks && (activeView === 'dashboard' || activeView === 'tasks' || routeProjectId) && (
              <button
                className="primary-button compact-button"
                onClick={() => {
                  if (routeProjectId) {
                    setTaskForm((form) => ({ ...form, projectId: routeProjectId }));
                    setCreatingTask(true);
                    return;
                  }
                  setCreatingTask(true);
                  navigate('/tasks');
                }}
                disabled={!workspaceId}
              >
                <span aria-hidden="true">+</span> Create task
              </button>
            )}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          {!loading && workspaces.length === 0 && (
            <section className="empty-panel">
              <span className="empty-icon" aria-hidden="true">↗</span>
              <h2>You’re ready to join a workspace</h2>
              <p>Your account is active. Ask a workspace admin to add you to their team.</p>
            </section>
          )}

          {workspaceId && (
            <>
              {activeView === 'dashboard' && (
                <>
                  <div className="stats-grid">
                    <StatCard label="Active projects" value={summary?.activeProjects} />
                    <StatCard label="Open tasks" value={summary?.openTasks} tone="indigo" />
                    <StatCard label="Completed" value={summary?.completedTasks} tone="green" />
                    <StatCard label="Overdue" value={summary?.overdueTasks} tone="rose" />
                  </div>
                  <section className="analytics-grid" aria-label="Task analytics">
                    <article className="analytics-card">
                      <h2>Tasks by status</h2>
                      {taskStatuses.map((status) => {
                        const count = summary?.tasksByStatus?.[status.value] ?? 0;
                        const total = summary?.totalTasks ?? 0;
                        const percent = total ? (count / total) * 100 : 0;
                        return (
                          <div className="chart-row" key={status.value}>
                            <span>{status.label}</span>
                            <div className="chart-track" aria-hidden="true">
                              <span className={`chart-bar chart-bar-${status.value}`} style={{ width: `${percent}%` }} />
                            </div>
                            <strong>{count}</strong>
                          </div>
                        );
                      })}
                    </article>
                    <article className="analytics-card">
                      <h2>Tasks by priority</h2>
                      {priorities.map((priority) => {
                        const count = visibleTasks.filter((task) => task.priority === priority).length;
                        const total = visibleTasks.length;
                        const percent = total ? (count / total) * 100 : 0;
                        return (
                          <div className="chart-row" key={priority}>
                            <span>{priority}</span>
                            <div className="chart-track" aria-hidden="true">
                              <span className={`chart-bar chart-bar-${priority}`} style={{ width: `${percent}%` }} />
                            </div>
                            <strong>{count}</strong>
                          </div>
                        );
                      })}
                    </article>
                    <article className="analytics-card completion-card">
                      <h2>Completion</h2>
                      <strong>{summary?.totalTasks ? Math.round((summary.completedTasks / summary.totalTasks) * 100) : 0}%</strong>
                      <progress
                        max="100"
                        value={summary?.totalTasks ? (summary.completedTasks / summary.totalTasks) * 100 : 0}
                        aria-label="Task completion percentage"
                      />
                      <p className="muted-copy">{summary?.completedTasks ?? 0} of {summary?.totalTasks ?? 0} tasks completed</p>
                    </article>
                  </section>
                </>
              )}

              {activeView === 'performance' && (
                <PerformanceFeedbackPanel
                  workspaceId={workspaceId}
                  members={members}
                  tasks={visibleTasks}
                  role={workspace?.role}
                  user={user}
                />
              )}

              {activeView === 'team' && <section className="member-panel">
                <div className="member-panel-heading">
                  <div>
                    <p className="eyebrow">PEOPLE & REPORTING</p>
                    <h2>Organization hierarchy</h2>
                    <p className="muted-copy">Workspace access roles control permissions; job titles describe organizational positions.</p>
                  </div>
                  {canManageHierarchy && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => setAddingMember((open) => !open)}
                      disabled={savingMember}
                    >
                      {addingMember ? 'Close form' : 'Add member'}
                    </button>
                  )}
                </div>

                {canManageHierarchy && addingMember && (
                  <form className="inline-form member-create-form" onSubmit={handleAddMember}>
                    <p className="muted-copy member-form-help">
                      Search unassigned accounts by name or email. New accounts receive a seven-day password setup link.
                      {isManager && ' New employees will be added to your reporting line.'}
                    </p>
                    <div className="member-candidate-search">
                      <label htmlFor="member-search">Search registered accounts</label>
                      <div className="member-search-controls">
                        <input
                          id="member-search"
                          type="search"
                          maxLength={100}
                          placeholder="Name or email"
                          value={memberSearch}
                          onChange={(event) => setMemberSearch(event.target.value)}
                        />
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={searchingCandidates}
                          onClick={searchMemberCandidates}
                        >
                          {searchingCandidates ? 'Searching…' : 'Search'}
                        </button>
                      </div>
                      {memberSearchMessage && <p className="muted-copy" role="status">{memberSearchMessage}</p>}
                      {memberCandidates.length > 0 && (
                        <ul className="member-candidate-results">
                          {memberCandidates.map((candidate) => (
                            <li key={candidate.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setMemberForm((form) => ({
                                    ...form,
                                    name: candidate.name,
                                    email: candidate.email,
                                  }));
                                  setMemberCandidates([]);
                                  setMemberSearchMessage('Account selected. Complete the employee details below.');
                                }}
                              >
                                <strong>{candidate.name}</strong>
                                <span>{candidate.email}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <label>
                      Full name
                      <input
                        type="text"
                        autoComplete="name"
                        required
                        minLength={2}
                        maxLength={80}
                        value={memberForm.name}
                        onChange={(event) => setMemberForm({ ...memberForm, name: event.target.value })}
                      />
                    </label>
                    <label>
                      Work email
                      <input
                        type="email"
                        autoComplete="email"
                        required
                        maxLength={254}
                        value={memberForm.email}
                        onChange={(event) => setMemberForm({ ...memberForm, email: event.target.value })}
                      />
                    </label>
                    {isSuperAdmin && <label>
                      Workspace role
                      <select
                        value={memberForm.role}
                        onChange={(event) => setMemberForm({ ...memberForm, role: event.target.value })}
                      >
                        <option value="employee">Employee</option>
                        <option value="manager">Manager</option>
                        <option value="owner">Owner</option>
                        <option value="it_admin">IT admin</option>
                        <option value="procurement">Procurement</option>
                        <option value="finance">Finance</option>
                      </select>
                    </label>}
                    <label>
                      Job title <span className="optional-label">Optional; shown in the org chart</span>
                      <JobTitleSelect
                        value={memberForm.jobTitle}
                        onChange={(jobTitle) => setMemberForm({ ...memberForm, jobTitle })}
                      />
                    </label>
                    {isSuperAdmin && <label>
                      Reports to <span className="optional-label">Optional</span>
                      <select
                        value={memberForm.managerId}
                        onChange={(event) => setMemberForm({ ...memberForm, managerId: event.target.value })}
                      >
                        <option value="">No manager assigned</option>
                        {members
                          .filter((member) => member.user.active
                            && ['super_admin', 'owner', 'manager'].includes(member.role))
                          .map((manager) => (
                            <option key={manager.user.id} value={manager.user.id}>
                              {manager.user.name} · {manager.role.replace(/_/g, ' ')}
                            </option>
                          ))}
                      </select>
                    </label>}
                    <div className="form-actions">
                      <button className="text-button" type="button" onClick={() => setAddingMember(false)}>
                        Cancel
                      </button>
                      <button className="primary-button compact-button" type="submit" disabled={savingMember}>
                        {savingMember ? 'Adding…' : 'Add to workspace'}
                      </button>
                    </div>
                  </form>
                )}

                {invitationLink && (
                  <div className="invitation-result" role="status">
                    <strong>Invitation link created</strong>
                    <p>Share this link privately. It expires {new Date(invitationLink.expiresAt).toLocaleString()}.</p>
                    <label>
                      Secure password setup link
                      <input type="url" readOnly value={invitationLink.invitationUrl} onFocus={(event) => event.target.select()} />
                    </label>
                    <button className="text-button invitation-copy-button" type="button" onClick={copyInvitationLink}>
                      {invitationCopied ? 'Copied' : 'Copy link'}
                    </button>
                  </div>
                )}
                {memberNotice && <p className="member-notice" role="status">{memberNotice}</p>}

                {members.length === 0 ? (
                  <p className="empty-state">No workspace members are available.</p>
                ) : (
                  <>
                    <section className="reporting-reference" aria-label="Reporting graph reference">
                      <div className="reporting-reference-heading">
                        <h3>Reporting graph</h3>
                        <span>Reference only · lines show who reports to whom</span>
                      </div>
                      <div
                        className="reporting-chart-scroll"
                        role="region"
                        aria-label="Workspace reporting chart"
                        tabIndex={0}
                      >
                        <ul className="reporting-chart-roots">
                          {(hierarchyRoots.length > 0 ? hierarchyRoots : members).map((member) => (
                            <ReportingGraphNode
                              key={member.user.id}
                              member={member}
                              members={members}
                            />
                          ))}
                        </ul>
                      </div>
                    </section>
                    <h3 className="hierarchy-editor-title">Manage reporting lines</h3>
                    <ul className="hierarchy-tree" aria-label="Workspace reporting hierarchy editor">
                      {(hierarchyRoots.length > 0 ? hierarchyRoots : members).map((member) => (
                        <HierarchyNode
                          key={member.user.id}
                          member={member}
                          members={members}
                          isSuperAdmin={isSuperAdmin}
                          isManager={isManager}
                          currentUserId={user?.id}
                          managerDrafts={managerDrafts}
                          roleDrafts={roleDrafts}
                          jobTitleDrafts={jobTitleDrafts}
                          managerMessages={managerMessages}
                          managerSavingId={managerSavingId}
                          onManagerDraftChange={(userId, managerId) => setManagerDrafts((drafts) => ({
                            ...drafts,
                            [userId]: managerId,
                          }))}
                          onRoleDraftChange={(userId, role) => setRoleDrafts((drafts) => ({
                            ...drafts,
                            [userId]: role,
                          }))}
                          onJobTitleDraftChange={(userId, jobTitle) => setJobTitleDrafts((drafts) => ({
                            ...drafts,
                            [userId]: jobTitle,
                          }))}
                          onSaveMember={saveMemberDetails}
                          onRemoveReportingLine={removeReportingLine}
                        />
                      ))}
                    </ul>
                  </>
                )}
              </section>}

              {activeView === 'projects' && !routeProjectId && projects.length > 0 && (
                <section className="project-list-panel">
                  <div className="panel-heading">
                    <h2>Workspace projects</h2>
                    <span className="task-count">{projects.length} projects</span>
                  </div>
                  <div className="project-list">
                    {projects.map((project) => {
                      return (
                        <article className="project-list-card" key={project._id}>
                          <div>
                            <h3>{project.name}</h3>
                            <p className="muted-copy">{project.description || 'No project description.'}</p>
                          </div>
                          <span>{project.memberIds.length} team members</span>
                          <Link className="secondary-button" to={`/projects/${project._id}`}>Open project</Link>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {activeView === 'projects' && !routeProjectId && projects.length === 0 && !loading && (
                <section className="empty-panel">
                  <h2>No projects yet</h2>
                  <p>Create a project to organize related tasks.</p>
                </section>
              )}

              {activeView === 'projects' && !routeProjectId && isSuperAdmin && creatingProject && (
                <form className="inline-form project-create-form" onSubmit={handleCreateProject}>
                  <div>
                    <h2>Start a project</h2>
                    <p className="muted-copy project-form-help">Give the team a clear place to organize related work.</p>
                  </div>
                  <label>
                    Project name
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      value={projectForm.name}
                      onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })}
                    />
                  </label>
                  <label>
                    Description <span className="optional-label">Optional</span>
                    <input
                      maxLength={2000}
                      value={projectForm.description}
                      onChange={(event) => setProjectForm({ ...projectForm, description: event.target.value })}
                    />
                  </label>
                  <label>
                    Project members <span className="optional-label">Hold Ctrl to select multiple</span>
                    <select
                      multiple
                      size={Math.min(Math.max(members.length, 2), 6)}
                      value={projectForm.memberIds}
                      onChange={(event) => setProjectForm({
                        ...projectForm,
                        memberIds: Array.from(event.target.selectedOptions, (option) => option.value),
                      })}
                    >
                      {members.filter((member) => member.user.active && member.role).map((member) => (
                        <option key={member.user.id} value={member.user.id}>
                          {member.user.name} · {member.jobTitle || member.role?.replace(/_/g, ' ') || 'Role not assigned'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="muted-copy">Only project members can be assigned tasks in this project.</p>
                  <div className="form-actions">
                    <button className="text-button" type="button" onClick={() => setCreatingProject(false)}>Cancel</button>
                    <button className="primary-button compact-button" type="submit">Create project</button>
                  </div>
                </form>
              )}

              {canCreateTasks && (activeView === 'tasks' || routeProjectId) && creatingTask && (
                <form className="inline-form task-create-form" onSubmit={handleCreateTask}>
                  <div>
                    <h2>Add a task</h2>
                    <p className="muted-copy">Tasks are assigned to you by default. Managers can reassign them.</p>
                  </div>
                  <label className="task-title-field">
                    Task title
                    <input
                      required
                      minLength={2}
                      maxLength={160}
                      autoFocus
                      value={taskForm.title}
                      onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })}
                    />
                  </label>
                  <div className="task-form-grid">
                    <label>
                      Project
                      <select
                        value={taskForm.projectId}
                        onChange={(event) => {
                          const projectId = event.target.value;
                          const project = projects.find((item) => item._id === projectId);
                          const eligibleIds = project
                            ? project.memberIds.map(String)
                            : members.map((member) => member.user.id);
                          setTaskForm((form) => ({
                            ...form,
                            projectId,
                            assigneeId: eligibleIds.includes(form.assigneeId)
                              ? form.assigneeId
                              : (eligibleIds[0] ?? ''),
                          }));
                        }}
                      >
                        <option value="">No project</option>
                        {projects.map((project) => (
                          <option key={project._id} value={project._id}>{project.name}</option>
                        ))}
                      </select>
                    </label>
                    {canAssignTasks && (
                      <label>
                        Assign to
                        <select
                          value={taskForm.assigneeId}
                          onChange={(event) => setTaskForm({ ...taskForm, assigneeId: event.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {assignableMembers.map((member) => (
                            <option key={member.user.id} value={member.user.id}>
                              {member.user.name} · {member.jobTitle || member.role?.replace(/_/g, ' ') || 'Role not assigned'}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      Priority
                      <select
                        value={taskForm.priority}
                        onChange={(event) => setTaskForm({ ...taskForm, priority: event.target.value })}
                      >
                        {priorities.map((priority) => (
                          <option key={priority} value={priority}>{priority}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Due date
                      <input
                        type="date"
                        value={taskForm.dueDate}
                        onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="form-actions">
                    <button className="text-button" type="button" onClick={() => setCreatingTask(false)}>Cancel</button>
                    <button className="primary-button compact-button" type="submit">Add task</button>
                  </div>
                </form>
              )}

              {activeView === 'leave' && <section className="leave-panel">
                <div className="leave-panel-heading">
                  <div>
                    <p className="eyebrow">TIME AWAY</p>
                    <h2>Leave requests</h2>
                    <p className="muted-copy">
                      Any signed-in workspace member can request leave. Details are visible to you, your assigned approver, and workspace Super Admins.
                    </p>
                  </div>
                  <button
                    className="secondary-button"
                    onClick={() => setCreatingLeave((open) => !open)}
                    disabled={leaveBusyId === 'create'}
                  >
                    {creatingLeave ? 'Close form' : 'Request leave'}
                  </button>
                </div>

                {creatingLeave && (
                  <form className="inline-form leave-create-form" onSubmit={handleCreateLeaveRequest}>
                    <label>
                      Leave type
                      <select
                        required
                        value={leaveForm.leaveType}
                        onChange={(event) => setLeaveForm({ ...leaveForm, leaveType: event.target.value })}
                      >
                        {leaveTypes.map((type) => (
                          <option key={type.value} value={type.value}>{type.label}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Start date
                      <input
                        type="date"
                        required
                        value={leaveForm.startDate}
                        onChange={(event) => setLeaveForm({ ...leaveForm, startDate: event.target.value })}
                      />
                    </label>
                    <label>
                      End date
                      <input
                        type="date"
                        required
                        min={leaveForm.startDate || undefined}
                        value={leaveForm.endDate}
                        onChange={(event) => setLeaveForm({ ...leaveForm, endDate: event.target.value })}
                      />
                    </label>
                    {leaveForm.leaveType === 'half_day' && (
                      <label>
                        Half-day period
                        <select
                          required
                          value={leaveForm.halfDayPeriod}
                          onChange={(event) => setLeaveForm({ ...leaveForm, halfDayPeriod: event.target.value })}
                        >
                          <option value="morning">Morning</option>
                          <option value="afternoon">Afternoon</option>
                        </select>
                      </label>
                    )}
                    <label className="leave-reason-field">
                      Reason <span className="optional-label">Optional; private</span>
                      <textarea
                        maxLength={2000}
                        rows={3}
                        value={leaveForm.reason}
                        onChange={(event) => setLeaveForm({ ...leaveForm, reason: event.target.value })}
                      />
                    </label>
                    <div className="form-actions">
                      <button className="text-button" type="button" onClick={() => setCreatingLeave(false)}>
                        Cancel
                      </button>
                      <button className="primary-button compact-button" type="submit" disabled={leaveBusyId === 'create'}>
                        {leaveBusyId === 'create' ? 'Submitting…' : 'Save & submit'}
                      </button>
                    </div>
                  </form>
                )}

                {approvalsToReview.length > 0 && (
                  <div className="leave-group">
                    <div className="leave-group-heading">
                      <h3>Needs your review</h3>
                      <span className="task-count">{approvalsToReview.length} pending</span>
                    </div>
                    {approvalsToReview.map((request) => {
                      const rowBusy = leaveBusyId.startsWith(`${request._id}:`);
                      const impact = leaveImpacts[request._id];
                      return (
                        <article className="leave-request-card" key={request._id}>
                          <div className="leave-card-heading">
                            <div>
                              <strong>{request.employeeName} · {leaveTypes.find((type) => type.value === request.leaveType)?.label ?? request.leaveType}</strong>
                              <span>{formatDate(request.startDate)} – {formatDate(request.endDate)}</span>
                              {isSuperAdmin && request.approverId !== user?.id && (
                                <span>Assigned to {request.approverName || 'another approver'} · Super Admin review</span>
                              )}
                            </div>
                            <span className={`leave-status leave-status-${request.status}`}>{request.status}</span>
                          </div>
                          {request.reason && <p className="leave-private-reason">{request.reason}</p>}
                          <div className="leave-review-actions">
                            <button
                              className="text-button"
                              type="button"
                              disabled={rowBusy}
                              onClick={() => loadLeaveImpact(request)}
                            >
                              {leaveBusyId === `${request._id}:impact` ? 'Checking…' : impact ? 'Refresh task impact' : 'Review task impact'}
                            </button>
                            <textarea
                              aria-label={`Decision note for ${request.employeeName}`}
                              maxLength={1000}
                              rows={2}
                              placeholder="Decision note (required to reject)"
                              value={approvalReasons[request._id] ?? ''}
                              onChange={(event) => setApprovalReasons((reasons) => ({
                                ...reasons,
                                [request._id]: event.target.value,
                              }))}
                            />
                            <div className="leave-decision-buttons">
                              <button
                                className="approve-button"
                                type="button"
                                disabled={rowBusy}
                                onClick={() => updateLeaveRequest(request, 'approve')}
                              >
                                Approve
                              </button>
                              <button
                                className="reject-button"
                                type="button"
                                disabled={rowBusy || !(approvalReasons[request._id] ?? '').trim()}
                                onClick={() => updateLeaveRequest(request, 'reject')}
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                          {impact && (
                            <div className="leave-impact">
                              <strong>{impact.tasks.length} task{impact.tasks.length === 1 ? '' : 's'} need manager review</strong>
                              {impact.tasks.length > 0 ? (
                                <ul>
                                  {impact.tasks.map((task) => (
                                    <li key={task._id}>
                                      {task.title} · due {formatDate(task.dueDate)} · {task.recommendedAction.replace('_', ' ')}
                                      {' · '}
                                      <Link to={`/tasks?${task.projectId ? `project=${task.projectId}&` : ''}assigneeId=${request.employeeId}`}>
                                        review assignment
                                      </Link>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p>No open tasks are due during this leave period.</p>
                              )}
                              <p>Task ownership will not change automatically.</p>
                            </div>
                          )}
                          {leaveMessages[request._id] && (
                            <p className="task-row-message" role="status">{leaveMessages[request._id]}</p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}

                <div className="leave-group">
                  <div className="leave-group-heading">
                    <h3>Your requests</h3>
                    <span className="task-count">{myLeaveRequests.length} total</span>
                  </div>
                  {myLeaveRequests.length === 0 ? (
                    <p className="empty-state">No leave requests yet.</p>
                  ) : (
                    <div className="leave-request-list">
                      {myLeaveRequests.map((request) => {
                        const rowBusy = leaveBusyId.startsWith(`${request._id}:`);
                        return (
                          <article className="leave-request-card" key={request._id}>
                            <div className="leave-card-heading">
                              <div>
                                <strong>{leaveTypes.find((type) => type.value === request.leaveType)?.label ?? request.leaveType}</strong>
                                <span>
                                  {formatDate(request.startDate)} – {formatDate(request.endDate)}
                                  {request.halfDayPeriod ? ` · ${request.halfDayPeriod}` : ''}
                                </span>
                              </div>
                              <span className={`leave-status leave-status-${request.status}`}>{request.status}</span>
                            </div>
                            {request.reason && <p className="leave-private-reason">{request.reason}</p>}
                            {request.decisionReason && (
                              <p className="leave-decision-note">Decision note: {request.decisionReason}</p>
                            )}
                            {request.status === 'pending' && (
                              <p className="muted-copy">
                                Awaiting review from {request.approverName || 'the assigned approver'}. You cannot approve your own leave.
                              </p>
                            )}
                            {leaveMessages[request._id] && (
                              <p className="task-row-message" role="status">{leaveMessages[request._id]}</p>
                            )}
                            <div className="leave-self-actions">
                              {request.status === 'draft' && (
                                <button
                                  className="text-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => updateLeaveRequest(request, 'submit')}
                                >
                                  Submit draft
                                </button>
                              )}
                              {['draft', 'pending'].includes(request.status) && (
                                <button
                                  className="text-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => updateLeaveRequest(request, 'cancel')}
                                >
                                  Cancel request
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>}

              {routeProjectId && currentProject && (
                <section className="project-overview">
                  <p className="muted-copy">{currentProject.description || 'No project description.'}</p>
                  <div className="project-overview-stats">
                    {taskStatuses.map((status) => (
                      <StatCard
                        key={status.value}
                        label={status.label}
                        value={visibleTasks.filter((task) => task.status === status.value).length}
                        tone={status.value === 'completed' ? 'green' : 'default'}
                      />
                    ))}
                    <StatCard
                      label="Overdue"
                      value={visibleTasks.filter((task) => task.status !== 'completed'
                        && task.dueDate && new Date(task.dueDate) < new Date()).length}
                      tone="rose"
                    />
                  </div>
                  <section className="project-workload">
                    <h2>Work assigned to the team</h2>
                    {members
                      .filter((member) => currentProject.memberIds.some(
                        (id) => String(id) === member.user.id,
                      ))
                      .map((member) => {
                        const assigned = visibleTasks.filter((task) => task.assigneeId === member.user.id);
                        const completed = assigned.filter((task) => task.status === 'completed').length;
                        return (
                          <div className="project-workload-row" key={member.user.id}>
                            <span>{member.user.name}</span>
                            <span>{assigned.length} tasks · {completed} completed</span>
                            <Link to={`/tasks?project=${routeProjectId}&assigneeId=${member.user.id}`}>View tasks</Link>
                          </div>
                        );
                      })}
                    {visibleTasks.some((task) => !task.assigneeId) && (
                      <p className="muted-copy">
                        {visibleTasks.filter((task) => !task.assigneeId).length} task(s) are unassigned.
                      </p>
                    )}
                  </section>
                </section>
              )}

              {(activeView === 'tasks' || routeProjectId) && <section className="task-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">WORK QUEUE</p>
                    <h2>{currentProject?.name ?? (projectFilter ? projects.find((item) => item._id === projectFilter)?.name : 'Your tasks')}</h2>
                  </div>
                  <span className="task-count">{visibleTasks.length} tasks</span>
                </div>

                {loading ? (
                  <p className="empty-state">Loading your workspace…</p>
                ) : visibleTasks.length === 0 ? (
                  <div className="empty-state task-empty">
                    <strong>No tasks here yet</strong>
                    <span>Create a task to give your next step a home.</span>
                  </div>
                ) : (
                  <div className="task-list">
                    {visibleTasks.map((task) => {
                      const draftStatus = statusDrafts[task._id];
                      const hasDraft = draftStatus && draftStatus !== task.status;
                      const draftAssignee = assigneeDrafts[task._id];
                      const hasAssigneeDraft = draftAssignee !== undefined
                        && draftAssignee !== (task.assigneeId ?? '');
                      const taskProject = projects.find((project) => project._id === task.projectId)
                        ?? (projectDetail?._id === task.projectId ? projectDetail : null);
                      const taskAssignees = members.filter((member) => (
                        member.user.active
                        && member.role
                        && (!isManager || (member.role === 'employee' && member.managerId === user?.id))
                        && (!taskProject || taskProject.memberIds.some(
                          (memberId) => String(memberId) === member.user.id,
                        ))
                      ));
                      const assignedMember = members.find((member) => member.user.id === task.assigneeId);
                      const rowBusy = taskBusyId === task._id;
                      return (
                        <article className="task-row" key={task._id}>
                          <div className={`task-status-mark status-${task.status}`} aria-hidden="true" />
                          <div className="task-details">
                            <strong>{task.title}</strong>
                            <div className="task-meta">
                              <span className={`priority priority-${task.priority}`}>{task.priority}</span>
                              {task.dueDate && (
                                <span>Due {new Date(task.dueDate).toLocaleDateString()}</span>
                              )}
                              {task.projectId && (
                                <span className="task-project-name">
                                  {projects.find((item) => item._id === task.projectId)?.name}
                                </span>
                              )}
                              {!canAssignTasks && (
                                <span>
                                  Assigned to {assignedMember?.user.name ?? (task.assigneeId ? 'Unavailable member' : 'Nobody')}
                                </span>
                              )}
                            </div>
                            {rowMessages[task._id] && (
                              <p className="task-row-message" role="status">{rowMessages[task._id]}</p>
                            )}
                          </div>
                          <div className="task-actions">
                            {workspace?.role !== 'manager' && (
                              <select
                                aria-label={`Status for ${task.title}`}
                                value={draftStatus ?? task.status}
                                disabled={rowBusy}
                                onChange={(event) => saveTaskStatus(task, event.target.value)}
                              >
                                {taskStatuses.map((status) => (
                                  <option key={status.value} value={status.value}>{status.label}</option>
                                ))}
                              </select>
                            )}
                            {workspace?.role !== 'manager' && hasDraft && (
                              <button
                                className="retry-button"
                                type="button"
                                onClick={() => saveTaskStatus(task, draftStatus)}
                              >
                                Retry
                              </button>
                            )}
                            {canAssignTasks && (
                              <>
                                <select
                                  className="task-assignee-select"
                                  aria-label={`Assignee for ${task.title}`}
                                  value={draftAssignee ?? task.assigneeId ?? ''}
                                  disabled={rowBusy}
                                  onChange={(event) => saveTaskAssignee(task, event.target.value)}
                                >
                                  <option value="">Unassigned</option>
                                  {taskAssignees.map((member) => (
                                    <option key={member.user.id} value={member.user.id}>
                                      {member.user.name}
                                    </option>
                                  ))}
                                </select>
                                {isWorkspaceAdmin && task.assigneeId && (
                                  <button
                                    className="retry-button"
                                    type="button"
                                    aria-label={`Take back ${task.title}`}
                                    disabled={rowBusy}
                                    onClick={() => saveTaskAssignee(task, '')}
                                  >
                                    Take back
                                  </button>
                                )}
                                {taskAssignees.length === 0 && (
                                  <span className="field-hint">
                                    {isManager
                                      ? taskProject
                                        ? 'Add an active direct report to this project before assigning this task.'
                                        : 'Add an active direct report before assigning this task.'
                                      : taskProject
                                        ? 'Add an active member to this project before assigning this task.'
                                        : 'No active workspace members are eligible for assignment.'}
                                  </span>
                                )}
                                {hasAssigneeDraft && (
                                  <button
                                    className="retry-button"
                                    type="button"
                                    onClick={() => saveTaskAssignee(task, draftAssignee)}
                                  >
                                    Retry assignment
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
