import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

function messageFrom(error) {
  return error.response?.data?.error?.message ?? 'Unable to load notifications.';
}

export default function NotificationInbox({ workspaceId }) {
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);

  const loadNotifications = useCallback(async () => {
    if (!workspaceId) return;
    const sequence = ++requestSequence.current;
    try {
      const { data } = await api.get(`/workspaces/${workspaceId}/notifications`);
      if (sequence !== requestSequence.current) return;
      setNotifications(data.data);
      setError('');
    } catch (loadError) {
      if (sequence !== requestSequence.current) return;
      setError(messageFrom(loadError));
    }
  }, [workspaceId]);

  useEffect(() => {
    setNotifications([]);
    loadNotifications();
    const timer = setInterval(loadNotifications, 30_000);
    return () => {
      requestSequence.current += 1;
      clearInterval(timer);
    };
  }, [loadNotifications]);

  async function markRead(notification) {
    if (notification.readAt) return;
    try {
      await api.post(
        `/workspaces/${workspaceId}/notifications/${notification._id}/read`,
        {},
      );
      setNotifications((current) => current.map((item) => (
        item._id === notification._id ? { ...item, readAt: new Date().toISOString() } : item
      )));
    } catch (readError) {
      setError(messageFrom(readError));
    }
  }

  if (!workspaceId) return null;
  return (
    <section className="account-card" aria-labelledby="notification-heading">
      <div className="resource-list-heading">
        <div>
          <h2 id="notification-heading">Workflow notifications</h2>
          <p className="account-help">Updates are checked automatically every 30 seconds.</p>
        </div>
        <button className="text-button" type="button" onClick={loadNotifications}>Refresh</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!notifications.length ? (
        <p className="muted-copy">No notifications yet.</p>
      ) : (
        <ul className="resource-history">
          {notifications.map((notification) => (
            <li key={notification._id}>
              <strong>{notification.title}</strong>
              <span>{notification.message}</span>
              <time>{new Date(notification.createdAt).toLocaleString()}</time>
              {!notification.readAt && (
                <button className="text-button" type="button" onClick={() => markRead(notification)}>
                  Mark read
                </button>
              )}
              <Link to={notification.resourceType === 'leave_request' ? '/dashboard' : '/resources'}>
                {notification.resourceType === 'leave_request' ? 'Open leave queue' : 'Open requests'}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
