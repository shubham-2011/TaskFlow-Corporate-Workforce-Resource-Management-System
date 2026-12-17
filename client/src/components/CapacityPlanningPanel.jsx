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

export default function CapacityPlanningPanel({ workspaceId, members, role, user }) {
  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(role);
  const canManageSchedules = isWorkspaceAdmin || role === 'manager';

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
            {(workload?.data ?? []).map((member) => (
              <article className="phase-card" key={member.userId}>
                <div className="handover-card-head">
                  <strong>{member.name}</strong>
                  <span className="role-badge">
                    {member.dataStatus === 'sufficient' && member.workloadPercent !== null
                      ? `${member.workloadPercent}% load`
                      : 'Insufficient data'}
                  </span>
                </div>
                <p className="muted-copy">
                  Available: {member.availableHours}h (sched {member.scheduledHours}h − hol {member.holidayHours}h − leave {member.approvedLeaveHours}h)
                </p>
                <p className="muted-copy">
                  Assigned effort: {member.assignedHours}h across {member.openTasks} open task(s)
                  {member.missingEstimateCount > 0 && ` · ${member.missingEstimateCount} missing estimate(s)`}
                </p>
                {member.skills.length > 0 && (
                  <p className="muted-copy">
                    Skills: {member.skills.map((skill) => skill.name).join(', ')}
                  </p>
                )}
              </article>
            ))}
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
                    {members.map((member) => (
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
                <button className="primary-button compact-button" type="submit">Save schedule</button>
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
                    {members.map((member) => (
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
