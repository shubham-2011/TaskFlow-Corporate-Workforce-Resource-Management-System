import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
}

export default function AccountPage() {
  const { user, updateUser, logout } = useAuth();
  const [profile, setProfile] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    currentPassword: '',
  });
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [profileMessage, setProfileMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  async function saveProfile(event) {
    event.preventDefault();
    setProfileMessage('');
    setProfileError('');
    setSavingProfile(true);
    try {
      const { data } = await api.patch('/auth/me', profile);
      updateUser(data.data.user);
      setProfile((current) => ({ ...current, currentPassword: '' }));
      setProfileMessage('Your personal details have been updated.');
    } catch (error) {
      setProfileError(requestMessage(error));
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    setPasswordMessage('');
    setPasswordError('');
    if (password.newPassword !== password.confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setChangingPassword(true);
    try {
      await api.post('/auth/change-password', {
        currentPassword: password.currentPassword,
        newPassword: password.newPassword,
      });
      setPassword({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordMessage('Password updated. Other active sessions have been signed out.');
    } catch (error) {
      setPasswordError(requestMessage(error));
    } finally {
      setChangingPassword(false);
    }
  }

  async function signOut() {
    await logout();
  }

  return (
    <main className="account-page">
      <header className="account-header">
        <Link className="brand" to="/dashboard">TaskFlow</Link>
        <div className="account-header-actions">
          <Link className="text-button account-back-link" to="/dashboard">Back to workspace</Link>
          <button className="text-button" type="button" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <div className="account-content">
        <p className="eyebrow">YOUR ACCOUNT</p>
        <h1>Personal details &amp; security</h1>
        <p className="intro">Update your contact details and keep your password secure. Workspace role and permissions are managed separately.</p>

        <section className="account-card" aria-labelledby="profile-heading">
          <h2 id="profile-heading">Personal details</h2>
          <form className="account-form" onSubmit={saveProfile}>
            <label htmlFor="account-name">Full name</label>
            <input
              id="account-name"
              autoComplete="name"
              minLength={2}
              maxLength={80}
              required
              value={profile.name}
              onChange={(event) => setProfile({ ...profile, name: event.target.value })}
            />
            <label htmlFor="account-email">Email address</label>
            <input
              id="account-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              value={profile.email}
              onChange={(event) => setProfile({ ...profile, email: event.target.value })}
            />
            <label htmlFor="profile-current-password">Current password to save changes</label>
            <input
              id="profile-current-password"
              type="password"
              autoComplete="current-password"
              required
              value={profile.currentPassword}
              onChange={(event) => setProfile({ ...profile, currentPassword: event.target.value })}
            />
            {profileError && <p className="form-error" role="alert">{profileError}</p>}
            {profileMessage && <p className="account-success" role="status">{profileMessage}</p>}
            <button className="primary-button" disabled={savingProfile}>
              {savingProfile ? 'Saving…' : 'Save personal details'}
            </button>
          </form>
        </section>

        <section className="account-card" aria-labelledby="password-heading">
          <h2 id="password-heading">Change password</h2>
          <p className="account-help">Use at least 12 characters. Changing your password signs out other active sessions.</p>
          <form className="account-form" onSubmit={changePassword}>
            <label htmlFor="current-password">Current password</label>
            <input
              id="current-password"
              type="password"
              autoComplete="current-password"
              required
              value={password.currentPassword}
              onChange={(event) => setPassword({ ...password, currentPassword: event.target.value })}
            />
            <label htmlFor="account-new-password">New password</label>
            <input
              id="account-new-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={password.newPassword}
              onChange={(event) => setPassword({ ...password, newPassword: event.target.value })}
            />
            <label htmlFor="account-confirm-password">Confirm new password</label>
            <input
              id="account-confirm-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={password.confirmPassword}
              onChange={(event) => setPassword({ ...password, confirmPassword: event.target.value })}
            />
            {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
            {passwordMessage && <p className="account-success" role="status">{passwordMessage}</p>}
            <button className="primary-button" disabled={changingPassword}>
              {changingPassword ? 'Updating…' : 'Change password'}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
