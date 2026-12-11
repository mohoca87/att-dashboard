const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'chat.json');
const LEGACY_FILE = path.join(os.tmpdir(), 'samsung-wfm-chat.json');

const WFM_THREAD_ID = 'wfm-desk';
const TEAM_LEADERS_THREAD_ID = 'team-leaders';
const WFM_PARTICIPANT = 'WFM Desk';
const TL_PARTICIPANT = 'Team Leaders';

// Team Leaders and WFM share one conversation. The WFM side sees it as the
// Team Leaders chat, while admins can open it from either persona.
const THREAD_ALIASES = { [TEAM_LEADERS_THREAD_ID]: WFM_THREAD_ID };

function canonicalThreadId(threadId) {
  return THREAD_ALIASES[threadId] || threadId;
}

fs.mkdirSync(DATA_DIR, { recursive: true });

function nowIso() {
  return new Date().toISOString();
}

function seedState() {
  const at = nowIso();
  return {
    threads: [{
      id: WFM_THREAD_ID,
      name: 'WFM Desk',
      subtitle: 'Workforce operations support',
      role: 'WFM',
      participants: [WFM_PARTICIPANT, TL_PARTICIPANT],
      createdAt: at,
      updatedAt: at,
      unread: {}
    }],
    messages: {
      [WFM_THREAD_ID]: [{
        id: randomUUID(),
        threadId: WFM_THREAD_ID,
        from: WFM_PARTICIPANT,
        fromName: WFM_PARTICIPANT,
        fromRole: 'WFM',
        text: 'Welcome to the WFM Desk. Team Leaders can raise approval questions here; every WFM user sees the same conversation.',
        at
      }]
    }
  };
}

let memory = null;

function load() {
  if (memory) return memory;
  const candidates = [STORE_FILE, LEGACY_FILE];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && Array.isArray(parsed.threads)) {
          memory = parsed;
          cleanupLegacyThreads(memory);
          if (file !== STORE_FILE) persist();
          return memory;
        }
      }
    } catch (e) { /* try next location */ }
  }
  memory = seedState();
  persist();
  return memory;
}

function cleanupLegacyThreads(state) {
  const legacyIds = new Set(['elena-popescu', 'marcus-vance']);
  state.threads = state.threads.filter((thread) => {
    if (!legacyIds.has(thread.id)) return true;
    return (state.messages[thread.id] || []).length > 0 && thread.createdBy;
  });
  const wfm = state.threads.find((thread) => thread.id === WFM_THREAD_ID);
  if (!wfm) {
    state.threads.unshift(seedState().threads[0]);
  } else {
    wfm.participants = [...new Set([...(wfm.participants || []), WFM_PARTICIPANT, TL_PARTICIPANT])];
  }
}

function persist() {
  if (!memory) return;
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(memory, null, 2), 'utf8');
  } catch (e) { /* keep in memory */ }
}

function sanitizeUser(user) {
  return String(user || '').trim().slice(0, 80) || 'WFM Analyst';
}

function sanitizeRole(role) {
  return String(role || 'WFM').toUpperCase() === 'TL' ? 'TL' : 'WFM';
}

function isWfmDesk(thread) {
  return thread.id === WFM_THREAD_ID;
}

function canAccessThread(thread, role) {
  if (!thread) return false;
  if (sanitizeRole(role) === 'WFM') return true;
  return isWfmDesk(thread);
}

function accessibleThreads(role) {
  return load().threads.filter((thread) => canAccessThread(thread, role));
}

function unreadForThread(thread, role) {
  const unread = thread.unread || {};
  if (isWfmDesk(thread)) {
    return Number(unread[sanitizeRole(role) === 'TL' ? TL_PARTICIPANT : WFM_PARTICIPANT] || 0);
  }
  return Object.values(unread).reduce((sum, value) => sum + Number(value || 0), 0);
}

function listThreads(user, role) {
  const state = load();
  const name = sanitizeUser(user);
  return accessibleThreads(role)
    .map((thread) => {
      const messages = state.messages[thread.id] || [];
      const last = messages[messages.length - 1] || null;
      return {
        ...thread,
        unread: unreadForThread(thread, role),
        lastMessage: last ? { text: last.text, from: last.from, at: last.at } : null,
        canReply: true
      };
    })
    .sort((a, b) => new Date(b.lastMessage?.at || b.updatedAt) - new Date(a.lastMessage?.at || a.updatedAt));
}

function getThread(threadId) {
  const canonical = canonicalThreadId(threadId);
  return load().threads.find((thread) => thread.id === canonical) || null;
}

function ensureThread({ id, name, subtitle = '', role = 'TL', participants = [], createdBy = '', createdByRole = 'WFM' }) {
  const state = load();
  const requested = String(id || name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (!requested) throw new Error('A conversation name is required.');
  const key = canonicalThreadId(requested);
  let thread = state.threads.find((item) => item.id === key);
  if (!thread) {
    const cleanName = String(name || id).trim();
    thread = {
      id: key,
      name: cleanName,
      subtitle,
      role: sanitizeRole(role),
      participants: participants.length
        ? participants
        : [cleanName, WFM_PARTICIPANT],
      createdBy: sanitizeUser(createdBy),
      createdByRole: sanitizeRole(createdByRole),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      unread: {}
    };
    state.threads.push(thread);
    state.messages[key] = state.messages[key] || [];
    persist();
  }
  return thread;
}

function getMessages(threadId, user, role) {
  const state = load();
  const canonical = canonicalThreadId(threadId);
  const thread = state.threads.find((item) => item.id === canonical);
  if (!canAccessThread(thread, role)) throw new Error('You do not have access to this conversation.');
  const name = sanitizeUser(user);
  return (state.messages[canonical] || []).map((message) => ({
    ...message,
    mine: message.from === name
  }));
}

function addMessage({ threadId, from, fromName = '', text, role = 'WFM' }) {
  const state = load();
  const canonical = canonicalThreadId(threadId);
  const thread = state.threads.find((item) => item.id === canonical);
  if (!thread) throw new Error('Conversation not found.');
  if (!canAccessThread(thread, role)) throw new Error('You do not have access to this conversation.');

  const clean = String(text || '').trim();
  if (!clean) throw new Error('Message cannot be empty.');
  const author = sanitizeUser(from);
  const authorRole = sanitizeRole(role);
  const message = {
    id: randomUUID(),
    threadId: canonical,
    from: author,
    fromName: fromName || author,
    fromRole: authorRole,
    text: clean.slice(0, 4000),
    at: nowIso()
  };
  state.messages[canonical] = state.messages[canonical] || [];
  state.messages[canonical].push(message);
  thread.updatedAt = message.at;
  thread.unread = thread.unread || {};

  if (isWfmDesk(thread)) {
    const unreadKey = authorRole === 'TL' ? WFM_PARTICIPANT : TL_PARTICIPANT;
    thread.unread[unreadKey] = (thread.unread[unreadKey] || 0) + 1;
  } else {
    for (const participant of thread.participants || []) {
      if (participant === author) continue;
      thread.unread[participant] = (thread.unread[participant] || 0) + 1;
    }
  }
  persist();
  return message;
}

function markRead(threadId, user, role) {
  const state = load();
  const canonical = canonicalThreadId(threadId);
  const thread = state.threads.find((item) => item.id === canonical);
  if (!canAccessThread(thread, role)) return;
  thread.unread = thread.unread || {};
  if (isWfmDesk(thread)) {
    thread.unread[sanitizeRole(role) === 'TL' ? TL_PARTICIPANT : WFM_PARTICIPANT] = 0;
  } else {
    thread.unread[sanitizeUser(user)] = 0;
  }
  persist();
}

function updatesSince(user, role, sinceIso) {
  const state = load();
  const name = sanitizeUser(user);
  const since = sinceIso ? new Date(sinceIso).getTime() : 0;
  const messages = [];
  for (const thread of accessibleThreads(role)) {
    for (const message of state.messages[thread.id] || []) {
      if (message.from === name && message.fromRole === sanitizeRole(role)) continue;
      if (new Date(message.at).getTime() > since) {
        messages.push({ ...message, threadName: thread.name });
      }
    }
  }
  messages.sort((a, b) => new Date(a.at) - new Date(b.at));
  return { messages, threads: listThreads(name, role) };
}

function unreadCount(user, role) {
  return listThreads(user, role).reduce((total, thread) => total + (thread.unread || 0), 0);
}

module.exports = {
  WFM_THREAD_ID,
  TEAM_LEADERS_THREAD_ID,
  WFM_PARTICIPANT,
  TL_PARTICIPANT,
  canonicalThreadId,
  listThreads,
  getThread,
  ensureThread,
  getMessages,
  addMessage,
  markRead,
  updatesSince,
  unreadCount,
  canAccessThread,
  sanitizeUser,
  sanitizeRole
};
