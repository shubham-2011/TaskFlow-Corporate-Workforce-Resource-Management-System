import { useMemo, useState } from 'react';

const roles = [
  'super_admin',
  'owner',
  'manager',
  'employee',
  'it_admin',
  'procurement',
  'finance',
];

function roleLabel(role) {
  return role?.replace(/_/g, ' ') ?? 'Role not assigned';
}

export default function EmployeeDirectory({ members, onSelectMember }) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [managerFilter, setManagerFilter] = useState('all');
  const managers = members.filter((member) => (
    members.some((report) => report.managerId === member.user.id)
  ));
  const managerNames = useMemo(
    () => new Map(members.map((member) => [member.user.id, member.user.name])),
    [members],
  );
  const normalizedSearch = search.trim().toLowerCase();
  const filteredMembers = members.filter((member) => {
    const matchesSearch = !normalizedSearch
      || `${member.user.name} ${member.user.email} ${member.jobTitle ?? ''}`
        .toLowerCase()
        .includes(normalizedSearch);
    const matchesRole = roleFilter === 'all' || member.role === roleFilter;
    const matchesStatus = statusFilter === 'all'
      || (statusFilter === 'active' ? member.user.active : !member.user.active);
    const matchesManager = managerFilter === 'all'
      || (managerFilter === 'none' ? !member.managerId : member.managerId === managerFilter);
    return matchesSearch && matchesRole && matchesStatus && matchesManager;
  });
  const activeCount = members.filter((member) => member.user.active).length;

  return (
    <section className="employee-directory" aria-labelledby="employee-directory-title">
      <div className="employee-directory-heading">
        <div>
          <p className="eyebrow">WORKSPACE DIRECTORY</p>
          <h3 id="employee-directory-title">Employees</h3>
          <p className="muted-copy">
            {members.length} member{members.length === 1 ? '' : 's'} · {activeCount} active
          </p>
        </div>
        <div className="employee-directory-filters">
          <label>
            <span className="visually-hidden">Search employees</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, email or job title"
            />
          </label>
          <label>
            <span className="visually-hidden">Filter by workspace role</span>
            <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
              <option value="all">All roles</option>
              {roles.map((role) => (
                <option key={role} value={role}>{roleLabel(role)}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="visually-hidden">Filter by account status</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>
            <span className="visually-hidden">Filter by reporting manager</span>
            <select value={managerFilter} onChange={(event) => setManagerFilter(event.target.value)}>
              <option value="all">All reporting lines</option>
              <option value="none">No manager assigned</option>
              {managers.map((manager) => (
                <option key={manager.user.id} value={manager.user.id}>
                  Reports to {manager.user.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {filteredMembers.length === 0 ? (
        <div className="employee-directory-empty" role="status">
          {members.length === 0
            ? 'No workspace members are available.'
            : 'No employees match these search and filter options.'}
        </div>
      ) : (
        <div className="employee-directory-table-wrap">
          <table className="employee-directory-table">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">Job title</th>
                <th scope="col">Workspace role</th>
                <th scope="col">Reports to</th>
                <th scope="col">Account</th>
                <th scope="col"><span className="visually-hidden">Profile</span></th>
              </tr>
            </thead>
            <tbody>
              {filteredMembers.map((member) => (
                <tr key={member.user.id}>
                  <td data-label="Employee">
                    <button
                      className="employee-directory-person"
                      type="button"
                      onClick={() => onSelectMember(member.user.id)}
                      aria-label={`View profile for ${member.user.name}`}
                    >
                      <span className="employee-directory-avatar" aria-hidden="true">
                        {member.user.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <span>
                        <strong>{member.user.name}</strong>
                        <span>{member.user.email}</span>
                      </span>
                    </button>
                  </td>
                  <td data-label="Job title">{member.jobTitle || 'Not specified'}</td>
                  <td data-label="Workspace role">
                    <span className="employee-role-badge">{roleLabel(member.role)}</span>
                  </td>
                  <td data-label="Reports to">
                    {managerNames.get(member.managerId) ?? (member.managerId ? 'Unavailable' : 'Not assigned')}
                  </td>
                  <td data-label="Account">
                    <span className={`employee-status-badge${member.user.active ? ' is-active' : ' is-inactive'}`}>
                      {member.user.active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td data-label="Profile">
                    <button
                      className="employee-profile-link"
                      type="button"
                      onClick={() => onSelectMember(member.user.id)}
                    >
                      View profile
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
