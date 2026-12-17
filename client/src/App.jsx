import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import DashboardPage from './pages/DashboardPage';
import { api } from './services/api';
import './App.css';

const AccountPage = lazy(() => import('./pages/AccountPage'));
const ResourceRequestsPage = lazy(() => import('./pages/ResourceRequestsPage'));

function AuthLayout({ title, children, footer }) {
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="page-title">
        <Link className="brand" to="/">TaskFlow</Link>
        <p className="eyebrow">TEAM WORKSPACE</p>
        <h1 id="page-title">{title}</h1>
        {children}
        <p className="auth-footer">{footer}</p>
      </section>
    </main>
  );
}

function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const { data } = await api.post('/auth/forgot-password', { email });
      setMessage(data.data.message);
    } catch (requestError) {
      setError(requestError.response?.data?.error?.message ?? 'Unable to request a password reset right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Reset your password" footer={<Link to="/login">Back to sign in</Link>}>
      <p className="intro">Enter your account email and we’ll send a one-time reset link if it matches an account.</p>
      {message ? (
        <p className="member-notice" role="status">{message}</p>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="reset-email">Email</label>
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={submitting}>
            {submitting ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}

function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/auth/reset-password', { token, password });
      navigate('/login', { replace: true, state: { passwordReset: true } });
    } catch (requestError) {
      setError(requestError.response?.data?.error?.message ?? 'Unable to reset your password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/login">Back to sign in</Link>}>
      {!token ? (
        <p className="form-error" role="alert">This reset link is missing its token. Request another link.</p>
      ) : (
        <>
          <p className="intro">Use at least 12 characters. Reset links expire after 30 minutes.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <label htmlFor="confirm-new-password">Confirm new password</label>
            <input
              id="confirm-new-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={submitting}>
              {submitting ? 'Resetting…' : 'Reset password'}
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

function LoginPage() {
  const { login, user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(form);
      navigate(location.state?.from?.pathname ?? '/dashboard', { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Welcome back" footer={<>New to TaskFlow? <Link to="/register">Create an account</Link></>}>
      <p className="intro">Sign in to manage your work and team requests.</p>
      {location.state?.invitationAccepted && (
        <p className="member-notice" role="status">Your account is ready. Sign in with the password you just set.</p>
      )}
      {location.state?.passwordReset && (
        <p className="member-notice" role="status">Password reset successfully. Sign in with your new password.</p>
      )}
      <form className="auth-form" onSubmit={handleSubmit}>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
        />
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
        />
        <p className="field-hint"><Link to="/forgot-password">Forgot your password?</Link></p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  );
}

function RegisterPage() {
  const { register, user, loading } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', workspaceName: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [emailAvailability, setEmailAvailability] = useState({ email: '', status: 'idle' });
  const email = form.email.trim().toLowerCase();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const emailStatus = emailAvailability.email === email
    ? emailAvailability.status
    : validEmail ? 'checking' : 'idle';

  useEffect(() => {
    if (loading) return undefined;
    if (!validEmail) {
      setEmailAvailability({ email, status: 'idle' });
      return undefined;
    }

    let active = true;
    setEmailAvailability({ email, status: 'checking' });
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post('/auth/email-availability', { email });
        if (active) {
          setEmailAvailability({
            email,
            status: data.data.available ? 'available' : 'taken',
          });
        }
      } catch {
        if (active) setEmailAvailability({ email, status: 'error' });
      }
    }, 450);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [email, loading, validEmail]);

  if (!loading && user) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (emailStatus === 'checking') {
      setError('Wait for the email availability check to finish.');
      return;
    }
    if (emailStatus === 'taken') {
      setError('This email is already in use or invited. Sign in or use another email.');
      return;
    }
    setSubmitting(true);
    try {
      await register(form);
      navigate('/dashboard');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Create your account" footer={<>Already registered? <Link to="/login">Sign in</Link></>}>
      <p className="intro">Start a workspace for your team.</p>
      <form className="auth-form" onSubmit={handleSubmit}>
        <label htmlFor="name">Your name</label>
        <input
          id="name"
          autoComplete="name"
          minLength={2}
          maxLength={80}
          required
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <label htmlFor="workspace">Workspace name</label>
        <input
          id="workspace"
          minLength={2}
          maxLength={80}
          placeholder="Your team's workspace"
          value={form.workspaceName}
          onChange={(event) => setForm({ ...form, workspaceName: event.target.value })}
        />
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          required
          value={form.email}
          onChange={(event) => {
            setError('');
            setForm({ ...form, email: event.target.value });
          }}
        />
        {emailStatus !== 'idle' && (
          <p className={`field-hint email-availability email-availability-${emailStatus}`} role="status">
            {emailStatus === 'checking' && 'Checking email availability…'}
            {emailStatus === 'available' && 'Email is available.'}
            {emailStatus === 'taken' && 'This email is already in use or invited. Sign in or choose another email.'}
            {emailStatus === 'error' && 'Could not check right now. The server will still validate the email when you submit.'}
          </p>
        )}
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="new-password"
          minLength={6}
          maxLength={128}
          required
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
        />
        <p className="field-hint">Use at least 6 characters.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button" disabled={submitting || emailStatus === 'checking' || emailStatus === 'taken'}>
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthLayout>
  );
}

function AcceptInvitationPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/auth/accept-invitation', { token, password });
      navigate('/login', { replace: true, state: { invitationAccepted: true } });
    } catch (requestError) {
      setError(requestError.response?.data?.error?.message ?? 'Unable to accept this invitation.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Set up your account" footer={<Link to="/login">Go to sign in</Link>}>
      {!token ? (
        <p className="form-error" role="alert">This invitation link is missing its setup token.</p>
      ) : (
        <>
          <p className="intro">Choose a password with at least 12 characters to activate your invited account.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label htmlFor="invitation-password">New password</label>
            <input
              id="invitation-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <label htmlFor="invitation-confirm-password">Confirm password</label>
            <input
              id="invitation-confirm-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={submitting}>
              {submitting ? 'Setting up account…' : 'Set password'}
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <main className="loading-page">Loading your session…</main>;
  return user
    ? children
    : <Navigate to="/login" replace state={{ from: location }} />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route
        path="/dashboard"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/tasks"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/at-risk"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/projects"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/projects/:projectId"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/team"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/capacity"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/performance"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/leave"
        element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
      />
      <Route
        path="/account"
        element={(
          <ProtectedRoute>
            <Suspense fallback={<main className="loading-page">Loading account…</main>}>
              <AccountPage />
            </Suspense>
          </ProtectedRoute>
        )}
      />
      <Route
        path="/resources"
        element={(
          <ProtectedRoute>
            <Suspense fallback={<main className="loading-page">Loading resources…</main>}>
              <ResourceRequestsPage />
            </Suspense>
          </ProtectedRoute>
        )}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
