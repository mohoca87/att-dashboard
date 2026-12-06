const crypto = require('crypto');

const DEFAULT_PERMISSIONS = {
  viewOverview: true,
  uploadWorkbook: false,
  viewAllTls: false,
  exportReports: true,
  useAiChat: true,
  sendTeams: false,
  manageTeamsSettings: false
};

function getSigningSecret() {
  return process.env.AUTH_SECRET || process.env.MS_GRAPH_TOKEN || 'sei-attendance-default-signing-key-change-me';
}

function hashPassword(password, salt = null) {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), usedSalt, 64).toString('hex');
  return `${usedSalt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function signPayload(payloadObj) {
  const data = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySignedPayload(token) {
  if (!token || !String(token).includes('.')) return null;
  const [data, sig] = String(token).split('.');
  const expected = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
}

function loadEnvUsers() {
  const raw = process.env.TL_USERS_JSON;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function sanitizeUser(user) {
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role || 'TL',
    assignedTl: user.assignedTl || '',
    assignedLob: user.assignedLob || '',
    permissions: {
      ...DEFAULT_PERMISSIONS,
      ...(user.permissions || {})
    }
  };
}

function authenticateUser({ username, password, inviteToken = '', extraUsers = [] }) {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) {
    throw new Error('Username and password are required.');
  }

  let candidateUsers = [...(Array.isArray(extraUsers) ? extraUsers : []), ...loadEnvUsers()];

  if (inviteToken) {
    const bundle = verifySignedPayload(inviteToken);
    if (bundle && Array.isArray(bundle.users)) {
      candidateUsers = [...bundle.users, ...candidateUsers];
    }
  }

  const matched = candidateUsers.find(
    (u) => String(u.username || '').trim().toLowerCase() === cleanUser && u.active !== false
  );

  if (!matched || !verifyPassword(cleanPass, matched.passwordHash)) {
    throw new Error('Invalid username or password.');
  }

  const safeUser = sanitizeUser(matched);
  const sessionToken = signPayload({
    ...safeUser,
    exp: Date.now() + 24 * 60 * 60 * 1000
  });

  return { token: sessionToken, user: safeUser };
}

function verifySessionToken(token) {
  const payload = verifySignedPayload(token);
  if (!payload || !payload.exp || Date.now() > payload.exp) {
    return null;
  }
  return sanitizeUser(payload);
}

function buildHashedUsersBundle(users = []) {
  const processed = users.map((u) => {
    const passwordHash = u.password
      ? hashPassword(u.password)
      : (u.passwordHash || '');

    return {
      username: String(u.username || '').trim(),
      displayName: String(u.displayName || u.username || '').trim(),
      role: String(u.role || 'TL').trim(),
      passwordHash,
      assignedTl: String(u.assignedTl || '').trim(),
      assignedLob: String(u.assignedLob || '').trim(),
      active: u.active !== false,
      permissions: {
        ...DEFAULT_PERMISSIONS,
        ...(u.permissions || {})
      }
    };
  });

  const inviteToken = signPayload({ users: processed, iat: Date.now() });
  return {
    users: processed,
    tlUsersJson: JSON.stringify(processed),
    inviteToken
  };
}

module.exports = {
  DEFAULT_PERMISSIONS,
  hashPassword,
  verifyPassword,
  authenticateUser,
  verifySessionToken,
  buildHashedUsersBundle
};
