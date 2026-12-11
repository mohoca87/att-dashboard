const fs = require('fs');
const path = require('path');
const { requestJson } = require('./httpClient');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const LEGACY_DIR = process.env.LEGACY_DATA_DIR || '/tmp';

fs.mkdirSync(DATA_DIR, { recursive: true });

let memoryUsers = null;
let memoryUpload = null;

function localPath(fileName) {
  return path.join(DATA_DIR, fileName);
}

function legacyPath(fileName) {
  return path.join(LEGACY_DIR, fileName);
}

function readLocalJson(fileName, fallback = null) {
  const candidates = [localPath(fileName), legacyPath(fileName)];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (!fs.existsSync(localPath(fileName))) {
          try { fs.copyFileSync(candidate, localPath(fileName)); } catch (e) { /* keep reading legacy */ }
        }
        return parsed;
      }
    } catch (e) { /* try next location */ }
  }
  return fallback;
}

function writeLocalJson(fileName, value) {
  try {
    fs.writeFileSync(localPath(fileName), JSON.stringify(value, null, 2), 'utf8');
  } catch (e) { /* keep the in-memory value */ }
}

function getGitHubConfig() {
  const token = process.env.GITHUB_TOKEN || '';
  const repo = process.env.GITHUB_REPO || 'mohoca87/att-dashboard';
  const branch = process.env.GITHUB_DATA_BRANCH || 'data';
  return { token: token.trim(), repo: repo.trim(), branch: branch.trim() };
}

async function readFromGitHub(filePath) {
  const { token, repo, branch } = getGitHubConfig();
  if (!token) return null;

  const url = `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
  let payload;
  try {
    const { data } = await requestJson(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
      }
    });
    payload = data;
  } catch (error) {
    return null;
  }

  if (payload.content) {
    const decoded = Buffer.from(payload.content, 'base64').toString('utf8');
    return { parsed: JSON.parse(decoded), sha: payload.sha };
  }

  // Fallback for files > 1 MB using the Git Blobs API.
  if (payload.sha) {
    try {
      const { data: blobData } = await requestJson(`https://api.github.com/repos/${repo}/git/blobs/${payload.sha}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json'
        }
      });
      if (blobData.content) {
        const decoded = Buffer.from(blobData.content, 'base64').toString('utf8');
        return { parsed: JSON.parse(decoded), sha: payload.sha };
      }
    } catch (error) { /* no blob fallback */ }
  }

  return null;
}

async function writeToGitHub(filePath, jsonObj, message) {
  const { token, repo, branch } = getGitHubConfig();
  if (!token) return false;

  const existing = await readFromGitHub(filePath).catch(() => null);
  const contentB64 = Buffer.from(JSON.stringify(jsonObj), 'utf8').toString('base64');
  const body = { message, content: contentB64, branch };
  if (existing?.sha) body.sha = existing.sha;

  try {
    await requestJson(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    return true;
  } catch (error) {
    return false;
  }
}

async function loadUsers() {
  try {
    const gh = await readFromGitHub('tl-users.json');
    if (gh && Array.isArray(gh.parsed)) {
      memoryUsers = gh.parsed;
      return gh.parsed;
    }
  } catch (e) { /* fallback */ }

  if (Array.isArray(memoryUsers)) return memoryUsers;

  const parsed = readLocalJson('tl-users.json', []);
  if (Array.isArray(parsed)) {
    memoryUsers = parsed;
    return parsed;
  }
  return [];
}

async function saveUsers(users) {
  memoryUsers = users;
  writeLocalJson('tl-users.json', users);
  await writeToGitHub('tl-users.json', users, 'Update dashboard users').catch(() => false);
}

async function loadLatestUpload() {
  try {
    const gh = await readFromGitHub('latest-upload.json');
    if (gh && gh.parsed && Array.isArray(gh.parsed.records)) {
      memoryUpload = gh.parsed;
      return gh.parsed;
    }
  } catch (e) { /* fallback */ }

  if (memoryUpload) return memoryUpload;

  const parsed = readLocalJson('latest-upload.json', null);
  if (parsed && Array.isArray(parsed.records)) {
    memoryUpload = parsed;
    return parsed;
  }
  return null;
}

async function saveLatestUpload(uploadPayload) {
  const payload = {
    ...uploadPayload,
    savedAt: new Date().toISOString(),
    revision: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  };
  memoryUpload = payload;
  writeLocalJson('latest-upload.json', payload);
  const savedToGitHub = await writeToGitHub('latest-upload.json', payload, 'Update latest attendance upload').catch(() => false);
  return { savedToGitHub, revision: payload.revision, savedAt: payload.savedAt };
}

async function loadSharePointState() {
  try {
    const gh = await readFromGitHub('sharepoint-state.json');
    if (gh && gh.parsed) return gh.parsed;
  } catch (e) { /* fallback */ }

  const parsed = readLocalJson('sharepoint-state.json', null);
  return parsed && typeof parsed === 'object' ? parsed : { config: null, imports: [] };
}

async function saveSharePointState(spState) {
  writeLocalJson('sharepoint-state.json', spState);
  await writeToGitHub('sharepoint-state.json', spState, 'Update SharePoint config and import history').catch(() => false);
}

async function loadApprovals() {
  try {
    const gh = await readFromGitHub('approvals.json');
    if (gh && gh.parsed && typeof gh.parsed === 'object') return gh.parsed;
  } catch (e) { /* fallback */ }
  const parsed = readLocalJson('approvals.json', {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

async function saveApprovals(approvals) {
  writeLocalJson('approvals.json', approvals);
  await writeToGitHub('approvals.json', approvals, 'Update attendance approvals').catch(() => false);
}

async function loadRosterEmails() {
  try {
    const gh = await readFromGitHub('roster-emails.json');
    if (gh && gh.parsed && typeof gh.parsed === 'object') {
      const cache = readLocalJson('roster-emails.json', null);
      if (!cache || Object.keys(gh.parsed).length >= Object.keys(cache).length) {
        writeLocalJson('roster-emails.json', gh.parsed);
      }
      return gh.parsed;
    }
  } catch (e) { /* fallback */ }
  const parsed = readLocalJson('roster-emails.json', {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

async function saveRosterEmails(roster) {
  writeLocalJson('roster-emails.json', roster);
  await writeToGitHub('roster-emails.json', roster, 'Update Samsung Agents Roster emails').catch(() => false);
}

async function loadTrendsCache() {
  try {
    const gh = await readFromGitHub('trends-cache.json');
    if (gh && gh.parsed && typeof gh.parsed === 'object') return gh.parsed;
  } catch (e) { /* fallback */ }
  const parsed = readLocalJson('trends-cache.json', {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

async function saveTrendsCache(cache) {
  writeLocalJson('trends-cache.json', cache);
  await writeToGitHub('trends-cache.json', cache, 'Update trends cache').catch(() => false);
}

async function loadNotifications() {
  try {
    const gh = await readFromGitHub('notifications.json');
    if (gh && gh.parsed && Array.isArray(gh.parsed.notifications)) return gh.parsed.notifications;
  } catch (e) { /* fallback */ }
  const parsed = readLocalJson('notifications.json', { notifications: [] });
  return Array.isArray(parsed?.notifications) ? parsed.notifications : [];
}

async function saveNotifications(notifications) {
  writeLocalJson('notifications.json', { notifications });
  await writeToGitHub('notifications.json', { notifications }, 'Update dashboard notifications').catch(() => false);
}

module.exports = {
  DATA_DIR,
  loadUsers,
  saveUsers,
  loadLatestUpload,
  saveLatestUpload,
  loadSharePointState,
  saveSharePointState,
  loadApprovals,
  saveApprovals,
  loadRosterEmails,
  saveRosterEmails,
  loadTrendsCache,
  saveTrendsCache,
  loadNotifications,
  saveNotifications
};
