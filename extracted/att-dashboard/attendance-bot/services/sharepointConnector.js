const { request, requestJson } = require('./httpClient');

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
  const { data: siteData } = await graphFetchJson(siteUrl, token);
  if (!siteData.id) {
    throw new Error(`Could not resolve SharePoint site ID for ${hostname}${sitePath}`);
  }
  return siteData.id;
}

function buildFolderChildrenUrl(siteId, folderPath) {
  const cleanFolder = String(folderPath || '/').trim().replace(/^\/+|\/+$/g, '');
  if (!cleanFolder) {
    return `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/root/children?$top=200`;
  }
  const encodedPath = cleanFolder.split('/').map(encodeURIComponent).join('/');
  return `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/root:/${encodedPath}:/children?$top=200`;
}

async function graphFetchJson(url, token) {
  const { data } = await requestJson(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });
  return { data };
}

async function graphFetchBuffer(url, token) {
  const res = await request(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*'
    }
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`SharePoint download failed (${res.status}).`);
  }
  return res.body;
}

async function listFolderItems(siteId, folderPath, token, maxPages = 6) {
  const items = [];
  let url = buildFolderChildrenUrl(siteId, folderPath);
  let page = 0;
  while (url && page < maxPages) {
    const { data } = await graphFetchJson(url, token);
    if (Array.isArray(data.value)) items.push(...data.value);
    url = data['@odata.nextLink'] || '';
    page += 1;
  }
  return items;
}

async function listMatchingSharePointFiles({ siteUrl, folderPath = '/', filePattern = '*.xlsx', graphToken = '' }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  if (!token) {
    throw new Error('Microsoft Graph access token is required for direct SharePoint sync (or use the Power Automate Webhook URL).');
  }

  const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
  const siteId = await resolveSiteId(hostname, sitePath, token);
  const items = await listFolderItems(siteId, folderPath, token);

  const matching = items
    .filter((item) => item.file && matchesPattern(item.name, filePattern))
    .sort((a, b) => new Date(b.lastModifiedDateTime || 0) - new Date(a.lastModifiedDateTime || 0));

  return {
    totalInFolder: items.filter((i) => i.file).length,
    folders: items.filter((i) => i.folder).map((i) => ({ name: i.name, path: `${String(folderPath || '').replace(/\/+$/, '')}/${i.name}` })),
    files: matching.map((item) => ({
      id: item.id,
      name: item.name,
      size: item.size,
      lastModifiedDateTime: item.lastModifiedDateTime,
      downloadUrl: item['@microsoft.graph.downloadUrl'] || ''
    }))
  };
}

async function listAllMatchingSharePointFiles({ siteUrl, folderPath = '/', filePattern = '*.xlsx', graphToken = '', maxFiles = 120 }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  if (!token) {
    throw new Error('Microsoft Graph access token is required for direct SharePoint sync.');
  }

  const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
  const siteId = await resolveSiteId(hostname, sitePath, token);
  const queue = [{ path: folderPath, depth: 0 }];
  const files = [];
  let foldersScanned = 0;

  while (queue.length && files.length < maxFiles) {
    const current = queue.shift();
    foldersScanned += 1;
    let items = [];
    try {
      items = await listFolderItems(siteId, current.path, token, 3);
    } catch (error) {
      continue;
    }

    for (const item of items) {
      if (item.file && matchesPattern(item.name, filePattern)) {
        files.push({
          id: item.id,
          name: item.name,
          size: item.size,
          lastModifiedDateTime: item.lastModifiedDateTime,
          downloadUrl: item['@microsoft.graph.downloadUrl'] || '',
          folderPath: current.path
        });
      } else if (item.folder && current.depth < 2) {
        queue.push({ path: `${String(current.path || '').replace(/\/+$/, '')}/${item.name}`, depth: current.depth + 1 });
      }
      if (files.length >= maxFiles) break;
    }
  }

  files.sort((a, b) => new Date(b.lastModifiedDateTime || 0) - new Date(a.lastModifiedDateTime || 0));
  return { files, foldersScanned };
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

async function downloadSharePointFile({ siteUrl, latest, graphToken }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  if (latest.downloadUrl) {
    const res = await request(latest.downloadUrl, {
      headers: { Accept: 'application/octet-stream, */*' },
      allowInsecureTls: true
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`Failed to download "${latest.name}" (${res.status}).`);
    return res.body;
  }
  const { hostname, sitePath } = parseSharePointSiteUrl(siteUrl);
  const siteId = await resolveSiteId(hostname, sitePath, token);
  const contentUrl = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(latest.id)}/content`;
  return graphFetchBuffer(contentUrl, token);
}

async function downloadLatestSharePointFile({ siteUrl, folderPath, filePattern, graphToken }) {
  const token = String(graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
  const list = await listMatchingSharePointFiles({ siteUrl, folderPath, filePattern, graphToken: token });
  if (!list.files.length) {
    throw new Error(`No files matching "${filePattern || '*.xlsx'}" found in "${folderPath || '/'}".`);
  }

  const latest = list.files[0];
  const buffer = await downloadSharePointFile({ siteUrl, latest, graphToken: token });

  return {
    fileName: latest.name,
    lastModifiedDateTime: latest.lastModifiedDateTime,
    buffer
  };
}

async function resolveListId(siteId, listName, token) {
  const url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/lists?$select=id,name,displayName&$top=200`;
  const { data } = await graphFetchJson(url, token);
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

function rosterFieldsFromItem(item) {
  const fields = item?.fields || {};
  const emailKey = Object.keys(fields).find((key) =>
    /mail|email/i.test(key) && String(fields[key] || '').includes('@')
  );
  const email = emailKey ? String(fields[emailKey]).trim() : '';

  const nameKeys = [
    'AgentName', 'Agent_x0020_Name', 'FullName', 'Full_x0020_Name', 'EmployeeName',
    'Employee_x0020_Name', 'DisplayName', 'Title', 'Name', 'Agent'
  ];
  let name = '';
  for (const key of nameKeys) {
    if (fields[key] && !String(fields[key]).includes('@')) {
      name = String(fields[key]).trim();
      break;
    }
  }
  if (!name) {
    const candidate = Object.entries(fields).find(([key, value]) =>
      /name/i.test(key) && value && !String(value).includes('@') && String(value).length < 120
    );
    name = candidate ? String(candidate[1]).trim() : '';
  }
  return { name, email };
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
  let url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/lists/${encodeURIComponent(listId)}/items?expand=fields&$top=999`;
  const items = [];
  let pages = 0;

  while (url && pages < 20) {
    const { data } = await graphFetchJson(url, token);
    if (Array.isArray(data.value)) items.push(...data.value);
    url = data['@odata.nextLink'] || '';
    pages += 1;
  }

  const roster = {};
  for (const item of items) {
    const { name, email } = rosterFieldsFromItem(item);
    if (name && email && email.includes('@')) {
      roster[name.toLowerCase()] = email;
    }
  }

  return {
    count: Object.keys(roster).length,
    roster,
    siteId,
    listId,
    source: 'SharePoint',
    scanned: items.length
  };
}

module.exports = {
  parseSharePointSiteUrl,
  matchesPattern,
  testSharePointConnection,
  listMatchingSharePointFiles,
  listAllMatchingSharePointFiles,
  downloadLatestSharePointFile,
  downloadSharePointFile,
  fetchRosterEmails
};
