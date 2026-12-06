const fs = require('fs');
const path = require('path');

const TMP_DIR = '/tmp';
const LOCAL_USERS_FILE = path.join(TMP_DIR, 'sei-tl-users.json');
const LOCAL_UPLOAD_FILE = path.join(TMP_DIR, 'sei-latest-upload.json');

let memoryUsers = null;
let memoryUpload = null;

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
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'sei-attendance-bot'
    }
  });

  if (!res.ok) return null;
  const data = await res.json();

  if (data.content) {
    const decoded = Buffer.from(data.content, 'base64').toString('utf8');
    return { parsed: JSON.parse(decoded), sha: data.sha };
  }

  // Fallback for files > 1 MB using Git Blobs API
  if (data.sha) {
    const blobRes = await fetch(`https://api.github.com/repos/${repo}/git/blobs/${data.sha}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'sei-attendance-bot'
      }
    });
    if (blobRes.ok) {
      const blobData = await blobRes.json();
      if (blobData.content) {
        const decoded = Buffer.from(blobData.content, 'base64').toString('utf8');
        return { parsed: JSON.parse(decoded), sha: data.sha };
      }
    }
  }

  return null;
}

async function writeToGitHub(filePath, jsonObj, message) {
  const { token, repo, branch } = getGitHubConfig();
  if (!token) return false;

  const existing = await readFromGitHub(filePath).catch(() => null);
  const contentB64 = Buffer.from(JSON.stringify(jsonObj), 'utf8').toString('base64');

  const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
  const body = {
    message,
    content: contentB64,
    branch
  };
  if (existing?.sha) body.sha = existing.sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'sei-attendance-bot'
    },
    body: JSON.stringify(body)
  });

  return res.ok;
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

  try {
    if (fs.existsSync(LOCAL_USERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_USERS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) { /* ignore */ }

  return [];
}

async function saveUsers(users) {
  memoryUsers = users;
  try {
    fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(users), 'utf8');
  } catch (e) { /* ignore */ }

  await writeToGitHub('tl-users.json', users, 'Update TL users').catch(() => false);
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

  try {
    if (fs.existsSync(LOCAL_UPLOAD_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_UPLOAD_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.records)) return parsed;
    }
  } catch (e) { /* ignore */ }

  return null;
}

async function saveLatestUpload(uploadPayload) {
  memoryUpload = uploadPayload;
  try {
    fs.writeFileSync(LOCAL_UPLOAD_FILE, JSON.stringify(uploadPayload), 'utf8');
  } catch (e) { /* ignore */ }

  const savedToGitHub = await writeToGitHub('latest-upload.json', uploadPayload, 'Update latest attendance upload').catch(() => false);
  return { savedToGitHub };
}

async function loadSharePointState() {
  try {
    const gh = await readFromGitHub('sharepoint-state.json');
    if (gh && gh.parsed) return gh.parsed;
  } catch (e) { /* fallback */ }

  const localPath = path.join(TMP_DIR, 'sei-sharepoint-state.json');
  try {
    if (fs.existsSync(localPath)) {
      return JSON.parse(fs.readFileSync(localPath, 'utf8'));
    }
  } catch (e) { /* ignore */ }

  return { config: null, imports: [] };
}

async function saveSharePointState(spState) {
  const localPath = path.join(TMP_DIR, 'sei-sharepoint-state.json');
  try {
    fs.writeFileSync(localPath, JSON.stringify(spState), 'utf8');
  } catch (e) { /* ignore */ }

  await writeToGitHub('sharepoint-state.json', spState, 'Update SharePoint config and import history').catch(() => false);
}

async function loadApprovals() {
  try {
    const gh = await readFromGitHub('approvals.json');
    if (gh && gh.parsed && typeof gh.parsed === 'object') return gh.parsed;
  } catch (e) { /* fallback */ }
  const localPath = path.join(TMP_DIR, 'sei-approvals.json');
  try {
    if (fs.existsSync(localPath)) return JSON.parse(fs.readFileSync(localPath, 'utf8'));
  } catch (e) { /* ignore */ }
  return {};
}

async function saveApprovals(approvals) {
  const localPath = path.join(TMP_DIR, 'sei-approvals.json');
  try {
    fs.writeFileSync(localPath, JSON.stringify(approvals), 'utf8');
  } catch (e) { /* ignore */ }
  await writeToGitHub('approvals.json', approvals, 'Update attendance approvals').catch(() => false);
}

async function loadRosterEmails() {
  try {
    const gh = await readFromGitHub('roster-emails.json');
    if (gh && gh.parsed && typeof gh.parsed === 'object') return gh.parsed;
  } catch (e) { /* fallback */ }
  const localPath = path.join(TMP_DIR, 'sei-roster-emails.json');
  try {
    if (fs.existsSync(localPath)) return JSON.parse(fs.readFileSync(localPath, 'utf8'));
  } catch (e) { /* ignore */ }
  return {};
}

async function saveRosterEmails(roster) {
  const localPath = path.join(TMP_DIR, 'sei-roster-emails.json');
  try {
    fs.writeFileSync(localPath, JSON.stringify(roster), 'utf8');
  } catch (e) { /* ignore */ }
  await writeToGitHub('roster-emails.json', roster, 'Update Samsung Agents Roster emails').catch(() => false);
}

module.exports = {
  loadUsers,
  saveUsers,
  loadLatestUpload,
  saveLatestUpload,
  loadSharePointState,
  saveSharePointState,
  loadApprovals,
  saveApprovals,
  loadRosterEmails,
  saveRosterEmails
};
