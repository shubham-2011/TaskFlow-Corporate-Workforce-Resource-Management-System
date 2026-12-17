import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import NotificationInbox from './NotificationInbox';
import { api } from '../services/api';
import {
  AtRiskTaskList,
  DashboardEmptyState,
  DashboardQueueCard,
  DashboardSectionHeader,
  DashboardSkeleton,
  DashboardStatCard,
  PriorityBreakdown,
  ProjectOverviewCard,
  TaskStatusChart,
  WorkforceCapacityCard,
} from './DashboardWidgets';

const RESOURCE_STAGES_BY_ROLE = {
  manager: ['manager_review'],
  it_admin: ['it_review'],
  finance: ['finance_review'],
  procurement: ['finance_review'],
  super_admin: ['manager_review', 'it_review', 'finance_review'],
};
const NO_RESOURCE_STAGES = [];

function toListResponse(response) {
  return {
    items: response.data.data ?? [],
    pagination: response.data.pagination ?? null,
  };
}

function newInsight(patch = {}) {
  return { loading: true, error: '', data: null, ...patch };
}

function isComplete(insight) {
  const pagination = insight?.data?.pagination;
  return Boolean(pagination && pagination.total <= insight.data.items.length);
}

function countDisplay(insights, actionableItems) {
  const complete = insights.every(isComplete);
  return {
    count: actionableItems.length,
    partial: !complete,
  };
}

function approvalLabel(request) {
  return request.employeeName || request.requesterName || 'Workspace request';
}

function memberEmployeeCount(members) {
  return members.filter((member) => member.role === 'employee' && member.user?.active).length;
}

export default function DashboardOverview({
  workspaceId,
  workspace,
  user,
  summary,
  members = [],
  projects = [],
  tasks = [],
  loading,
}) {
  const role = workspace?.role;
  const [insightSnapshot, setInsightSnapshot] = useState({ workspaceId: null, data: {} });
  const [projectProgressSnapshot, setProjectProgressSnapshot] = useState({ workspaceId: null, data: {} });
  const insights = insightSnapshot.workspaceId === workspaceId ? insightSnapshot.data : {};
  const projectProgress = projectProgressSnapshot.workspaceId === workspaceId ? projectProgressSnapshot.data : {};
  const canViewCapacity = ['super_admin', 'owner', 'manager', 'employee'].includes(role);
  const canReviewLeave = ['super_admin', 'owner', 'manager'].includes(role);
  const resourceStages = RESOURCE_STAGES_BY_ROLE[role] ?? NO_RESOURCE_STAGES;
  const showOwnRequests = role === 'employee' || role === 'owner';
  const showInventory = ['employee', 'owner', 'it_admin', 'super_admin'].includes(role);
  const showPurchaseOrders = ['finance', 'procurement'].includes(role);

  useEffect(() => {
    if (!workspaceId) {
      setInsightSnapshot({ workspaceId, data: {} });
      return undefined;
    }
    let active = true;
    const plan = [];
    const leaveParams = {
      limit: 100,
      ...(['employee'].includes(role) ? {} : { status: 'pending' }),
    };
    plan.push([
      'leave',
      () => api.get(`/workspaces/${workspaceId}/leave-requests`, { params: leaveParams })
        .then(toListResponse),
    ]);

    if (showOwnRequests) {
      plan.push([
        'myResources',
        () => api.get(`/workspaces/${workspaceId}/resource-requests`, { params: { limit: 100 } })
          .then(toListResponse),
      ]);
    }
    resourceStages.forEach((stage) => {
      plan.push([
        `resource:${stage}`,
        () => api.get(`/workspaces/${workspaceId}/resource-requests`, {
          params: { status: stage, limit: 100 },
        }).then(toListResponse),
      ]);
    });
    if (canViewCapacity) {
      plan.push([
        'capacity',
        () => api.get(`/workspaces/${workspaceId}/workload/team`).then(({ data }) => data),
      ]);
    }
    if (showInventory) {
      plan.push([
        'assets',
        () => api.get(`/workspaces/${workspaceId}/resources`).then(({ data }) => data.data),
      ]);
      plan.push([
        'licences',
        () => api.get(`/workspaces/${workspaceId}/licences`).then(({ data }) => data.data),
      ]);
    }
    if (showPurchaseOrders) {
      plan.push([
        'purchaseOrders',
        () => api.get(`/workspaces/${workspaceId}/purchase-orders`).then(({ data }) => data.data),
      ]);
    }

    setInsightSnapshot({
      workspaceId,
      data: Object.fromEntries(plan.map(([key]) => [key, newInsight()])),
    });
    Promise.all(plan.map(async ([key, fetchData]) => {
      try {
        const data = await fetchData();
        if (active) {
          setInsightSnapshot((current) => current.workspaceId !== workspaceId
            ? current
            : {
              workspaceId,
              data: {
                ...current.data,
                [key]: { loading: false, error: '', data },
              },
            });
        }
      } catch (error) {
        if (active) {
          setInsightSnapshot((current) => current.workspaceId !== workspaceId
            ? current
            : {
              workspaceId,
              data: {
                ...current.data,
                [key]: {
                  loading: false,
                  error: error.response?.data?.error?.message ?? 'Unable to load this dashboard section.',
                  data: null,
                },
              },
            });
        }
      }
    }));
    return () => {
      active = false;
    };
  }, [workspaceId, role, showOwnRequests, showInventory, showPurchaseOrders, canViewCapacity, resourceStages]);

  useEffect(() => {
    if (!workspaceId || !projects.length) {
      setProjectProgressSnapshot({ workspaceId, data: {} });
      return undefined;
    }
    let active = true;
    const visibleProjects = projects.slice(0, 4);
    setProjectProgressSnapshot({
      workspaceId,
      data: Object.fromEntries(visibleProjects.map((project) => [project._id, { state: 'loading' }])),
    });
    Promise.all(visibleProjects.map(async (project) => {
      try {
        const { data } = await api.get(
          `/workspaces/${workspaceId}/projects/${project._id}/tasks`,
          { params: { page: 1, limit: 100 } },
        );
        const taskList = data.data ?? [];
        const total = data.pagination?.total;
        if (!Number.isInteger(total) || taskList.length < total) {
          return [project._id, { state: 'incomplete', message: 'More than 100 tasks or incomplete pagination; progress not calculated.' }];
        }
        return [
          project._id,
          {
            state: 'complete',
            total,
            completed: taskList.filter((task) => task.status === 'completed').length,
          },
        ];
      } catch (error) {
        return [
          project._id,
          {
            state: 'incomplete',
            message: error.response?.data?.error?.message ?? 'Project task data could not be loaded.',
          },
        ];
      }
    })).then((entries) => {
      if (active) {
        setProjectProgressSnapshot((current) => current.workspaceId !== workspaceId
          ? current
          : { workspaceId, data: Object.fromEntries(entries) });
      }
    });
    return () => {
      active = false;
    };
  }, [workspaceId, projects]);

  const leaveInsight = insights.leave;
  const leaveRequests = leaveInsight?.data?.items ?? [];
  const leaveApprovals = canReviewLeave
    ? leaveRequests.filter((request) => (
      request.status === 'pending'
      && request.employeeId !== user?.id
      && (role === 'super_admin' || request.approverId === user?.id || role === 'manager')
    ))
    : [];
  const resourceApprovalInsights = resourceStages.map((stage) => insights[`resource:${stage}`]).filter(Boolean);
  const resourceApprovals = resourceApprovalInsights.flatMap((insight) => insight.data?.items ?? [])
    .filter((request) => {
      if (request.requesterId === user?.id) return false;
      if (role === 'super_admin') return ['manager_review', 'it_review', 'finance_review'].includes(request.status);
      if (role === 'manager') return request.status === 'manager_review' && request.managerId === user?.id;
      if (role === 'it_admin') return request.status === 'it_review';
      return ['finance', 'procurement'].includes(role) && request.status === 'finance_review';
    });
  const approvalInsights = [
    ...(canReviewLeave ? [leaveInsight] : []),
    ...resourceApprovalInsights,
  ].filter(Boolean);
  const actionableApprovals = [...leaveApprovals, ...resourceApprovals];
  const approvalSummary = countDisplay(approvalInsights, actionableApprovals);
  const resourceListInsights = resourceStages.map((stage) => insights[`resource:${stage}`]).filter(Boolean);
  const ownResourceInsight = insights.myResources;
  const ownResourceRequests = (ownResourceInsight?.data?.items ?? [])
    .filter((request) => role !== 'owner' || request.requesterId === user?.id);
  const ownLeaveRequests = leaveRequests.filter((request) => request.employeeId === user?.id);
  const workloadState = insights.capacity ?? newInsight();
  const assets = insights.assets?.data ?? [];
  const licences = insights.licences?.data ?? [];
  const assignedLicences = licences.flatMap((licence) => (licence.activeAssignments ?? [])
    .filter((assignment) => assignment.assigneeId === user?.id)
    .map((assignment) => ({ ...assignment, licenceName: licence.name })));
  const activeEmployeeCount = useMemo(() => memberEmployeeCount(members), [members]);
  const isWorkspaceExecutive = ['owner', 'super_admin'].includes(role);
  const canSeeApprovalStat = canReviewLeave || resourceStages.length > 0;
  const isEmployee = role === 'employee';
  const metricInsights = [
    ...(canReviewLeave ? [leaveInsight] : []),
    ...resourceListInsights,
  ].filter(Boolean);
  const metricLoading = canSeeApprovalStat
    && (metricInsights.length === 0 || metricInsights.some((item) => item.loading));
  const metricError = metricInsights.some((item) => item.error);
  const stats = [
    ...(isWorkspaceExecutive ? [{
      label: 'Employees',
      value: summary ? activeEmployeeCount : undefined,
      helper: 'Active employee memberships',
      tone: 'violet',
    }] : []),
    {
      label: isEmployee ? 'My active projects' : 'Active projects',
      value: summary?.activeProjects,
      helper: isEmployee ? 'Projects you belong to' : 'In your dashboard scope',
      tone: 'blue',
    },
    {
      label: isEmployee ? 'My open tasks' : 'Open tasks',
      value: summary?.openTasks,
      helper: isEmployee ? 'Assigned to you' : 'In your dashboard scope',
      tone: 'amber',
    },
    {
      label: 'Overdue tasks',
      value: summary?.overdueTasks,
      helper: isEmployee ? 'Assigned to you' : 'In your dashboard scope',
      tone: 'rose',
    },
    ...(canSeeApprovalStat ? [{
      label: 'Pending approvals',
      value: metricLoading ? undefined : metricError && actionableApprovals.length === 0
        ? '—'
        : approvalSummary.partial && approvalSummary.count === 0
          ? 'Review'
          : approvalSummary.partial ? `≥${approvalSummary.count}` : approvalSummary.count,
      helper: metricError ? 'Some approval queues could not be loaded' : 'Requests you can review',
      tone: 'green',
    }] : []),
  ];
  const memberNames = new Map(members.map((member) => [member.user?.id, member.user?.name]));
  const taskList = tasks.filter((task) => !task.archivedAt);
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const upcomingTasks = taskList
    .filter((task) => task.dueDate && new Date(task.dueDate).getTime() >= todayStart.getTime())
    .sort((left, right) => new Date(left.dueDate) - new Date(right.dueDate));
  const leaveQueueItems = leaveApprovals.map((request) => ({
    id: request._id,
    title: request.employeeName || 'Employee leave request',
    detail: `${request.leaveType?.replace(/_/g, ' ') ?? 'Leave'} · ${request.startDate ? new Date(request.startDate).toLocaleDateString() : 'Dates unavailable'}`,
    status: request.status,
  }));
  const resourceQueueItems = resourceApprovals.map((request) => ({
    id: request._id,
    title: approvalLabel(request),
    detail: request.description,
    status: request.status,
  }));
  const ownLeaveQueueItems = ownLeaveRequests.slice(0, 4).map((request) => ({
    id: request._id,
    title: request.leaveType?.replace(/_/g, ' ') ?? 'Leave request',
    detail: request.startDate ? `From ${new Date(request.startDate).toLocaleDateString()}` : 'Dates unavailable',
    status: request.status,
  }));
  const ownResourceQueueItems = ownResourceRequests.slice(0, 4).map((request) => ({
    id: request._id,
    title: request.description,
    detail: request.category,
    status: request.status,
  }));

  return (
    <div className="enterprise-dashboard">
      <div className="dashboard-stats-grid">
        {loading ? (
          <DashboardSkeleton count={stats.length} variant="stats" />
        ) : stats.map((stat) => (
          <DashboardStatCard key={stat.label} {...stat} />
        ))}
      </div>

      <div className="dashboard-grid dashboard-grid-primary">
        <TaskStatusChart summary={summary} loading={loading} />
        <PriorityBreakdown />
      </div>

      <section className="dashboard-card dashboard-projects-section" aria-label="Project overview">
        <DashboardSectionHeader
          eyebrow="PROJECTS"
          title="Project overview"
          description="Progress is calculated only when the project task response is complete."
          action={<Link to="/projects">View all projects</Link>}
        />
        {loading ? (
          <DashboardSkeleton count={3} variant="projects" />
        ) : projects.length === 0 ? (
          <DashboardEmptyState title="No projects to show" description="Projects available to this workspace role will appear here." />
        ) : (
          <div className="dashboard-project-grid">
            {projects.slice(0, 4).map((project) => (
              <ProjectOverviewCard
                key={project._id}
                project={project}
                managerName={memberNames.get(String(project.managerId)) ?? (String(project.managerId) === user?.id ? 'You' : '')}
                memberNames={members
                  .filter((member) => member.user?.active
                    && project.memberIds?.some((memberId) => String(memberId) === member.user.id))
                  .map((member) => member.user.name)}
                progress={projectProgress[project._id]}
              />
            ))}
          </div>
        )}
      </section>

      {isEmployee && (
        <section className="dashboard-card" aria-label="My assigned tasks">
          <DashboardSectionHeader
            eyebrow="MY WORK"
            title="My assigned tasks"
            action={<Link to="/tasks">Open task board</Link>}
          />
          {loading ? (
            <DashboardSkeleton count={4} variant="rows" />
          ) : taskList.length === 0 ? (
            <DashboardEmptyState title="No assigned tasks" description="Tasks assigned to you will appear here." />
          ) : (
            <>
              <ul className="dashboard-simple-list dashboard-task-list">
                {taskList.slice(0, 5).map((task) => (
                  <li key={task._id}>
                    <strong>{task.title}</strong>
                    <span>
                      {task.status?.replace(/_/g, ' ')} · {task.priority} priority
                      {task.dueDate ? ` · due ${new Date(task.dueDate).toLocaleDateString()}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {taskList.length === 100 && (
                <p className="dashboard-chart-footnote">The task API returns a maximum of 100 tasks per page; this list may be partial.</p>
              )}
            </>
          )}
        </section>
      )}

      <div className="dashboard-grid dashboard-grid-primary">
        <section className="dashboard-card dashboard-deadlines" aria-label={isEmployee ? 'My deadlines' : 'Upcoming deadlines'}>
          <DashboardSectionHeader
            eyebrow="DUE SOON"
            title={isEmployee ? 'My deadlines' : 'Upcoming deadlines'}
            action={<Link to="/tasks">View tasks</Link>}
          />
          {loading ? (
            <DashboardSkeleton count={4} variant="rows" />
          ) : taskList.length === 0 ? (
            <DashboardEmptyState title="No upcoming deadlines" description="Tasks with future due dates will appear here." />
          ) : (
            <div className="dashboard-deadline-list">
              {upcomingTasks.slice(0, 5).map((task) => (
                <div className="dashboard-deadline-row" key={task._id}>
                  <div>
                    <strong>{task.title}</strong>
                    <span>{task.priority} priority</span>
                  </div>
                  <time dateTime={new Date(task.dueDate).toISOString()}>{new Date(task.dueDate).toLocaleDateString()}</time>
                </div>
              ))}
              {!upcomingTasks.length && (
                <DashboardEmptyState title="No upcoming deadlines in this page" description="Task results are paginated; no workspace-wide deadline count is inferred." />
              )}
              {taskList.length === 100 && (
                <p className="dashboard-chart-footnote">Task results are paginated; deadlines shown may not cover the full workspace.</p>
              )}
            </div>
          )}
        </section>
        <AtRiskTaskList key={workspaceId} workspaceId={workspaceId} projects={projects} compact />
      </div>

      {canViewCapacity && (
        <WorkforceCapacityCard state={workloadState} />
      )}

      <div className="dashboard-grid dashboard-grid-primary">
        {canReviewLeave && (
          <DashboardQueueCard
            title="Leave approvals"
            eyebrow="LEAVE WORKFLOW"
            href="/leave"
            linkLabel="Open leave queue"
            loading={leaveInsight?.loading ?? true}
            error={leaveInsight?.error}
            items={leaveQueueItems}
            count={leaveApprovals.length}
            partial={!isComplete(leaveInsight)}
            emptyTitle="No leave approvals to review"
          />
        )}
        {resourceStages.length > 0 && (
          <DashboardQueueCard
            title="Resource approvals"
            eyebrow="RESOURCE WORKFLOW"
            href="/resources"
            linkLabel="Open resource queue"
            loading={resourceApprovalInsights.length !== resourceStages.length || resourceApprovalInsights.some((item) => item.loading)}
            error={resourceApprovalInsights.find((item) => item.error)?.error}
            items={resourceQueueItems}
            count={resourceApprovals.length}
            partial={resourceApprovalInsights.some((item) => !isComplete(item))}
            emptyTitle="No resource approvals to review"
          />
        )}
        {isEmployee && (
          <>
            <DashboardQueueCard
              title="My leave requests"
              eyebrow="MY WORKFLOWS"
              href="/leave"
              linkLabel="View leave"
              loading={leaveInsight?.loading ?? true}
              error={leaveInsight?.error}
              items={ownLeaveQueueItems}
              emptyTitle="No leave requests yet"
            />
            <DashboardQueueCard
              title="My resource requests"
              eyebrow="MY WORKFLOWS"
              href="/resources"
              linkLabel="View requests"
              loading={ownResourceInsight?.loading ?? true}
              error={ownResourceInsight?.error}
              items={ownResourceQueueItems}
              emptyTitle="No resource requests yet"
            />
          </>
        )}
      </div>

      {showInventory && (
        <section className="dashboard-card" aria-label={isEmployee ? 'My assigned assets' : 'Inventory availability'}>
          <DashboardSectionHeader
            eyebrow="INVENTORY"
            title={isEmployee ? 'My assigned assets' : 'Asset availability'}
            action={<Link to="/resources">Open inventory</Link>}
          />
          {insights.assets?.loading || insights.licences?.loading ? (
            <DashboardSkeleton count={3} variant="rows" />
          ) : insights.assets?.error || insights.licences?.error ? (
            <p className="form-error" role="alert">{insights.assets?.error || insights.licences?.error}</p>
          ) : (
            <>
              {isEmployee ? (
                <div className="dashboard-inventory-columns">
                  <div>
                    <h3>Assets</h3>
                    {assets.filter((asset) => asset.assignedToId === user?.id).length ? (
                      <ul className="dashboard-simple-list">
                        {assets.filter((asset) => asset.assignedToId === user?.id).slice(0, 4).map((asset) => (
                          <li key={asset._id}><strong>{asset.name}</strong><span>{asset.assetTag} · {asset.status}</span></li>
                        ))}
                      </ul>
                    ) : <DashboardEmptyState title="No assigned assets found" />}
                  </div>
                  <div>
                    <h3>Software licences</h3>
                    {assignedLicences.length ? (
                      <ul className="dashboard-simple-list">
                        {assignedLicences.slice(0, 4).map((assignment) => (
                          <li key={assignment._id}><strong>{assignment.licenceName}</strong><span>Assigned {new Date(assignment.assignedAt).toLocaleDateString()}</span></li>
                        ))}
                      </ul>
                    ) : <DashboardEmptyState title="No assigned licences found" />}
                  </div>
                </div>
              ) : (
                <div className="dashboard-inventory-columns">
                  <div>
                    <h3>Available assets</h3>
                    <p className="dashboard-inventory-number">
                      {assets.length < 100
                        ? assets.filter((asset) => asset.status === 'available').length
                        : 'Partial'}
                    </p>
                    <p className="dashboard-chart-footnote">
                      {assets.length === 100 ? 'Asset results are capped at 100; total availability is not inferred.' : 'From the current role-scoped inventory response.'}
                    </p>
                  </div>
                  <div>
                    <h3>Licence seats</h3>
                    {licences.slice(0, 3).map((licence) => (
                      <p className="dashboard-licence-row" key={licence._id}>
                        <strong>{licence.name}</strong>
                        <span>{licence.availableSeats} available</span>
                      </p>
                    ))}
                    {!licences.length && <DashboardEmptyState title="No licences recorded" />}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {showPurchaseOrders && (
        <DashboardQueueCard
          title="Recent purchase orders"
          eyebrow="PROCUREMENT"
          href="/resources"
          linkLabel="Open procurement"
          loading={insights.purchaseOrders?.loading ?? true}
          error={insights.purchaseOrders?.error}
          items={(insights.purchaseOrders?.data ?? []).slice(0, 4).map((order) => ({
            id: order._id,
            title: order.orderReference || order.vendor,
            detail: `${order.vendor} · ${order.amount}`,
            status: order.status,
          }))}
          emptyTitle="No purchase orders found"
        />
      )}

      {isEmployee && (
        <NotificationInbox workspaceId={workspaceId} />
      )}
    </div>
  );
}
