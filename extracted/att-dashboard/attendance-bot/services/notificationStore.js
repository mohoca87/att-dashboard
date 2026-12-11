const { randomUUID } = require('crypto');
const { loadNotifications, saveNotifications } = require('./cloudStore');

const MAX_NOTIFICATIONS = 300;

function normalizedRole(role) {
  return String(role || 'WFM').toUpperCase() === 'TL' ? 'TL' : 'WFM';
}

function visibleTo(notification, role) {
  const audience = String(notification.audience || 'ALL').toUpperCase();
  return audience === 'ALL' || audience === normalizedRole(role);
}

async function addNotification({ type = 'info', audience = 'ALL', title = '', body = '', actor = '', meta = {} }) {
  const list = await loadNotifications();
  const notification = {
    id: randomUUID(),
    type,
    audience: String(audience || 'ALL').toUpperCase(),
    title: String(title || '').trim().slice(0, 180),
    body: String(body || '').trim().slice(0, 800),
    actor: String(actor || '').slice(0, 120),
    meta: meta && typeof meta === 'object' ? meta : {},
    at: new Date().toISOString(),
    readBy: {}
  };
  const next = [notification, ...list].slice(0, MAX_NOTIFICATIONS);
  await saveNotifications(next);
  return notification;
}

async function listNotifications({ role = 'WFM', user = '', since = '', limit = 40 } = {}) {
  const list = await loadNotifications();
  const sinceMs = since ? new Date(since).getTime() : 0;
  return list
    .filter((notification) => visibleTo(notification, role))
    .filter((notification) => !sinceMs || new Date(notification.at).getTime() > sinceMs)
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 40)))
    .map((notification) => ({
      ...notification,
      read: Boolean(notification.readBy?.[String(user || '').toLowerCase()])
    }));
}

async function markRead({ ids = [], user = '' } = {}) {
  if (!user || !Array.isArray(ids) || !ids.length) return;
  const list = await loadNotifications();
  const wanted = new Set(ids);
  const key = String(user).toLowerCase();
  let changed = false;
  for (const notification of list) {
    if (wanted.has(notification.id)) {
      notification.readBy = notification.readBy || {};
      notification.readBy[key] = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) await saveNotifications(list);
}

module.exports = {
  addNotification,
  listNotifications,
  markRead,
  normalizedRole
};
