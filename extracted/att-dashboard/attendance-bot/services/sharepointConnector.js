function parseSharePointSiteUrl(siteUrl) {
  const raw = String(siteUrl || '').trim();
  if (!raw) throw new Error('SharePoint Site URL is required.');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (e) {
    throw new Error('Invalid SharePoint Site URL.');
  }
  const hostname = parsed.hostname;
  const sitePath = parsed.pathname.replace(/\/+$/, '') || '/';
  return { hostname, sitePath };
}

function matchesPattern(fileName, pattern = '*.xlsx') {
  const name = String(fileName || '');
  if (!/\.(xlsx|xlsm)$/i.test(name)) return false;
  const cleanPattern = String(pattern || '*.xlsx').trim();
  if (!cleanPattern || cleanPattern === '*') return true;

  const escaped = cleanPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  const regex = new RegExp(`^${escaped}$`, 'i');
  return regex.test(name);
}

async function resolveSiteId(hostname, sitePath, token) {
  const siteUrl = sitePath === '/'
    ? `https://graph.microsoft.com/v1.0/sites/${hostname}`
    : `https://graph.microsoft.com/v1.0/sites/${hostname}:${sitePath}`;
  const siteData = await graphFetchJson(siteUrl, token);
  if (!siteData.id) {
    throw new Error(`Could not resolve SharePoint site ID for ${hostname}${sitePath}`);
  }
  return siteData.id;
}

function buildFolderChildrenUrl(siteId, folderPath) {
  const cleanFolder = String(folderPath || '/').trim().replace(/^\/+|\/+$/g, '');
  if (!cleanFolder) {
    return `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/root/children?$top=100`;
  }
  const encodedPath = cleanFolder.split('/').map(encodeURIComponent).join('/');
  return `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/root:/${encodedPath}:/children?$top=100`;
}

async function graphFetchJson(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || 'SharePoint Graph request failed';
    throw new Error(`SharePoint API (${res.status}): ${msg}`);
  }
  return data;
}

async function listMatchingSharePointFiles({ siteUrl, folderPath = '/', filePattern = '*.xlsx', graphToken = '' }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  if (!token) {
    throw new Error('Microsoft Graph access token is required for direct SharePoint sync (or use the Power Automate Webhook URL).');
  }

  const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
  const siteId = await resolveSiteId(hostname, sitePath, token);
  const url = buildFolderChildrenUrl(siteId, folderPath);
  const data = await graphFetchJson(url, token);

  const items = Array.isArray(data.value) ? data.value : [];
  const matching = items
    .filter((item) => item.file && matchesPattern(item.name, filePattern))
    .sort((a, b) => new Date(b.lastModifiedDateTime || 0) - new Date(a.lastModifiedDateTime || 0));

  return {
    totalInFolder: items.filter((i) => i.file).length,
    files: matching.map((item) => ({
      id: item.id,
      name: item.name,
      size: item.size,
      lastModifiedDateTime: item.lastModifiedDateTime,
      downloadUrl: item['@microsoft.graph.downloadUrl'] || ''
    }))
  };
}

async function testSharePointConnection(params) {
  const result = await listMatchingSharePointFiles(params);
  return {
    ok: true,
    filesFound: result.files.length,
    totalInFolder: result.totalInFolder,
    latestFile: result.files[0] || null
  };
}

async function downloadLatestSharePointFile({ siteUrl, folderPath, filePattern, graphToken }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  const list = await listMatchingSharePointFiles({ siteUrl, folderPath, filePattern, graphToken: token });
  if (!list.files.length) {
    throw new Error(`No files matching "${filePattern || '*.xlsx'}" found in "${folderPath || '/'}".`);
  }

  const latest = list.files[0];
  let buffer;

  if (latest.downloadUrl) {
    const fileRes = await fetch(latest.downloadUrl);
    if (!fileRes.ok) throw new Error(`Failed to download "${latest.name}" (${fileRes.status}).`);
    buffer = Buffer.from(await fileRes.arrayBuffer());
  } else {
    const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
    const siteId = await resolveSiteId(hostname, sitePath, token);
    const contentUrl = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(latest.id)}/content`;
    const fileRes = await fetch(contentUrl, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!fileRes.ok) throw new Error(`Failed to download "${latest.name}" (${fileRes.status}).`);
    buffer = Buffer.from(await fileRes.arrayBuffer());
  }

  return {
    fileName: latest.name,
    lastModifiedDateTime: latest.lastModifiedDateTime,
    buffer
  };
}

async function resolveListId(siteId, listName, token) {
  const url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/lists?$select=id,name,displayName&$top=200`;
  const data = await graphFetchJson(url, token);
  const lists = Array.isArray(data.value) ? data.value : [];
  const wanted = String(listName || '').trim().toLowerCase();
  const match = lists.find((list) =>
    String(list.name || '').toLowerCase() === wanted ||
    String(list.displayName || '').toLowerCase() === wanted
  );
  if (!match) {
    const available = lists.map((list) => list.displayName || list.name).filter(Boolean).slice(0, 12);
    throw new Error(`SharePoint list "${listName}" was not found. Available lists: ${available.join(', ') || 'none'}.`);
  }
  return match.id;
}

async function fetchRosterEmails({
  siteUrl = 'https://sitel.sharepoint.com/sites/RomaniaWFME',
  listName = 'Samsung Agents Roster',
  graphToken = ''
}) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  if (!token) {
    throw new Error('Microsoft Graph token is required to sync the SharePoint Roster.');
  }

  const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
  const siteId = await resolveSiteId(hostname, sitePath, token);
  const listId = await resolveListId(siteId, listName, token);
  const url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/lists/${encodeURIComponent(listId)}/items?expand=fields&$top=999`;
  const data = await graphFetchJson(url, token);
  const items = Array.isArray(data.value) ? data.value : [];

  const roster = {};
  for (const item of items) {
    const f = item.fields || {};
    const name =
      f.AgentName || f.Agent_x0020_Name || f.FullName || f.Full_x0020_Name ||
      f.EmployeeName || f.Employee_x0020_Name || f.DisplayName || f.Title || f.Name || '';
    const email =
      f.Email || f.WorkEmail || f.Work_x0020_Email || f.Mail || f.AgentEmail ||
      f.Agent_x0020_Email || f.Work_x0020_Email_x0020_Address || f.UPN || f.Email_x0020_Address || '';
    if (name && email && String(email).includes('@')) {
      roster[String(name).trim().toLowerCase()] = String(email).trim();
    }
  }

  return {
    count: Object.keys(roster).length,
    roster,
    siteId,
    listId,
    source: 'SharePoint'
  };
}

module.exports = {
  parseSharePointSiteUrl,
  matchesPattern,
  testSharePointConnection,
  downloadLatestSharePointFile,
  fetchRosterEmails
};
