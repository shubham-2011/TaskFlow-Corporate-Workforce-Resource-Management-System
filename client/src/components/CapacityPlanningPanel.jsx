import { useEffect, useState } from 'react';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load capacity planning data.';
}

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

function formatWindowDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export default function CapacityPlanningPanel({ workspaceId, members, role, user }) {
  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(role);
  const canManageSchedules = isWorkspaceAdmin || role === 'manager';
  const manageableMembers = members.filter((member) => (
    isWorkspaceAdmin
    || member.user.id === user?.id
    || (role === 'manager' && member.role === 'employee' && member.managerId === user?.id)
  ));

  const [workload, setWorkload] = useState(null);
  const [schedules, setSchedules] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [scheduleForm, setScheduleForm] = useState({
    userId: '',
    workingDays: [1, 2, 3, 4, 5],
    hoursPerDay: '8',
  });
  const [holidayForm, setHolidayForm] = useState({ date: '', name: '' });
  const [skillForm, setSkillForm] = useState({
    memberId: user?.id ?? '',
    skillsText: '',
  });

  async function loadAll() {
    if (!workspaceId) return;
    setLoading(true);
    setError('');
    try {
      const [workloadRes, schedulesRes, holidaysRes] = await Promise.all([
        api.get(`/workspaces/${workspaceId}/workload/team`),
        api.get(`/workspaces/${workspaceId}/capacity/schedules`),
        api.get(`/workspaces/${workspaceId}/capacity/holidays`),
      ]);
      setWorkload(workloadRes.data);
      setSchedules(schedulesRes.data.data);
      setHolidays(holidaysRes.data.data);
    } catch (loadError) {
      setError(requestMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  async function saveSchedule(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.put(`/workspaces/${workspaceId}/capacity/schedules`, {
        userId: scheduleForm.userId || null,
        workingDays: scheduleForm.workingDays,
        hoursPerDay: Number(scheduleForm.hoursPerDay),
      });
      setNotice('Work schedule saved.');
      await loadAll();
    } catch (saveError) {
      setError(requestMessage(saveError));
    }
  }

  async function addHoliday(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/capacity/holidays`, holidayForm);
      setHolidayForm({ date: '', name: '' });
      setNotice('Holiday added.');
      await loadAll();
    } catch (saveError) {
      setError(requestMessage(saveError));
    }
  }

  async function removeHoliday(holidayId) {
    setError('');
    setNotice('');
    try {
      await api.delete(`/workspaces/${workspaceId}/capacity/holidays/${holidayId}`);
      setNotice('Holiday removed.');
      await loadAll();
    } catch (deleteError) {
      setError(requestMessage(deleteError));
    }
  }

  async function saveSkills(event) {
    event.preventDefault();
    if (!skillForm.memberId) return;
    setError('');
    setNotice('');
    const skills = skillForm.skillsText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((name) => ({ name, level: 3, verified: isWorkspaceAdmin || role === 'manager' }));
    try {
      await api.put(`/workspaces/${workspaceId}/capacity/skills/${skillForm.memberId}`, { skills });
      setSkillForm((prev) => ({ ...prev, skillsText: '' }));
      setNotice('Skills updated.');
      await loadAll();
    } catch (saveError) {
      setError(requestMessage(saveError));
    }
  }

  function toggleWeekday(day) {
    setScheduleForm((prev) => ({
      ...prev,
      workingDays: prev.workingDays.includes(day)
        ? prev.workingDays.filter((item) => item !== day)
        : [...prev.workingDays, day],
    }));
  }

  function scheduleFor(userId) {
    return schedules.find((schedule) => schedule.userId === userId)
      ?? schedules.find((schedule) => schedule.userId === null)
      ?? null;
  }

  return (
    <section className="phase-subpanel" aria-labelledby="capacity-heading">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">CAPACITY & WORKLOAD</p>
          <h2 id="capacity-heading">Team schedules, holidays, skills & workload</h2>
          <p className="muted-copy">
            Available hours subtract holidays and approved leave. Missing schedules or task estimates are marked insufficient data.
          </p>
        </div>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="member-notice" role="status">{notice}</p>}

      {loading ? (
        <p className="empty-state">Loading capacity data…</p>
      ) : (
        <>
          <div className="phase-grid">
            {(workload?.data ?? []).length === 0 ? (
              <p className="empty-state">No workforce workload records are available for this role.</p>
            ) : (
              (workload?.data ?? []).map((member) => {
                const schedule = scheduleFor(member.userId);
                const hasKnownLoad = member.dataStatus === 'sufficient'
                  && member.workloadPercent !== null;
                const loadWidth = hasKnownLoad
                  ? `${Math.max(0, Math.min(member.workloadPercent, 100))}%`
                  : '0%';
                return (
                  <article className="phase-card workforce-capacity-card" key={member.userId}>
                    <div className="handover-card-head">
                      <div>
                        <strong>{member.name}</strong>
                        <span className="workforce-member-role">
                          {member.jobTitle || member.role?.replace(/_/g, ' ') || 'Workspace member'}
                        </span>
                      </div>
                      <span className={`capacity-data-badge${hasKnownLoad ? ' is-sufficient' : ' is-insufficient'}`}>
                        {hasKnownLoad ? `${member.workloadPercent}% load` : 'Insufficient data'}
                      </span>
                    </div>
                    {hasKnownLoad && (
                      <div
                        className={`capacity-load-track${member.workloadPercent > 100 ? ' is-over-capacity' : ''}`}
                        role="img"
                        aria-label={`${member.workloadPercent}% workload`}
                      >
                        <span style={{ width: loadWidth }} />
                      </div>
                    )}
                    <div className="workforce-capacity-metrics">
                      <div>
                        <span>Available</span>
                        <strong>{member.availableHours}h</strong>
                      </div>
                      <div>
                        <span>Known assigned effort</span>
                        <strong>{member.assignedHours}h</strong>
                      </div>
                      <div>
                        <span>Open tasks</span>
                        <strong>{member.openTasks}</strong>
                      </div>
                    </div>
                    <p className="muted-copy">
                      {member.scheduleConfigured && schedule
                        ? `${schedule.userId ? 'Member schedule' : 'Workspace default'} · ${schedule.workingDays.map((day) => WEEKDAYS.find((item) => item.value === day)?.label ?? day).join(', ')} · ${schedule.hoursPerDay}h/day`
                        : 'No schedule details available; capacity may be insufficient.'}
                    </p>
                    <p className="muted-copy">
                      {member.scheduledHours}h scheduled − {member.holidayHours}h holidays − {member.approvedLeaveHours}h approved leave
                      {workload?.window?.from && workload?.window?.to
                        ? ` · ${formatWindowDate(workload.window.from)}–${formatWindowDate(workload.window.to)}`
                        : ''}
                    </p>
                    {member.missingEstimateCount > 0 && (
                      <p className="capacity-data-warning">
                        {member.missingEstimateCount} open task(s) have no effort estimate; assigned effort is incomplete.
                      </p>
                    )}
                    {member.blockedTasks > 0 && (
                      <p className="muted-copy">{member.blockedTasks} blocked task(s)</p>
                    )}
                    <div className="workforce-skill-list">
                      <strong>Skills</strong>
                      {member.skills?.length ? (
                        <ul>
                          {member.skills.map((skill) => (
                            <li key={skill.name}>
                              {skill.name} · level {skill.level}
                              {skill.verified ? ' · verified' : ' · unverified'}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="capacity-data-warning">No skills recorded</span>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {canManageSchedules && (
            <form className="inline-form" onSubmit={saveSchedule}>
              <h3>Configure work schedule</h3>
              <div className="task-form-grid">
                <label>
                  Scope
                  <select
                    value={scheduleForm.userId}
                    onChange={(event) => setScheduleForm({ ...scheduleForm, userId: event.target.value })}
                  >
                    {isWorkspaceAdmin && <option value="">Workspace default</option>}
                    {!isWorkspaceAdmin && <option value="">Select yourself or a direct report</option>}
                    {manageableMembers.map((member) => (
                      <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Hours per day
                  <input
                    type="number"
                    min={0}
                    max={24}
                    step="0.5"
                    required
                    value={scheduleForm.hoursPerDay}
                    onChange={(event) => setScheduleForm({ ...scheduleForm, hoursPerDay: event.target.value })}
                  />
                </label>
              </div>
              <div className="handover-actions">
                {WEEKDAYS.map((day) => (
                  <label key={day.value}>
                    <input
                      type="checkbox"
                      checked={scheduleForm.workingDays.includes(day.value)}
                      onChange={() => toggleWeekday(day.value)}
                    />
                    {' '}{day.label}
                  </label>
                ))}
              </div>
              <div className="form-actions">
                <button
                  className="primary-button compact-button"
                  type="submit"
                  disabled={!isWorkspaceAdmin && !scheduleForm.userId}
                >
                  Save schedule
                </button>
              </div>
              {schedules.length > 0 && (
                <p className="muted-copy">
                  Active schedules: {schedules.map((item) => `${item.userName} (${item.hoursPerDay}h/d)`).join(' · ')}
                </p>
              )}
            </form>
          )}

          <div className="phase-grid">
            <article className="phase-card">
              <h3>Workspace holidays</h3>
              {holidays.length === 0 ? (
                <p className="muted-copy">No holidays configured.</p>
              ) : (
                <ul>
                  {holidays.map((holiday) => (
                    <li key={holiday._id}>
                      {holiday.date.slice(0, 10)} · {holiday.name}
                      {isWorkspaceAdmin && (
                        <button
                          className="text-button"
                          type="button"
                          onClick={() => removeHoliday(holiday._id)}
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {isWorkspaceAdmin && (
                <form className="inline-form" onSubmit={addHoliday}>
                  <input
                    type="date"
                    required
                    value={holidayForm.date}
                    onChange={(event) => setHolidayForm({ ...holidayForm, date: event.target.value })}
                  />
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder="Holiday name"
                    value={holidayForm.name}
                    onChange={(event) => setHolidayForm({ ...holidayForm, name: event.target.value })}
                  />
                  <button className="secondary-button" type="submit">Add holiday</button>
                </form>
              )}
            </article>

            <article className="phase-card">
              <h3>Employee skills</h3>
              <form className="inline-form" onSubmit={saveSkills}>
                <label>
                  Member
                  <select
                    value={skillForm.memberId}
                    onChange={(event) => setSkillForm({ ...skillForm, memberId: event.target.value })}
                  >
                    {manageableMembers.map((member) => (
                      <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Skills (comma-separated)
                  <input
                    type="text"
                    placeholder="react, mongodb, nodejs"
                    value={skillForm.skillsText}
                    onChange={(event) => setSkillForm({ ...skillForm, skillsText: event.target.value })}
                  />
                </label>
                <button className="secondary-button" type="submit">Save skills</button>
              </form>
            </article>
          </div>
        </>
      )}
    </section>
  );
}
