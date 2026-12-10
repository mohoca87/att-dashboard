const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const STORE_FILE = path.join(os.tmpdir(), 'samsung-wfm-chat.json');

const DEFAULT_THREADS = [
  {
    id: 'wfm-desk',
    name: 'WFM Desk',
    subtitle: 'Workforce operations support',
    role: 'WFM',
    participants: ['WFM Desk']
  },
  {
    id: 'elena-popescu',
    name: 'Elena Popescu',
    subtitle: 'Team Leader · Samsung Voice',
    role: 'TL',
    participants: ['Elena Popescu']
  },
  {
    id: 'marcus-vance',
    name: 'Marcus Vance',
    subtitle: 'Team Leader · Samsung Digital',
    role: 'TL',
    participants: ['Marcus Vance']
  }
];

function nowIso() {
  return new Date().toISOString();
}

function seedState() {
  const at = nowIso();
  return {
    threads: DEFAULT_THREADS.map((thread) => ({
      ...thread,
      createdAt: at,
      updatedAt: at,
      unread: {}
    })),
    messages: {
      'wfm-desk': [
        {
          id: randomUUID(),
          threadId: 'wfm-desk',
          from: 'WFM Desk',
          fromName: 'WFM Desk',
          text: 'Morning. The new Samsung attendance workbook is loaded. Ping us here if an approval needs a second pair of eyes.',
          at
        }
      ]
    }
  };
}

let memory = null;

function load() {
  if (memory) return memory;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.threads)) {
        memory = parsed;
        return memory;
      }
    }
  } catch (e) { /* fall through to seed */ }
  memory = seedState();
  persist();
  return memory;
}

function persist() {
  if (!memory) return;
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(memory), 'utf8');
  } catch (e) { /* keep in memory */ }
}

function sanitizeUser(user) {
  return String(user || '').trim().slice(0, 80) || 'WFM Analyst';
}

function listThreads(user) {
  const state = load();
  const name = sanitizeUser(user);
  return state.threads
    .map((thread) => {
      const messages = state.messages[thread.id] || [];
      const last = messages[messages.length - 1] || null;
      return {
        ...thread,
        unread: thread.unread?.[name] || 0,
        lastMessage: last ? { text: last.text, from: last.from, at: last.at } : null
      };
    })
    .sort((a, b) => new Date(b.lastMessage?.at || b.updatedAt) - new Date(a.lastMessage?.at || a.updatedAt));
}

function getThread(threadId) {
  return load().threads.find((thread) => thread.id === threadId) || null;
}

function ensureThread({ id, name, subtitle = '', role = 'TL', participants = [] }) {
  const state = load();
  const key = String(id || name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (!key) throw new Error('A thread name is required.');
  let thread = state.threads.find((item) => item.id === key);
  if (!thread) {
    thread = {
      id: key,
      name: String(name || id).trim(),
      subtitle,
      role,
      participants,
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

function getMessages(threadId, user) {
  const state = load();
  return (state.messages[threadId] || []).map((message) => ({
    ...message,
    mine: message.from === sanitizeUser(user)
  }));
}

function addMessage({ threadId, from, fromName = '', text }) {
  const state = load();
  const thread = state.threads.find((item) => item.id === threadId);
  if (!thread) throw new Error('Conversation not found.');
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Message cannot be empty.');
  const author = sanitizeUser(from);
  const message = {
    id: randomUUID(),
    threadId,
    from: author,
    fromName: fromName || author,
    text: clean.slice(0, 4000),
    at: nowIso()
  };
  state.messages[threadId] = state.messages[threadId] || [];
  state.messages[threadId].push(message);
  thread.updatedAt = message.at;

  for (const participant of thread.participants || []) {
    if (participant === author) continue;
    thread.unread = thread.unread || {};
    thread.unread[participant] = (thread.unread[participant] || 0) + 1;
  }
  persist();
  return message;
}

function markRead(threadId, user) {
  const state = load();
  const thread = state.threads.find((item) => item.id === threadId);
  if (!thread) return;
  thread.unread = thread.unread || {};
  thread.unread[sanitizeUser(user)] = 0;
  persist();
}

function updatesSince(user, sinceIso) {
  const state = load();
  const name = sanitizeUser(user);
  const since = sinceIso ? new Date(sinceIso).getTime() : 0;
  const messages = [];
  for (const thread of state.threads) {
    for (const message of state.messages[thread.id] || []) {
      if (message.from === name) continue;
      if (new Date(message.at).getTime() > since) {
        messages.push({ ...message, threadName: thread.name });
      }
    }
  }
  messages.sort((a, b) => new Date(a.at) - new Date(b.at));
  return { messages, threads: listThreads(name) };
}

function unreadCount(user) {
  return listThreads(user).reduce((total, thread) => total + (thread.unread || 0), 0);
}

module.exports = {
  listThreads,
  getThread,
  ensureThread,
  getMessages,
  addMessage,
  markRead,
  updatesSince,
  unreadCount
};
