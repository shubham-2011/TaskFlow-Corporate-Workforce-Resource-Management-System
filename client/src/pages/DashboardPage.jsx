import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import ApprovalDelegationsPanel from '../components/ApprovalDelegationsPanel';
import CapacityPlanningPanel from '../components/CapacityPlanningPanel';
import DashboardOverview from '../components/DashboardOverview';
import EmployeeDirectory from '../components/EmployeeDirectory';
import EmployeeProfileDrawer from '../components/EmployeeProfileDrawer';
import LeaveRequestDetailsDrawer from '../components/LeaveRequestDetailsDrawer';
import { AtRiskTaskList, DashboardWelcome } from '../components/DashboardWidgets';
import PageHeader from '../components/PageHeader';
import ProjectCard from '../components/ProjectCard';
import PerformanceIndicatorsSection from '../components/PerformanceIndicatorsSection';
import TaskBoard from '../components/TaskBoard';
import TaskDetailDrawer from '../components/TaskDetailDrawer';
import { useWorkspace } from '../components/AppLayout';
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

function toLocalDateKey(value) {
  const date = new Date(value);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function startOfCalendarWeek(value = new Date()) {
  const date = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return date;
}

function leaveEtag(request) {
  return `"leave-${request._id}-v${request.version}"`;
}

function taskEtag(task) {
  return `"task-${task._id}-v${task.version}"`;
}

function projectEtag(project) {
  return `"project-${project._id}-v${project.version}"`;
}

async function loadProjectTasks(workspaceId, projectId, filters = {}) {
  const path = `/workspaces/${workspaceId}/projects/${projectId}/tasks`;
  const firstPage = await api.get(path, { params: { ...filters, page: 1, limit: 100 } });
  const remainingPages = firstPage.data.pagination.totalPages - 1;
  const pages = await Promise.all(
    Array.from({ length: remainingPages }, (_, index) => (
      api.get(path, { params: { ...filters, page: index + 2, limit: 100 } })
    )),
  );
  return [
    ...firstPage.data.data,
    ...pages.flatMap((response) => response.data.data),
  ];
}

function projectQueryParams(activeView, status, search, page) {
  if (activeView !== 'projects') {
    return { status: 'active', page: 1, limit: 20 };
  }
  const trimmedSearch = search.trim();
  return {
    status,
    page,
    limit: 8,
    ...(trimmedSearch ? { search: trimmedSearch } : {}),
  };
}

function taskQueryParams({
  activeView,
  routeProjectId,
  projectId,
  assigneeId,
  status,
  priority,
  dueAfter,
  dueBefore,
  page,
}) {
  return {
    ...(projectId ? { projectId } : {}),
    ...((activeView === 'tasks' || routeProjectId) && assigneeId ? { assigneeId } : {}),
    ...((activeView === 'tasks' || routeProjectId) && status ? { status } : {}),
    ...((activeView === 'tasks' || routeProjectId) && priority ? { priority } : {}),
    ...((activeView === 'tasks' || routeProjectId) && dueAfter ? { dueAfter } : {}),
    ...((activeView === 'tasks' || routeProjectId) && dueBefore ? { dueBefore } : {}),
    page: activeView === 'tasks' && !routeProjectId ? page : 1,
    limit: activeView === 'tasks' && !routeProjectId ? 20 : 100,
  };
}

function leaveQueryParams(status, page) {
  return {
    ...(status ? { status } : {}),
    page,
    limit: 20,
  };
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
  const { user } = useAuth();
  const { workspaces, workspaceId, workspace, workspaceLoading, workspaceError } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const { projectId: routeProjectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeView = location.pathname.slice(1).split('/')[0] || 'dashboard';
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [projectsPagination, setProjectsPagination] = useState(null);
  const [projectStatusFilter, setProjectStatusFilter] = useState('active');
  const [projectSearchDraft, setProjectSearchDraft] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [projectPage, setProjectPage] = useState(1);
  const [projectDetail, setProjectDetail] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [tasksPagination, setTasksPagination] = useState(null);
  const [taskPage, setTaskPage] = useState(1);
  const [taskViewMode, setTaskViewMode] = useState('list');
  const [taskDrawerId, setTaskDrawerId] = useState('');
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [leavePagination, setLeavePagination] = useState(null);
  const [leaveStatusFilter, setLeaveStatusFilter] = useState('');
  const [leavePage, setLeavePage] = useState(1);
  const [leaveCalendarStart, setLeaveCalendarStart] = useState(() => startOfCalendarWeek());
  const [selectedLeaveRequestId, setSelectedLeaveRequestId] = useState('');
  const [confirmingLeaveCoverId, setConfirmingLeaveCoverId] = useState('');
  const [summary, setSummary] = useState(null);
  const [projectFilter, setProjectFilter] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState('');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('');
  const [taskDueAfterFilter, setTaskDueAfterFilter] = useState('');
  const [taskDueBeforeFilter, setTaskDueBeforeFilter] = useState('');
  const [statusDrafts, setStatusDrafts] = useState({});
  const [assigneeDrafts, setAssigneeDrafts] = useState({});
  const [editingTaskId, setEditingTaskId] = useState('');
  const [taskEditDraft, setTaskEditDraft] = useState(null);
  const [archiveConfirmationTaskId, setArchiveConfirmationTaskId] = useState('');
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
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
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
  const [editingProjectId, setEditingProjectId] = useState('');
  const [projectEditForm, setProjectEditForm] = useState(null);
  const [projectBusyId, setProjectBusyId] = useState('');
  const [projectMessage, setProjectMessage] = useState('');
  const [archiveConfirmationProjectId, setArchiveConfirmationProjectId] = useState('');
  const [projectMemberDrafts, setProjectMemberDrafts] = useState({});
  const [projectMemberSearch, setProjectMemberSearch] = useState('');
  const [projectMemberRole, setProjectMemberRole] = useState('employee');
  const [projectMemberSavingId, setProjectMemberSavingId] = useState('');
  const [projectMemberMessages, setProjectMemberMessages] = useState({});
  const [memberForm, setMemberForm] = useState({
    name: '',
    email: '',
    role: 'employee',
    managerId: '',
    jobTitle: '',
  });
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    projectId: '',
    priority: 'medium',
    dueDate: '',
    assigneeId: user?.id ?? '',
  });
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
  const canCreateTasks = ['super_admin', 'owner', 'employee'].includes(workspace?.role);
  const selectedProject = projects.find((project) => project._id === taskForm.projectId)
    ?? (projectDetail?._id === taskForm.projectId ? projectDetail : null);
  const assignableMembers = selectedProject
    ? members.filter((member) => member.user.active && member.role && selectedProject.memberIds.some(
      (memberId) => String(memberId) === member.user.id,
    ))
    : members.filter((member) => member.user.active && member.role);
  const projectMemberCandidates = members.filter((member) => (
    member.user.active
    && member.role
    && (!projectMemberRole || member.role === projectMemberRole)
    && `${member.user.name} ${member.user.email}`.toLowerCase()
      .includes(projectMemberSearch.trim().toLowerCase())
  ));
  const selectedProjectMemberIds = currentProject
    ? projectMemberDrafts[currentProject._id] ?? currentProject.memberIds.map(String)
    : [];
  const hasProjectMemberChanges = currentProject
    && selectedProjectMemberIds.slice().sort().join(',')
      !== currentProject.memberIds.map(String).slice().sort().join(',');
  const memberIds = new Set(members.map((member) => member.user.id));
  const hierarchyRoots = members.filter(
    (member) => !member.managerId || !memberIds.has(member.managerId),
  );
  const selectedEmployee = members.find((member) => member.user.id === selectedEmployeeId);
  const previousWorkspaceId = useRef(workspaceId);
  const requestProjectFilter = previousWorkspaceId.current === workspaceId ? projectFilter : '';

  useEffect(() => {
    const previousId = previousWorkspaceId.current;
    previousWorkspaceId.current = workspaceId;
    if (!previousId || !workspaceId || previousId === workspaceId) return;
    setProjectFilter('');
    setProjectStatusFilter('active');
    setProjectSearchDraft('');
    setProjectSearch('');
    setProjectPage(1);
    setTaskPage(1);
    setTaskViewMode('list');
    setTaskDrawerId('');
    setProjects([]);
    setProjectsPagination(null);
    setProjectDetail(null);
    setTasks([]);
    setTasksPagination(null);
    setMembers([]);
    setLeaveRequests([]);
    setLeavePagination(null);
    setLeaveStatusFilter('');
    setLeavePage(1);
    setSelectedLeaveRequestId('');
    setConfirmingLeaveCoverId('');
    setSummary(null);
    setError('');
    setTaskForm((form) => ({ ...form, projectId: '', assigneeId: user?.id ?? '' }));
    setProjectForm({ name: '', description: '', memberIds: [] });
    setMemberForm({ name: '', email: '', role: 'employee', managerId: '', jobTitle: '' });
    setMemberCandidates([]);
    setMemberSearch('');
    setInvitationLink(null);
    setInvitationCopied(false);
    setMemberNotice('');
    setSelectedEmployeeId('');
    setAssigneeDrafts({});
    setManagerDrafts({});
    setRoleDrafts({});
    setJobTitleDrafts({});
    setManagerMessages({});
    setStatusDrafts({});
    setRowMessages({});
    setLeaveImpacts({});
    setLeaveMessages({});
  }, [workspaceId, user?.id]);

  useEffect(() => {
    if (workspaceLoading) return undefined;
    if (!workspaceId) {
      setProjects([]);
      setProjectsPagination(null);
      setTasks([]);
      setTasksPagination(null);
      setMembers([]);
      setLeaveRequests([]);
      setLeavePagination(null);
      setSummary(null);
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    const projectParams = projectQueryParams(
      activeView,
      projectStatusFilter,
      projectSearch,
      projectPage,
    );
    const taskParams = taskQueryParams({
      activeView,
      routeProjectId,
      projectId: requestProjectFilter,
      assigneeId: searchParams.get('assigneeId'),
      status: taskStatusFilter,
      priority: taskPriorityFilter,
      dueAfter: taskDueAfterFilter,
      dueBefore: taskDueBeforeFilter,
      page: taskPage,
    });
    const needsTasks = ['dashboard', 'tasks', 'performance'].includes(activeView) || Boolean(routeProjectId);
    const needsMembers = ['tasks', 'team', 'capacity'].includes(activeView)
      || activeView === 'performance'
      || Boolean(routeProjectId)
      || (activeView === 'projects' && isWorkspaceAdmin)
      || (activeView === 'dashboard' && isWorkspaceAdmin);
    Promise.all([
      api.get(`/workspaces/${workspaceId}/projects`, { params: projectParams }),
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
        ? api.get(`/workspaces/${workspaceId}/leave-requests`, {
          params: leaveQueryParams(leaveStatusFilter, leavePage),
        })
        : Promise.resolve(null),
    ])
      .then(([projectResponse, taskResponse, projectDetailResponse, summaryResponse, memberResponse, leaveResponse]) => {
        if (!active) return;
        setProjects(projectResponse.data.data);
        setProjectsPagination(projectResponse.data.pagination ?? null);
        setProjectDetail(projectDetailResponse?.data.data ?? null);
        const taskData = Array.isArray(taskResponse) ? taskResponse : taskResponse?.data.data ?? [];
        setTasks(taskData);
        setTasksPagination(Array.isArray(taskResponse)
          ? { page: 1, limit: 100, total: taskData.length, totalPages: 1 }
          : taskResponse?.data.pagination ?? null);
        setSummary(summaryResponse?.data.data ?? null);
        setLeaveRequests(leaveResponse?.data.data ?? []);
        setLeavePagination(leaveResponse?.data.pagination ?? null);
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
  }, [
    workspaceId,
    workspaceLoading,
    requestProjectFilter,
    taskStatusFilter,
    taskPriorityFilter,
    taskDueAfterFilter,
    taskDueBeforeFilter,
    taskPage,
    activeView,
    routeProjectId,
    searchParams,
    projectStatusFilter,
    projectSearch,
    projectPage,
    leaveStatusFilter,
    leavePage,
    isSuperAdmin,
    isWorkspaceAdmin,
  ]);

  useEffect(() => {
    const requestedProject = routeProjectId
      ?? (activeView === 'tasks' ? searchParams.get('project') : '')
      ?? '';
    setProjectFilter((current) => (current === requestedProject ? current : requestedProject));
    setTaskPage(1);
    setTaskDrawerId('');
  }, [activeView, routeProjectId, searchParams]);

  async function refreshData() {
    if (!workspaceId) return;
    const projectParams = projectQueryParams(
      activeView,
      projectStatusFilter,
      projectSearch,
      projectPage,
    );
    const taskParams = taskQueryParams({
      activeView,
      routeProjectId,
      projectId: requestProjectFilter,
      assigneeId: searchParams.get('assigneeId'),
      status: taskStatusFilter,
      priority: taskPriorityFilter,
      dueAfter: taskDueAfterFilter,
      dueBefore: taskDueBeforeFilter,
      page: taskPage,
    });
    const needsTasks = ['dashboard', 'tasks', 'performance'].includes(activeView) || Boolean(routeProjectId);
    const needsMembers = ['tasks', 'team', 'capacity'].includes(activeView)
      || activeView === 'performance'
      || Boolean(routeProjectId)
      || (activeView === 'projects' && isWorkspaceAdmin)
      || (activeView === 'dashboard' && isWorkspaceAdmin);
    const [projectResponse, taskResponse, projectDetailResponse, summaryResponse, memberResponse, leaveResponse] = await Promise.all([
      api.get(`/workspaces/${workspaceId}/projects`, { params: projectParams }),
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
        ? api.get(`/workspaces/${workspaceId}/leave-requests`, {
          params: leaveQueryParams(leaveStatusFilter, leavePage),
        })
        : Promise.resolve(null),
    ]);
    setProjects(projectResponse.data.data);
    setProjectsPagination(projectResponse.data.pagination ?? null);
    setProjectDetail(projectDetailResponse?.data.data ?? null);
    const taskData = Array.isArray(taskResponse) ? taskResponse : taskResponse?.data.data ?? [];
    setTasks(taskData);
    setTasksPagination(Array.isArray(taskResponse)
      ? { page: 1, limit: 100, total: taskData.length, totalPages: 1 }
      : taskResponse?.data.pagination ?? null);
    setSummary(summaryResponse?.data.data ?? null);
    setMembers(memberResponse?.data.data ?? []);
    setLeaveRequests(leaveResponse?.data.data ?? []);
    setLeavePagination(leaveResponse?.data.pagination ?? null);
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

  async function saveProjectMembers(project) {
    const memberIds = projectMemberDrafts[project._id] ?? project.memberIds.map(String);
    setProjectMemberSavingId(project._id);
    setProjectMemberMessages((messages) => ({ ...messages, [project._id]: '' }));
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/projects/${project._id}`,
        { memberIds },
        { headers: { 'If-Match': projectEtag(project) } },
      );
      setProjectDetail(data.data);
      setProjects((current) => current.map((item) => (item._id === project._id ? data.data : item)));
      setProjectMemberDrafts((drafts) => {
        const next = { ...drafts };
        delete next[project._id];
        return next;
      });
      setProjectMemberMessages((messages) => ({
        ...messages,
        [project._id]: 'Project members updated. Eligible members are now available in task assignment.',
      }));
    } catch (saveError) {
      setProjectMemberMessages((messages) => ({
        ...messages,
        [project._id]: requestMessage(saveError),
      }));
    } finally {
      setProjectMemberSavingId('');
    }
  }

  function startEditingProject(project) {
    setEditingProjectId(project._id);
    setProjectEditForm({
      name: project.name,
      description: project.description ?? '',
      startDate: project.startDate ? project.startDate.slice(0, 10) : '',
      dueDate: project.dueDate ? project.dueDate.slice(0, 10) : '',
    });
    setArchiveConfirmationProjectId('');
    setProjectMessage('');
  }

  async function saveProjectDetails(event, project) {
    event.preventDefault();
    if (!projectEditForm) return;
    setProjectBusyId(project._id);
    setProjectMessage('');
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/projects/${project._id}`,
        {
          name: projectEditForm.name,
          description: projectEditForm.description,
          startDate: projectEditForm.startDate || null,
          dueDate: projectEditForm.dueDate || null,
        },
        { headers: { 'If-Match': projectEtag(project) } },
      );
      setProjectDetail(data.data);
      setProjects((current) => current.map((item) => (item._id === project._id ? data.data : item)));
      setEditingProjectId('');
      setProjectEditForm(null);
      setProjectMessage('Project details saved.');
    } catch (saveError) {
      if (saveError.response?.status === 409) {
        try {
          await refreshData();
          setProjectMessage('This project changed elsewhere. Your edits are preserved; review the latest project and save again.');
        } catch (refreshError) {
          setProjectMessage(requestMessage(refreshError));
        }
      } else {
        setProjectMessage(requestMessage(saveError));
      }
    } finally {
      setProjectBusyId('');
    }
  }

  async function archiveProject(project) {
    setProjectBusyId(project._id);
    setProjectMessage('');
    try {
      await api.delete(
        `/workspaces/${workspaceId}/projects/${project._id}`,
        { headers: { 'If-Match': projectEtag(project) } },
      );
      setArchiveConfirmationProjectId('');
      navigate('/projects');
      try {
        await refreshData();
      } catch (refreshError) {
        setError(`Project archived, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
      }
    } catch (archiveError) {
      if (archiveError.response?.status === 409) {
        try {
          await refreshData();
          setProjectMessage('This project changed elsewhere. Review the latest project before confirming the archive.');
        } catch (refreshError) {
          setProjectMessage(requestMessage(refreshError));
        }
      } else {
        setProjectMessage(requestMessage(archiveError));
      }
    } finally {
      setProjectBusyId('');
    }
  }

  async function handleCreateTask(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/workspaces/${workspaceId}/tasks`, {
        title: taskForm.title,
        description: taskForm.description,
        projectId: taskForm.projectId || null,
        priority: taskForm.priority,
        dueDate: taskForm.dueDate || null,
        assigneeId: canAssignTasks ? (taskForm.assigneeId || null) : user.id,
      });
      setTaskForm({
        title: '',
        description: '',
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

  function startEditingTask(task) {
    setEditingTaskId(task._id);
    setTaskEditDraft({
      title: task.title,
      description: task.description ?? '',
      projectId: task.projectId ?? '',
      priority: task.priority,
      dueDate: task.dueDate ? task.dueDate.slice(0, 10) : '',
    });
    setArchiveConfirmationTaskId('');
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
  }

  async function saveTaskDetails(event, task) {
    event.preventDefault();
    if (!taskEditDraft) return;
    setTaskBusyId(task._id);
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/tasks/${task._id}`,
        {
          title: taskEditDraft.title,
          description: taskEditDraft.description,
          projectId: taskEditDraft.projectId || null,
          priority: taskEditDraft.priority,
          dueDate: taskEditDraft.dueDate || null,
        },
        { headers: { 'If-Match': taskEtag(task) } },
      );
      setTasks((current) => current.map((item) => (item._id === task._id ? data.data : item)));
      setEditingTaskId('');
      setTaskEditDraft(null);
      try {
        await refreshData();
      } catch (refreshError) {
        setRowMessages((messages) => ({
          ...messages,
          [task._id]: `Task saved, but the workspace could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (updateError) {
      if (updateError.response?.status === 409) {
        try {
          await refreshData();
          setRowMessages((messages) => ({
            ...messages,
            [task._id]: 'This task changed elsewhere. Your edits are preserved; review the latest task and save again.',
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

  async function archiveTask(task) {
    setTaskBusyId(task._id);
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
    try {
      await api.delete(
        `/workspaces/${workspaceId}/tasks/${task._id}`,
        { headers: { 'If-Match': taskEtag(task) } },
      );
      setTasks((current) => current.filter((item) => item._id !== task._id));
      setArchiveConfirmationTaskId('');
      try {
        await refreshData();
      } catch (refreshError) {
        setError(`Task archived, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
      }
    } catch (archiveError) {
      if (archiveError.response?.status === 409) {
        try {
          await refreshData();
          setRowMessages((messages) => ({
            ...messages,
            [task._id]: 'This task changed elsewhere. Review the latest task before confirming the archive.',
          }));
        } catch (refreshError) {
          setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(refreshError) }));
        }
      } else {
        setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(archiveError) }));
      }
    } finally {
      setTaskBusyId('');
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
      let candidateSkills = {};
      let skillLoadMessage = '';
      if (canAssignTasks) {
        try {
          const skillsResponse = await api.get(`/workspaces/${workspaceId}/capacity/skills`);
          candidateSkills = Object.fromEntries(
            skillsResponse.data.data.map((record) => [record.userId, record.skills ?? []]),
          );
        } catch (skillsError) {
          skillLoadMessage = `Candidate skill details could not be loaded: ${requestMessage(skillsError)}`;
        }
      }
      setLeaveImpacts((impacts) => ({
        ...impacts,
        [request._id]: { ...data.data, candidateSkills },
      }));
      if (skillLoadMessage) {
        setLeaveMessages((messages) => ({ ...messages, [request._id]: skillLoadMessage }));
      }
      return true;
    } catch (impactError) {
      setLeaveMessages((messages) => ({
        ...messages,
        [request._id]: requestMessage(impactError),
      }));
      return false;
    } finally {
      setLeaveBusyId('');
    }
  }

  async function assignLeaveCover(request, task, candidate) {
    const busyKey = `${request._id}:assign:${task._id}`;
    setConfirmingLeaveCoverId('');
    setLeaveBusyId(busyKey);
    setLeaveMessages((messages) => ({ ...messages, [request._id]: '' }));
    try {
      const { data } = await api.patch(
        `/workspaces/${workspaceId}/tasks/${task._id}/assignee`,
        { assigneeId: candidate.userId },
        { headers: { 'If-Match': taskEtag(task) } },
      );
      setTasks((current) => current.map((item) => (item._id === task._id ? data.data : item)));
    } catch (assignError) {
      if (assignError.response?.status === 409) {
        await loadLeaveImpact(request);
        setLeaveMessages((messages) => ({
          ...messages,
          [request._id]: 'Task availability changed. Review the refreshed recommendations before retrying.',
        }));
        return;
      }
      setLeaveMessages((messages) => ({
        ...messages,
        [request._id]: requestMessage(assignError),
      }));
      setLeaveBusyId('');
      return;
    }

    let refreshWarning = '';
    try {
      await refreshData();
    } catch (refreshError) {
      refreshWarning = ` Workspace refresh failed: ${requestMessage(refreshError)}`;
    }
    const refreshed = await loadLeaveImpact(request);
    setLeaveMessages((messages) => ({
      ...messages,
      [request._id]: refreshed
        ? `Task assigned to ${candidate.name}.${refreshWarning}`
        : `Task assigned to ${candidate.name}, but task impact could not be refreshed.${refreshWarning}`,
    }));
    setLeaveBusyId('');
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

  const projectTasks = tasks.filter((task) => !task.archivedAt);
  const visibleTasks = routeProjectId
    ? projectTasks.filter((task) => {
      const assigneeId = searchParams.get('assigneeId');
      const dueDate = task.dueDate ? new Date(task.dueDate) : null;
      return (!taskStatusFilter || task.status === taskStatusFilter)
        && (!taskPriorityFilter || task.priority === taskPriorityFilter)
        && (!assigneeId || String(task.assigneeId ?? '') === assigneeId)
        && (!taskDueAfterFilter || (dueDate && dueDate >= new Date(taskDueAfterFilter)))
        && (!taskDueBeforeFilter || (dueDate && dueDate <= new Date(taskDueBeforeFilter)));
    })
    : projectTasks;
  const taskProjectFor = (task) => projects.find((project) => project._id === String(task.projectId))
    ?? (projectDetail?._id === String(task.projectId) ? projectDetail : null);
  const eligibleAssigneesForTask = (task) => {
    const taskProject = taskProjectFor(task);
    return members.filter((member) => (
      member.user.active
      && member.role
      && (!isManager || (member.role === 'employee' && member.managerId === user?.id))
      && (!taskProject || taskProject.memberIds.some(
        (memberId) => String(memberId) === member.user.id,
      ))
    ));
  };
  const canUpdateTaskStatusFor = (task) => isWorkspaceAdmin || (
    workspace?.role === 'employee'
    && (
      String(task.createdBy) === String(user?.id)
      || String(task.assigneeId ?? '') === String(user?.id)
    )
  );
  const canEditTaskFor = (task) => isWorkspaceAdmin || (
    workspace?.role === 'employee'
    && String(task.createdBy) === String(user?.id)
  );
  const taskDrawerTask = visibleTasks.find((task) => task._id === taskDrawerId);
  const taskDrawerAssignees = taskDrawerTask ? eligibleAssigneesForTask(taskDrawerTask) : [];
  const taskTotalPages = tasksPagination?.totalPages ?? 1;
  const projectTotalPages = projectsPagination?.totalPages ?? 1;
  const projectCompletedTaskCount = projectTasks.filter((task) => task.status === 'completed').length;
  const projectProgressPercent = projectTasks.length
    ? Math.round((projectCompletedTaskCount / projectTasks.length) * 100)
    : 0;
  const currentProjectManager = members.find(
    (member) => member.user?.id === String(currentProject?.managerId),
  );
  const myLeaveRequests = leaveRequests.filter((request) => request.employeeId === user?.id);
  const approvalsToReview = leaveRequests.filter(
    (request) => request.status === 'pending'
      && request.employeeId !== user?.id,
  );
  const selectedLeaveRequest = leaveRequests.find(
    (request) => request._id === selectedLeaveRequestId,
  );
  const leaveCalendarDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(leaveCalendarStart);
    date.setUTCDate(date.getUTCDate() + index);
    return date;
  });
  const leaveCalendarRows = (members.length ? members : leaveRequests.map((request) => ({
    user: {
      id: request.employeeId,
      name: request.employeeName,
      email: '',
    },
  }))).filter((member, index, all) => (
    all.findIndex((candidate) => candidate.user.id === member.user.id) === index
  ));
  const pageTitle = routeProjectId && currentProject
    ? currentProject.name
    : ({
      dashboard: `Good work starts with clarity, ${user?.name?.split(' ')[0]}.`,
      tasks: 'Tasks',
      'at-risk': 'At-risk work',
      projects: 'Projects',
      team: 'Team',
      capacity: 'Capacity planning',
      performance: 'Reports & analytics',
      leave: 'Leave requests',
    }[activeView] ?? 'Workspace');
  const pageDescription = ({
    dashboard: 'Here’s what’s moving across your workspace today.',
    tasks: 'Review and update work across your workspace.',
    'at-risk': 'Review overdue, due-soon, and leave-affected tasks.',
    projects: 'Organize work into focused projects.',
    team: 'Manage workspace access and reporting lines.',
    capacity: 'Plan schedules, holidays, skills, and team workload.',
    performance: 'Review bounded task completion and workload indicators, with unsupported metrics clearly identified.',
    leave: 'Manage your requests and assigned reviews.',
  }[activeView] ?? '');
  const pageActions = (
    <>
      {isSuperAdmin && activeView === 'projects' && !routeProjectId && (
        <button className="text-button" type="button" onClick={() => setCreatingProject((open) => !open)}>
          + New project
        </button>
      )}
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
    </>
  );

  return (
    <div className="dashboard-page">
      <section className="dashboard-main">
        {activeView === 'dashboard' ? (
          <DashboardWelcome
            workspaceName={workspace?.name}
            user={user}
            role={workspace?.role}
            actions={pageActions}
          />
        ) : (
          <PageHeader
            eyebrow="WORKSPACE"
            title={pageTitle}
            description={pageDescription}
            breadcrumbs={[
              { label: workspace?.name ?? 'Workspace', to: '/dashboard' },
              { label: routeProjectId && currentProject ? 'Project details' : pageTitle },
            ]}
            actions={pageActions}
          />
        )}
        {projects.length > 0 && (
          <nav className="dashboard-project-shortcuts" aria-label="Project task shortcuts">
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
          </nav>
        )}

          {error && <p className="form-error" role="alert">{error}</p>}

          {!workspaceError && !workspaceLoading && !loading && workspaces.length === 0 && (
            <section className="empty-panel">
              <span className="empty-icon" aria-hidden="true">↗</span>
              <h2>You’re ready to join a workspace</h2>
              <p>Your account is active. Ask a workspace admin to add you to their team.</p>
            </section>
          )}

          {workspaceId && (
            <>
              {activeView === 'dashboard' && (
                <DashboardOverview
                  workspaceId={workspaceId}
                  workspace={workspace}
                  user={user}
                  summary={summary}
                  members={members}
                  projects={projects}
                  tasks={visibleTasks}
                  loading={loading}
                />
              )}

              {activeView === 'at-risk' && (
                <AtRiskTaskList key={workspaceId} workspaceId={workspaceId} projects={projects} />
              )}

              {activeView === 'capacity' && (
                <CapacityPlanningPanel
                  workspaceId={workspaceId}
                  members={members}
                  role={workspace?.role}
                  user={user}
                />
              )}

              {activeView === 'performance' && (
                <>
                  <PerformanceIndicatorsSection
                    workspaceId={workspaceId}
                    members={members}
                    role={workspace?.role}
                    user={user}
                    projects={projects}
                  />
                  <PerformanceFeedbackPanel
                    workspaceId={workspaceId}
                    members={members}
                    tasks={visibleTasks}
                    role={workspace?.role}
                    user={user}
                  />
                </>
              )}

              {activeView === 'team' && <section className="member-panel">
                <div className="member-panel-heading">
                  <div>
                    <p className="eyebrow">PEOPLE & REPORTING</p>
                    <h2>Employees and organization</h2>
                    <p className="muted-copy">Browse workspace membership and reporting relationships. Roles control access; job titles describe organizational positions.</p>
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
                    <EmployeeDirectory
                      members={members}
                      onSelectMember={setSelectedEmployeeId}
                    />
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

              {activeView === 'team' && selectedEmployee && (
                <EmployeeProfileDrawer
                  key={selectedEmployee.user.id}
                  member={selectedEmployee}
                  members={members}
                  workspaceId={workspaceId}
                  role={workspace?.role}
                  onClose={() => setSelectedEmployeeId('')}
                />
              )}

              {activeView === 'projects' && !routeProjectId && (
                <section className="project-list-panel">
                  <div className="project-list-heading">
                    <div>
                      <p className="eyebrow">PROJECT PORTFOLIO</p>
                      <h2>Workspace projects</h2>
                    </div>
                    <span className="task-count">
                      {projectsPagination?.total ?? projects.length} projects
                    </span>
                  </div>
                  <form
                    className="project-list-filters"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setProjectSearch(projectSearchDraft.trim());
                      setProjectPage(1);
                    }}
                  >
                    <label>
                      Search projects
                      <input
                        type="search"
                        value={projectSearchDraft}
                        maxLength={120}
                        onChange={(event) => setProjectSearchDraft(event.target.value)}
                        placeholder="Search by project name"
                      />
                    </label>
                    <label>
                      Status
                      <select
                        value={projectStatusFilter}
                        onChange={(event) => {
                          setProjectStatusFilter(event.target.value);
                          setProjectPage(1);
                        }}
                      >
                        <option value="active">Active</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                    <button className="secondary-button" type="submit">Apply filters</button>
                    {(projectSearch || projectStatusFilter !== 'active') && (
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => {
                          setProjectSearchDraft('');
                          setProjectSearch('');
                          setProjectStatusFilter('active');
                          setProjectPage(1);
                        }}
                      >
                        Clear filters
                      </button>
                    )}
                  </form>
                  {isSuperAdmin && creatingProject && (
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
                  {loading ? (
                    <p className="empty-state">Loading projects…</p>
                  ) : projects.length > 0 ? (
                    <div className="project-card-grid">
                      {projects.map((project) => (
                        <ProjectCard key={project._id} project={project} members={members} />
                      ))}
                    </div>
                  ) : (
                    <div className="empty-state project-empty-state">
                      <strong>{projectSearch ? 'No matching projects' : `No ${projectStatusFilter} projects`}</strong>
                      <span>
                        {projectSearch
                          ? 'Try another project name or clear the current filters.'
                          : 'Projects available to your workspace role will appear here.'}
                      </span>
                    </div>
                  )}
                  {projectTotalPages > 1 && (
                    <div className="project-pagination" aria-label="Project pagination">
                      <span>
                        Page {projectsPagination?.page ?? projectPage} of {projectTotalPages}
                        {' · '}
                        {projectsPagination?.total ?? 0} projects
                      </span>
                      <div>
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={projectPage <= 1 || loading}
                          onClick={() => setProjectPage((page) => page - 1)}
                        >
                          Previous
                        </button>
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={projectPage >= projectTotalPages || loading}
                          onClick={() => setProjectPage((page) => page + 1)}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </section>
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
                  <label className="task-title-field">
                    Description <span className="optional-label">Optional</span>
                    <textarea
                      maxLength={5000}
                      rows={3}
                      value={taskForm.description}
                      onChange={(event) => setTaskForm({ ...taskForm, description: event.target.value })}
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
                      Your private reason is shown only when the server authorizes access to the request.
                    </p>
                  </div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setCreatingLeave((open) => !open)}
                    disabled={leaveBusyId === 'create'}
                  >
                    {creatingLeave ? 'Close form' : 'Request leave'}
                  </button>
                </div>

                <section className="leave-calendar" aria-label="Leave calendar">
                  <div className="leave-calendar-toolbar">
                    <div>
                      <h3>Leave calendar</h3>
                      <span>
                        {leaveCalendarStart.toLocaleDateString(undefined, { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' })}
                      </span>
                    </div>
                    <div className="leave-calendar-actions">
                      <button
                        className="calendar-icon-button"
                        type="button"
                        aria-label="Previous week"
                        onClick={() => setLeaveCalendarStart((date) => {
                          const next = new Date(date);
                          next.setUTCDate(next.getUTCDate() - 7);
                          return next;
                        })}
                      >
                        ‹
                      </button>
                      <button
                        className="calendar-icon-button"
                        type="button"
                        aria-label="Next week"
                        onClick={() => setLeaveCalendarStart((date) => {
                          const next = new Date(date);
                          next.setUTCDate(next.getUTCDate() + 7);
                          return next;
                        })}
                      >
                        ›
                      </button>
                    </div>
                  </div>
                  <div className="leave-calendar-grid">
                    <div className="leave-calendar-header">
                      <span>Team member</span>
                      {leaveCalendarDays.map((day) => (
                        <span key={day.toISOString()} className={day.getUTCDay() === 0 || day.getUTCDay() === 6 ? 'weekend-day' : ''}>
                          <small>{day.toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short' })}</small>
                          <strong>{day.getUTCDate()}</strong>
                        </span>
                      ))}
                    </div>
                    {leaveCalendarRows.slice(0, 8).map((member) => {
                      const memberId = String(member.user.id);
                      return (
                        <div className="leave-calendar-row" key={memberId}>
                          <button
                            className="leave-calendar-person"
                            type="button"
                            onClick={() => setSelectedLeaveRequestId(
                              leaveRequests.find((request) => String(request.employeeId) === memberId)?._id ?? '',
                            )}
                          >
                            <span className="leave-calendar-avatar">{member.user.name?.charAt(0)?.toUpperCase() ?? 'U'}</span>
                            <span>
                              <strong>{member.user.name}</strong>
                              <small>{member.jobTitle || member.role || 'Team member'}</small>
                            </span>
                          </button>
                          {leaveCalendarDays.map((day) => {
                            const dayKey = toLocalDateKey(day);
                            const request = leaveRequests.find((item) => (
                              String(item.employeeId) === memberId
                              && !['draft', 'cancelled', 'rejected'].includes(item.status)
                              && dayKey >= toLocalDateKey(item.startDate)
                              && dayKey <= toLocalDateKey(item.endDate)
                            ));
                            return (
                              <button
                                className={`leave-calendar-cell ${request ? `leave-calendar-event leave-calendar-event-${request.status} leave-calendar-event-${request.leaveType}` : ''}`}
                                type="button"
                                key={day.toISOString()}
                                onClick={() => request && setSelectedLeaveRequestId(request._id)}
                                aria-label={request ? `${member.user.name}: ${request.leaveType}` : `${member.user.name}: available`}
                              >
                                {request && (
                                  <span>
                                    <strong>{leaveTypes.find((type) => type.value === request.leaveType)?.label ?? request.leaveType}</strong>
                                    <small>{request.status}</small>
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </section>

                <div className="leave-list-controls">
                  <label>
                    Filter requests
                    <select
                      value={leaveStatusFilter}
                      onChange={(event) => {
                        setLeaveStatusFilter(event.target.value);
                        setLeavePage(1);
                        setSelectedLeaveRequestId('');
                        setConfirmingLeaveCoverId('');
                      }}
                    >
                      <option value="">All statuses</option>
                      <option value="draft">Draft</option>
                      <option value="pending">Pending</option>
                      <option value="approved">Approved</option>
                      <option value="rejected">Rejected</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </label>
                  <span>
                    {leavePagination?.total ?? leaveRequests.length} authorized request(s)
                    {leavePagination?.totalPages > 1
                      ? ` · Page ${leavePagination.page} of ${leavePagination.totalPages}`
                      : ''}
                  </span>
                </div>

                {approvalsToReview.length === 0 && (
                  <div className="leave-group">
                    <div className="leave-group-heading">
                      <h3>Needs your review</h3>
                    </div>
                    <p className="empty-state">No pending approvals are available to you on this page.</p>
                  </div>
                )}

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
                    <p className="leave-workflow-note">
                      Reviewing or approving leave does not change task ownership. Any reassignment requires a separate confirmation below.
                    </p>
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
                          <button
                            className="leave-details-button"
                            type="button"
                            onClick={() => setSelectedLeaveRequestId(request._id)}
                          >
                            Details &amp; decision history
                          </button>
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
                                  {impact.tasks.map((task) => {
                                    const taskConfirmationId = `${request._id}:${task._id}`;
                                    return (
                                      <li key={task._id} className="leave-impact-task">
                                        <div className="leave-impact-task-heading">
                                          <strong>{task.title}</strong>
                                          <span>
                                            Owner: {request.employeeName}
                                            {' · '}Due {formatDate(task.dueDate)}
                                            {' · '}{task.status.replace(/_/g, ' ')}
                                            {' · '}{task.priority} priority
                                          </span>
                                          {task.remainingEstimateHours != null || task.estimateHours != null ? (
                                            <span>
                                              Remaining estimate: {task.remainingEstimateHours ?? task.estimateHours}h
                                            </span>
                                          ) : (
                                            <span>Task effort estimate unavailable</span>
                                          )}
                                          {task.requiredSkills?.length > 0 && (
                                            <span>Required skills: {task.requiredSkills.join(', ')}</span>
                                          )}
                                        </div>
                                        <Link to={`/tasks?${task.projectId ? `project=${task.projectId}&` : ''}assigneeId=${request.employeeId}`}>
                                          Review task and handover history
                                        </Link>
                                        <ul className="leave-cover-candidates">
                                          {task.eligibleCandidates.length ? task.eligibleCandidates.map((candidate) => {
                                            const skillList = impact.candidateSkills?.[candidate.userId] ?? [];
                                            const capacity = candidate.capacityFactors;
                                            const confirmationId = `${taskConfirmationId}:${candidate.userId}`;
                                            return (
                                              <li key={candidate.userId}>
                                                <div className="leave-candidate-heading">
                                                  <strong>{candidate.name}</strong>
                                                  <span>
                                                    {candidate.recommendationFit}/100
                                                    {' · '}
                                                    {capacity?.mode === 'capacity_aware' ? 'capacity-aware fit' : 'workload heuristic'}
                                                  </span>
                                                </div>
                                                <p>
                                                  {candidate.openTasks} open · {candidate.overdueTasks} overdue · {candidate.dueSoonTasks} due soon
                                                  {capacity?.dataStatus === 'sufficient'
                                                    ? ` · ${capacity.assignedHours}h assigned · ${capacity.availableHours}h available`
                                                    : ' · capacity data insufficient'}
                                                </p>
                                                <p>
                                                  Skills: {skillList.length
                                                    ? skillList.map((skill) => `${skill.name}${skill.level ? ` (level ${skill.level})` : ''}`).join(', ')
                                                    : 'No skills recorded'}
                                                </p>
                                                {canAssignTasks && (
                                                  confirmingLeaveCoverId === confirmationId ? (
                                                    <div className="leave-cover-confirmation" role="group" aria-label={`Confirm reassignment to ${candidate.name}`}>
                                                      <p>
                                                        Confirm moving “{task.title}” from {request.employeeName} to {candidate.name}. Leave approval alone will not reassign it.
                                                      </p>
                                                      <button
                                                        className="approve-button"
                                                        type="button"
                                                        disabled={rowBusy}
                                                        onClick={() => assignLeaveCover(request, task, candidate)}
                                                      >
                                                        Confirm reassignment
                                                      </button>
                                                      <button
                                                        className="text-button"
                                                        type="button"
                                                        onClick={() => setConfirmingLeaveCoverId('')}
                                                      >
                                                        Keep current owner
                                                      </button>
                                                    </div>
                                                  ) : (
                                                    <button
                                                      className="text-button"
                                                      type="button"
                                                      disabled={rowBusy}
                                                      onClick={() => setConfirmingLeaveCoverId(confirmationId)}
                                                    >
                                                      Review reassignment
                                                    </button>
                                                  )
                                                )}
                                              </li>
                                            );
                                          }) : <li>No eligible replacement candidates.</li>}
                                        </ul>
                                      </li>
                                    );
                                  })}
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
                    <span className="task-count">{myLeaveRequests.length} on this page</span>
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
                            <button
                              className="leave-details-button"
                              type="button"
                              onClick={() => setSelectedLeaveRequestId(request._id)}
                            >
                              Details &amp; decision history
                            </button>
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
                {leavePagination?.totalPages > 1 && (
                  <div className="leave-pagination" aria-label="Leave request pagination">
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={leavePage <= 1 || loading}
                      onClick={() => {
                        setSelectedLeaveRequestId('');
                        setConfirmingLeaveCoverId('');
                        setLeavePage((page) => page - 1);
                      }}
                    >
                      Previous
                    </button>
                    <span>Page {leavePagination.page} of {leavePagination.totalPages}</span>
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={leavePage >= leavePagination.totalPages || loading}
                      onClick={() => {
                        setSelectedLeaveRequestId('');
                        setConfirmingLeaveCoverId('');
                        setLeavePage((page) => page + 1);
                      }}
                    >
                      Next
                    </button>
                  </div>
                )}
                {selectedLeaveRequest && (
                  <LeaveRequestDetailsDrawer
                    key={selectedLeaveRequest._id}
                    request={selectedLeaveRequest}
                    workspaceId={workspaceId}
                    user={user}
                    onClose={() => setSelectedLeaveRequestId('')}
                  />
                )}
                <ApprovalDelegationsPanel workspaceId={workspaceId} role={workspace?.role} />
              </section>}

              {routeProjectId && currentProject && (
                <section className="project-overview">
                  {editingProjectId === currentProject._id && projectEditForm ? (
                    <form
                      className="project-edit-form"
                      onSubmit={(event) => saveProjectDetails(event, currentProject)}
                    >
                      <label>
                        Project name
                        <input
                          required
                          minLength={2}
                          maxLength={120}
                          value={projectEditForm.name}
                          onChange={(event) => setProjectEditForm({
                            ...projectEditForm,
                            name: event.target.value,
                          })}
                        />
                      </label>
                      <label>
                        Description
                        <textarea
                          maxLength={2000}
                          rows={3}
                          value={projectEditForm.description}
                          onChange={(event) => setProjectEditForm({
                            ...projectEditForm,
                            description: event.target.value,
                          })}
                        />
                      </label>
                      <div className="task-form-grid">
                        <label>
                          Start date
                          <input
                            type="date"
                            value={projectEditForm.startDate}
                            onChange={(event) => setProjectEditForm({
                              ...projectEditForm,
                              startDate: event.target.value,
                            })}
                          />
                        </label>
                        <label>
                          Due date
                          <input
                            type="date"
                            value={projectEditForm.dueDate}
                            onChange={(event) => setProjectEditForm({
                              ...projectEditForm,
                              dueDate: event.target.value,
                            })}
                          />
                        </label>
                      </div>
                      <div className="form-actions">
                        <button className="primary-button compact-button" type="submit" disabled={projectBusyId === currentProject._id}>
                          {projectBusyId === currentProject._id ? 'Saving…' : 'Save project'}
                        </button>
                        <button
                          className="text-button"
                          type="button"
                          disabled={projectBusyId === currentProject._id}
                          onClick={() => {
                            setEditingProjectId('');
                            setProjectEditForm(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="project-overview-heading">
                      <p className="muted-copy">{currentProject.description || 'No project description.'}</p>
                      {isWorkspaceAdmin && (
                        <div className="project-overview-actions">
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => startEditingProject(currentProject)}
                          >
                            Edit project
                          </button>
                          {archiveConfirmationProjectId === currentProject._id ? (
                            <>
                              <button
                                className="reject-button"
                                type="button"
                                disabled={projectBusyId === currentProject._id}
                                onClick={() => archiveProject(currentProject)}
                              >
                                {projectBusyId === currentProject._id ? 'Archiving…' : 'Confirm archive'}
                              </button>
                              <button
                                className="text-button"
                                type="button"
                                disabled={projectBusyId === currentProject._id}
                                onClick={() => setArchiveConfirmationProjectId('')}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => setArchiveConfirmationProjectId(currentProject._id)}
                            >
                              Archive project
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="project-detail-meta" aria-label="Project information">
                    <span className={`project-status-badge project-status-${currentProject.status}`}>
                      {currentProject.status}
                    </span>
                    <span>Manager: {currentProjectManager?.user.name ?? 'Details unavailable'}</span>
                    <span>{currentProject.memberIds.length} members</span>
                    {currentProject.startDate && <span>Starts {formatDate(currentProject.startDate)}</span>}
                    {currentProject.dueDate && <span>Due {formatDate(currentProject.dueDate)}</span>}
                  </div>
                  {projectMessage && <p className="task-row-message" role="status">{projectMessage}</p>}
                  <section className="project-task-progress" aria-label="Project task progress">
                    <div className="project-task-progress-heading">
                      <div>
                        <h2>Task progress</h2>
                        <p>{projectCompletedTaskCount} of {projectTasks.length} tasks completed</p>
                      </div>
                      <strong>{projectProgressPercent}%</strong>
                    </div>
                    <div
                      className="project-task-progress-track"
                      role="progressbar"
                      aria-label="Project task completion"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={projectProgressPercent}
                    >
                      <span style={{ width: `${projectProgressPercent}%` }} />
                    </div>
                    {!projectTasks.length && <p className="muted-copy">No active tasks in this project yet.</p>}
                  </section>
                  <div className="project-overview-stats">
                    {taskStatuses.map((status) => (
                      <StatCard
                        key={status.value}
                        label={status.label}
                        value={projectTasks.filter((task) => task.status === status.value).length}
                        tone={status.value === 'completed' ? 'green' : 'default'}
                      />
                    ))}
                    <StatCard
                      label="Overdue"
                      value={projectTasks.filter((task) => task.status !== 'completed'
                        && task.dueDate && new Date(task.dueDate) < new Date()).length}
                      tone="rose"
                    />
                  </div>
                  {isWorkspaceAdmin && (
                    <form
                      className="project-members-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        saveProjectMembers(currentProject);
                      }}
                    >
                      <div>
                        <h2>Project members</h2>
                        <p className="muted-copy">
                          Only active workspace members added here can be assigned to this project's tasks.
                        </p>
                      </div>
                      <label>
                        Workspace role
                        <select
                          value={projectMemberRole}
                          onChange={(event) => setProjectMemberRole(event.target.value)}
                        >
                          <option value="">All roles</option>
                          <option value="employee">Employee</option>
                          <option value="manager">Manager</option>
                          <option value="super_admin">Super Admin</option>
                          <option value="owner">Owner</option>
                          <option value="it_admin">IT Admin</option>
                          <option value="procurement">Procurement</option>
                          <option value="finance">Finance</option>
                        </select>
                      </label>
                      {projectMemberRole === 'manager' && (
                        <p className="muted-copy">
                          This filter only shows managers. Choose Employee to find and add an employee to the project.
                        </p>
                      )}
                      <label>
                        Search employees
                        <input
                          type="search"
                          value={projectMemberSearch}
                          onChange={(event) => setProjectMemberSearch(event.target.value)}
                          placeholder="Search by name or email"
                          autoComplete="off"
                        />
                      </label>
                      <fieldset className="project-member-options">
                        <legend>Eligible members</legend>
                        <span className="optional-label">
                          {selectedProjectMemberIds.length} member(s) selected
                        </span>
                        {projectMemberCandidates.map((member) => {
                          const isSelected = selectedProjectMemberIds.includes(member.user.id);
                          const openTaskCount = visibleTasks.filter((task) => (
                            task.assigneeId === member.user.id && task.status !== 'completed'
                          )).length;
                          return (
                            <label key={member.user.id}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={projectMemberSavingId === currentProject._id}
                                onChange={(event) => {
                                  const nextIds = event.target.checked
                                    ? [...selectedProjectMemberIds, member.user.id]
                                    : selectedProjectMemberIds.filter((id) => id !== member.user.id);
                                  setProjectMemberDrafts((drafts) => ({
                                    ...drafts,
                                    [currentProject._id]: nextIds,
                                  }));
                                }}
                              />
                              <span>
                                {member.user.name} · {member.role.replace(/_/g, ' ')} · {openTaskCount} open task(s)
                              </span>
                            </label>
                          );
                        })}
                      </fieldset>
                      {projectMemberCandidates.length === 0 && (
                        <p className="muted-copy">No active employees match that search.</p>
                      )}
                      {projectMemberMessages[currentProject._id] && (
                        <p className="task-row-message" role="status">
                          {projectMemberMessages[currentProject._id]}
                        </p>
                      )}
                      {!hasProjectMemberChanges && (
                        <p className="muted-copy">
                          No membership changes to save yet. Find and check the employee you want to add.
                        </p>
                      )}
                      <button
                        className="primary-button compact-button"
                        type="submit"
                        disabled={
                          projectMemberSavingId === currentProject._id
                          || !hasProjectMemberChanges
                        }
                      >
                        {projectMemberSavingId === currentProject._id ? 'Saving…' : 'Save project members'}
                      </button>
                    </form>
                  )}
                  <section className="project-workload">
                    <h2>Work assigned to the team</h2>
                    {members
                      .filter((member) => currentProject.memberIds.some(
                        (id) => String(id) === member.user.id,
                      ))
                      .map((member) => {
                        const assigned = projectTasks.filter((task) => task.assigneeId === member.user.id);
                        const completed = assigned.filter((task) => task.status === 'completed').length;
                        return (
                          <div className="project-workload-row" key={member.user.id}>
                            <span>{member.user.name}</span>
                            <span>{assigned.length} tasks · {completed} completed</span>
                            <Link to={`/tasks?project=${routeProjectId}&assigneeId=${member.user.id}`}>View tasks</Link>
                          </div>
                        );
                      })}
                    {projectTasks.some((task) => !task.assigneeId) && (
                      <p className="muted-copy">
                        {projectTasks.filter((task) => !task.assigneeId).length} task(s) are unassigned.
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
                  <span className="task-count">
                    {routeProjectId ? visibleTasks.length : tasksPagination?.total ?? visibleTasks.length} tasks
                  </span>
                </div>
                <div className="task-filter-bar" aria-label="Task filters">
                  <label>
                    Status
                    <select
                      value={taskStatusFilter}
                      onChange={(event) => {
                        setTaskPage(1);
                        setTaskStatusFilter(event.target.value);
                        setTaskDrawerId('');
                      }}
                    >
                      <option value="">All statuses</option>
                      {taskStatuses.map((status) => (
                        <option key={status.value} value={status.value}>{status.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select
                      value={taskPriorityFilter}
                      onChange={(event) => {
                        setTaskPage(1);
                        setTaskPriorityFilter(event.target.value);
                        setTaskDrawerId('');
                      }}
                    >
                      <option value="">All priorities</option>
                      {priorities.map((priority) => (
                        <option key={priority} value={priority}>{priority}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Assignee
                    <select
                      value={searchParams.get('assigneeId') ?? ''}
                      onChange={(event) => {
                        const { value } = event.target;
                        setTaskPage(1);
                        setTaskDrawerId('');
                        setSearchParams((current) => {
                          const next = new URLSearchParams(current);
                          if (value) next.set('assigneeId', value);
                          else next.delete('assigneeId');
                          return next;
                        });
                      }}
                    >
                      <option value="">All assignees</option>
                      {members.map((member) => (
                        <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Due from
                    <input
                      type="date"
                      max={taskDueBeforeFilter || undefined}
                      value={taskDueAfterFilter}
                      onChange={(event) => {
                        setTaskPage(1);
                        setTaskDueAfterFilter(event.target.value);
                        setTaskDrawerId('');
                      }}
                    />
                  </label>
                  <label>
                    Due through
                    <input
                      type="date"
                      min={taskDueAfterFilter || undefined}
                      value={taskDueBeforeFilter}
                      onChange={(event) => {
                        setTaskPage(1);
                        setTaskDueBeforeFilter(event.target.value);
                        setTaskDrawerId('');
                      }}
                    />
                  </label>
                  <button
                    className="text-button"
                    type="button"
                    disabled={
                      !taskStatusFilter
                      && !taskPriorityFilter
                      && !taskDueAfterFilter
                      && !taskDueBeforeFilter
                      && !searchParams.get('assigneeId')
                      && !projectFilter
                    }
                    onClick={() => {
                      setTaskStatusFilter('');
                      setTaskPriorityFilter('');
                      setTaskDueAfterFilter('');
                      setTaskDueBeforeFilter('');
                      setTaskPage(1);
                      setTaskDrawerId('');
                      if (!routeProjectId) setProjectFilter('');
                      setSearchParams((current) => {
                        const next = new URLSearchParams(current);
                        next.delete('assigneeId');
                        if (!routeProjectId) next.delete('project');
                        return next;
                      });
                    }}
                  >
                    Clear filters
                  </button>
                </div>

                <div className="task-view-toolbar">
                  <p>
                    {tasksPagination?.total > visibleTasks.length
                      ? `Showing ${visibleTasks.length} of ${tasksPagination.total} matching tasks`
                      : `${visibleTasks.length} matching task${visibleTasks.length === 1 ? '' : 's'}`}
                  </p>
                  <div className="task-view-toggle" role="group" aria-label="Task view">
                    <button
                      className={taskViewMode === 'list' ? 'is-selected' : ''}
                      type="button"
                      aria-pressed={taskViewMode === 'list'}
                      onClick={() => setTaskViewMode('list')}
                    >
                      List
                    </button>
                    <button
                      className={taskViewMode === 'board' ? 'is-selected' : ''}
                      type="button"
                      aria-pressed={taskViewMode === 'board'}
                      onClick={() => setTaskViewMode('board')}
                    >
                      Board
                    </button>
                  </div>
                </div>

                {loading ? (
                  <p className="empty-state">Loading your workspace…</p>
                ) : visibleTasks.length === 0 ? (
                  <div className="empty-state task-empty">
                    <strong>No tasks here yet</strong>
                    <span>Create a task to give your next step a home.</span>
                  </div>
                ) : taskViewMode === 'board' ? (
                  <TaskBoard
                    tasks={visibleTasks}
                    statuses={taskStatuses}
                    members={members}
                    projects={currentProject && !projects.some((project) => project._id === currentProject._id)
                      ? [...projects, currentProject]
                      : projects}
                    onOpenTask={(task) => setTaskDrawerId(task._id)}
                    isPartial={Boolean(!routeProjectId && tasksPagination?.total > visibleTasks.length)}
                  />
                ) : (
                  <div className="task-list">
                    {visibleTasks.map((task) => {
                      const draftStatus = statusDrafts[task._id];
                      const hasDraft = draftStatus && draftStatus !== task.status;
                      const draftAssignee = assigneeDrafts[task._id];
                      const hasAssigneeDraft = draftAssignee !== undefined
                        && draftAssignee !== (task.assigneeId ?? '');
                      const taskProject = taskProjectFor(task);
                      const taskAssignees = eligibleAssigneesForTask(task);
                      const canUpdateTaskStatus = canUpdateTaskStatusFor(task);
                      const canEditTask = canEditTaskFor(task);
                      const isEditingTask = editingTaskId === task._id;
                      const assignedMember = members.find((member) => member.user.id === task.assigneeId);
                      const rowBusy = taskBusyId === task._id;
                      return (
                        <article className="task-row" key={task._id}>
                          <div className={`task-status-mark status-${task.status}`} aria-hidden="true" />
                          <div className="task-details">
                            {isEditingTask ? (
                              <form className="task-edit-form" onSubmit={(event) => saveTaskDetails(event, task)}>
                                <label>
                                  Task title
                                  <input
                                    required
                                    minLength={2}
                                    maxLength={160}
                                    value={taskEditDraft?.title ?? ''}
                                    onChange={(event) => setTaskEditDraft({
                                      ...taskEditDraft,
                                      title: event.target.value,
                                    })}
                                  />
                                </label>
                                <label>
                                  Description
                                  <textarea
                                    maxLength={5000}
                                    rows={3}
                                    value={taskEditDraft?.description ?? ''}
                                    onChange={(event) => setTaskEditDraft({
                                      ...taskEditDraft,
                                      description: event.target.value,
                                    })}
                                  />
                                </label>
                                <div className="task-form-grid">
                                  <label>
                                    Project
                                    <select
                                      value={taskEditDraft?.projectId ?? ''}
                                      onChange={(event) => setTaskEditDraft({
                                        ...taskEditDraft,
                                        projectId: event.target.value,
                                      })}
                                    >
                                      <option value="">No project</option>
                                      {projects.map((project) => (
                                        <option key={project._id} value={project._id}>{project.name}</option>
                                      ))}
                                    </select>
                                  </label>
                                  <label>
                                    Priority
                                    <select
                                      value={taskEditDraft?.priority ?? task.priority}
                                      onChange={(event) => setTaskEditDraft({
                                        ...taskEditDraft,
                                        priority: event.target.value,
                                      })}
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
                                      value={taskEditDraft?.dueDate ?? ''}
                                      onChange={(event) => setTaskEditDraft({
                                        ...taskEditDraft,
                                        dueDate: event.target.value,
                                      })}
                                    />
                                  </label>
                                </div>
                                <div className="form-actions">
                                  <button className="primary-button compact-button" type="submit" disabled={rowBusy}>
                                    {rowBusy ? 'Saving…' : 'Save task'}
                                  </button>
                                  <button
                                    className="text-button"
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => {
                                      setEditingTaskId('');
                                      setTaskEditDraft(null);
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <strong>{task.title}</strong>
                                {task.description && <p className="muted-copy">{task.description}</p>}
                                <div className="task-meta">
                                  <span className={`priority priority-${task.priority}`}>{task.priority}</span>
                                  {task.dueDate && (
                                    <span>Due {new Date(task.dueDate).toLocaleDateString()}</span>
                                  )}
                                  {task.completedAt && (
                                    <span>Completed {new Date(task.completedAt).toLocaleDateString()}</span>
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
                                  {task.assigneeId === user?.id && workspace?.role === 'employee' && (
                                    <span className="task-assignment-hint">Assigned to you · update status as work progresses</span>
                                  )}
                                  {!canUpdateTaskStatus && (
                                    <span className="task-status-label">
                                      Status: {taskStatuses.find((status) => status.value === task.status)?.label ?? task.status}
                                    </span>
                                  )}
                                </div>
                              </>
                            )}
                            {rowMessages[task._id] && (
                              <p className="task-row-message" role="status">{rowMessages[task._id]}</p>
                            )}
                          </div>
                          <div className="task-actions">
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => setTaskDrawerId(task._id)}
                            >
                              Details
                            </button>
                            {canEditTask && !isEditingTask && (
                              <button
                                className="text-button"
                                type="button"
                                disabled={rowBusy}
                                onClick={() => startEditingTask(task)}
                              >
                                Edit
                              </button>
                            )}
                            {canEditTask && !isEditingTask && (
                              archiveConfirmationTaskId === task._id ? (
                                <>
                                  <button
                                    className="reject-button"
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => archiveTask(task)}
                                  >
                                    {rowBusy ? 'Archiving…' : 'Confirm archive'}
                                  </button>
                                  <button
                                    className="text-button"
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => setArchiveConfirmationTaskId('')}
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <button
                                  className="text-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => setArchiveConfirmationTaskId(task._id)}
                                >
                                  Archive
                                </button>
                              )
                            )}
                            {!isEditingTask && canUpdateTaskStatus && (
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
                            {!isEditingTask && canUpdateTaskStatus && hasDraft && (
                              <button
                                className="retry-button"
                                type="button"
                                onClick={() => saveTaskStatus(task, draftStatus)}
                              >
                                Retry
                              </button>
                            )}
                            {!isEditingTask && canAssignTasks && (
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
                                        ? (
                                          <>
                                            Add an active member to this project before assigning this task.{' '}
                                            {isWorkspaceAdmin && (
                                              <Link to={`/projects/${taskProject._id}`}>Manage project members</Link>
                                            )}
                                          </>
                                        )
                                        : 'No active workspace members are eligible for assignment.'}
                                  </span>
                                )}
                                {isWorkspaceAdmin && taskProject && (
                                  <Link
                                    className="text-button"
                                    to={`/projects/${taskProject._id}`}
                                  >
                                    Manage project members
                                  </Link>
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
                {activeView === 'tasks' && !routeProjectId && taskTotalPages > 1 && (
                  <div className="task-pagination" aria-label="Task pagination">
                    <span>
                      Page {tasksPagination?.page ?? taskPage} of {taskTotalPages}
                      {' · '}
                      {tasksPagination?.total ?? 0} matching tasks
                    </span>
                    <div>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={taskPage <= 1 || loading}
                        onClick={() => {
                          setTaskDrawerId('');
                          setTaskPage((page) => page - 1);
                        }}
                      >
                        Previous
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={taskPage >= taskTotalPages || loading}
                        onClick={() => {
                          setTaskDrawerId('');
                          setTaskPage((page) => page + 1);
                        }}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </section>}
              {taskDrawerTask && (
                <TaskDetailDrawer
                  key={taskDrawerTask._id}
                  task={taskDrawerTask}
                  workspaceId={workspaceId}
                  members={members}
                  projects={currentProject && !projects.some((project) => project._id === currentProject._id)
                    ? [...projects, currentProject]
                    : projects}
                  user={user}
                  role={workspace?.role}
                  canEdit={canEditTaskFor(taskDrawerTask)}
                  canUpdateStatus={canUpdateTaskStatusFor(taskDrawerTask)}
                  canAssign={canAssignTasks}
                  eligibleAssignees={taskDrawerAssignees}
                  busy={taskBusyId === taskDrawerTask._id}
                  message={rowMessages[taskDrawerTask._id]}
                  onClose={() => setTaskDrawerId('')}
                  onEdit={(task) => {
                    setTaskViewMode('list');
                    setTaskDrawerId('');
                    startEditingTask(task);
                  }}
                  onStatusChange={saveTaskStatus}
                  onAssigneeChange={saveTaskAssignee}
                />
              )}
            </>
          )}
      </section>
    </div>
  );
}
