const express = require('express');
const path = require('path');
const multer = require('multer');
const XLSX = require('xlsx');
const { randomUUID } = require('crypto');

const { parseWorkbook } = require('./services/excelParser');
const { analyzeAttendance } = require('./services/attendanceAnalyzer');
const { getUniqueLobs, getUniqueTls } = require('./services/lobFilter');
const { answerQuestion } = require('./services/agentSearch');
const {
  DEFAULT_TL_TEMPLATE,
  renderTemplate,
  formatFindingsBulletList,
  testTeamsConnection,
  dispatchTeamsMessage
} = require('./services/teamsNotifier');
const {
  authenticateUser,
  verifySessionToken,
  buildHashedUsersBundle
} = require('./services/accessControl');
const {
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
  saveTrendsCache
} = require('./services/cloudStore');
const {
  testSharePointConnection,
  listMatchingSharePointFiles,
  listAllMatchingSharePointFiles,
  downloadLatestSharePointFile,
  downloadSharePointFile,
  fetchRosterEmails
} = require('./services/sharepointConnector');
const { addNotification, listNotifications, markRead } = require('./services/notificationStore');
const { getProxy } = require('./services/httpClient');
const chatStore = require('./services/chatStore');

const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024
  },
  fileFilter(req, file, cb) {
    const allowed = /\.(xlsx|xlsm)$/i.test(file.originalname);

    if (!allowed) {
      return cb(new Error('Only .xlsx and .xlsm files are allowed.'));
    }

    return cb(null, true);
  }
});

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const sessions = new Map();

function saveSession(data) {
  const id = randomUUID();

  sessions.set(id, {
    createdAt: Date.now(),
    ...data
  });

  return id;
}

setInterval(() => {
  const now = Date.now();
  const maxAgeMs = 2 * 60 * 60 * 1000;

  for (const [id, session] of sessions.entries()) {
    if (now - session.createdAt > maxAgeMs) {
      sessions.delete(id);
    }
  }
}, 15 * 60 * 1000).unref();

function resolveSessionData(body = {}) {
  if (Array.isArray(body.records)) {
    return {
      records: body.records,
      fileName: body.fileName || 'attendance-report',
      reportDate: body.reportDate || ''
    };
  }
  const session = sessions.get(body.uploadId);
  if (!session) return null;
  return session;
}

app.get('/api/health', (req, res) => {
  let proxy = null;
  try {
    const info = getProxy(new URL('https://graph.microsoft.com'));
    proxy = info ? `${info.hostname}:${info.port}` : 'direct';
  } catch (error) {
    proxy = 'unknown';
  }
  res.json({ status: 'ok', time: new Date().toISOString(), network: { proxy, tlsRelaxed: process.env.ALLOW_INSECURE_TLS !== '0' } });
});

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }

    const parsed = parseWorkbook(req.file.buffer);
    const lobs = getUniqueLobs(parsed.records);
    const tls = getUniqueTls(parsed.records);
    const analysis = analyzeAttendance(parsed.records, [], []);

    const uploadId = saveSession({
      fileName: req.file.originalname,
      records: parsed.records,
      sheets: parsed.sheets,
      availableSheets: parsed.availableSheets,
      missingSheets: parsed.missingSheets,
      ignoredSheets: parsed.ignoredSheets,
      warnings: parsed.warnings,
      reportDate: parsed.reportDate
    });

    const latestPayload = {
      uploadId,
      fileName: req.file.originalname,
      reportDate: parsed.reportDate,
      availableSheets: parsed.availableSheets,
      missingSheets: parsed.missingSheets,
      ignoredSheets: parsed.ignoredSheets,
      warnings: parsed.warnings,
      lobs,
      tls,
      records: parsed.records,
      source: 'Manual upload'
    };

    const saveResult = await saveLatestUpload(latestPayload);
    await saveTrendsCache({}).catch(() => {});
    await addNotification({
      type: 'report_uploaded',
      audience: 'ALL',
      title: 'New attendance report uploaded',
      body: `${req.file.originalname} is now available for TL and WFM review.`,
      actor: 'Admin upload',
      meta: { uploadId, fileName: req.file.originalname, reportDate: parsed.reportDate, revision: saveResult.revision }
    }).catch(() => {});

    return res.json({
      ...latestPayload,
      revision: saveResult.revision,
      savedAt: saveResult.savedAt,
      cloudSaved: Boolean(saveResult?.savedToGitHub),
      summary: analysis.summary
    });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/latest/sync', async (req, res) => {
  try {
    const { uploadId, fileName, reportDate, availableSheets = [], warnings = [], lobs = [], tls = [], records = [] } = req.body || {};
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'No workbook records to sync.' });
    }
    const saveResult = await saveLatestUpload({
      uploadId: uploadId || 'latest',
      fileName: fileName || 'attendance-report.xlsx',
      reportDate: reportDate || '',
      availableSheets,
      warnings,
      lobs,
      tls,
      records,
      source: 'Workbook sync'
    });
    return res.json({
      ok: true,
      revision: saveResult.revision,
      savedAt: saveResult.savedAt,
      cloudSaved: Boolean(saveResult?.savedToGitHub)
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/latest', async (req, res) => {
  try {
    const latest = await loadLatestUpload();
    if (!latest || !Array.isArray(latest.records)) {
      return res.json({ available: false });
    }
    const analysis = analyzeAttendance(latest.records, [], []);
    return res.json({
      available: true,
      ...latest,
      summary: analysis.summary
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/latest/meta', async (req, res) => {
  try {
    const latest = await loadLatestUpload();
    if (!latest || !Array.isArray(latest.records)) {
      return res.json({ available: false });
    }
    return res.json({
      available: true,
      revision: latest.revision || '',
      savedAt: latest.savedAt || '',
      fileName: latest.fileName || '',
      reportDate: latest.reportDate || '',
      records: latest.records.length,
      source: latest.source || ''
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/analyze', (req, res) => {
  try {
    const { lobs = [], tls = [] } = req.body;

    const session = resolveSessionData(req.body);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found. Please upload the workbook again.' });
    }

    const analysis = analyzeAttendance(session.records, lobs, tls);

    return res.json({ analysis });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/ask', (req, res) => {
  try {
    const { question = '', lobs = [], tls = [], context = {} } = req.body;

    const session = resolveSessionData(req.body);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found. Please upload the workbook again.' });
    }

    const analysis = analyzeAttendance(session.records, lobs, tls);

    const answer = answerQuestion({
      question,
      records: session.records,
      analysis,
      selectedLobs: lobs,
      context
    });

    return res.json(answer);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/export', (req, res) => {
  try {
    const { lobs = [], tls = [], format = 'xlsx', findings: customFindings = null } = req.body;

    const session = resolveSessionData(req.body);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found. Please upload the workbook again.' });
    }

    const analysis = analyzeAttendance(session.records, lobs, tls);
    const findingsToExport = Array.isArray(customFindings) ? customFindings : analysis.findings;

    const findingRows = findingsToExport.map((f) => ({
      'Agent Name': f.agentName,
      'LOB': f.lob,
      'Team Leader': f.tl || '',
      'Worksheet': f.sheet,
      'Row': f.row,
      'Issue': f.issue,
      'Severity': f.severity,
      'Approval Status': f.approvalStatus,
      'Actual': f.actual || '',
      'Scheduled': f.scheduled || '',
      'Difference': f.diffDisplay || '',
      'Comments': f.comments || '',
      'WFM Comments': f.wfmComments || '',
      'Recommended Action': f.action || '',
      'Warnings': (f.warnings || []).join(' | ')
    }));

    const baseName = (session.fileName || 'attendance-report').replace(/\.(xlsx|xlsm)$/i, '');

    if (format === 'csv') {
      const ws = XLSX.utils.json_to_sheet(findingRows);
      const csv = XLSX.utils.sheet_to_csv(ws);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}-findings.csv"`);
      return res.send(csv);
    }

    const wb = XLSX.utils.book_new();

    const summaryRows = [
      { Metric: 'Source File', Value: session.fileName || '' },
      { Metric: 'Report Date', Value: session.reportDate || 'N/A' },
      { Metric: 'Total Agents', Value: analysis.summary.totalAgents },
      { Metric: 'Affected Agents', Value: analysis.summary.affectedAgents },
      { Metric: 'Total Findings', Value: analysis.summary.counts.totalFindings },
      { Metric: 'Approved Exceptions', Value: analysis.summary.counts.approvedExceptions },
      { Metric: 'Pending Review', Value: analysis.summary.counts.pendingReview },
      { Metric: 'Late IN', Value: analysis.summary.counts.lateIn },
      { Metric: 'Early OUT', Value: analysis.summary.counts.earlyOut },
      { Metric: 'Overtime', Value: analysis.summary.counts.overtime },
      { Metric: 'Staffed Variance', Value: analysis.summary.counts.staffedVariance },
      { Metric: 'Late Breaks', Value: analysis.summary.counts.lateBreaks },
      { Metric: 'Outage', Value: analysis.summary.counts.outage }
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

    const lobRows = (analysis.summary.byLob || []).map((row) => ({
      LOB: row.lob,
      Agents: row.agents,
      Exceptions: row.exceptions,
      Approved: row.approvedExceptions,
      Pending: row.pendingReview,
      'Early OUT': row.earlyOut,
      Overtime: row.overtime,
      'Late IN': row.lateIn,
      'Staffed Variance': row.staffedVariance,
      'Late Breaks': row.lateBreaks,
      Outage: row.outage
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lobRows), 'LOB Breakdown');

    const tlRows = (analysis.summary.byTl || []).map((row) => ({
      'Team Leader': row.tl,
      Agents: row.agents,
      Exceptions: row.exceptions,
      Approved: row.approvedExceptions,
      Pending: row.pendingReview,
      'Early OUT': row.earlyOut,
      Overtime: row.overtime,
      'Late IN': row.lateIn,
      'Staffed Variance': row.staffedVariance,
      'Late Breaks': row.lateBreaks,
      Outage: row.outage
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tlRows), 'TL Breakdown');

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(findingRows), 'Approvals');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}-analysis.xlsx"`);
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/teams/test', async (req, res) => {
  try {
    const { mode = 'graph', graphToken = '', webhookUrl = '' } = req.body || {};
    const result = await testTeamsConnection({ mode, graphToken, webhookUrl });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/teams/send', async (req, res) => {
  try {
    const {
      mode = 'graph',
      graphToken = '',
      webhookUrl = '',
      recipientEmail = '',
      title = 'Attendance Notification',
      message = ''
    } = req.body || {};

    if (!String(message).trim()) {
      return res.status(400).json({ error: 'Message content cannot be empty.' });
    }

    const result = await dispatchTeamsMessage({
      mode,
      graphToken,
      webhookUrl,
      recipientEmail,
      title,
      message
    });

    return res.json({ ok: true, ...result });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/teams/auto-send-tl', async (req, res) => {
  try {
    const {
      uploadId,
      lobs = [],
      tls = [],
      scope = 'pending',
      mode = 'graph',
      graphToken = '',
      defaultWebhookUrl = '',
      tlDirectory = {},
      template = DEFAULT_TL_TEMPLATE,
      reportDate = ''
    } = req.body || {};

    const session = resolveSessionData(req.body);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found. Please upload the workbook again.' });
    }

    const analysis = analyzeAttendance(session.records, lobs, tls);
    const sourceFindings =
      scope === 'pending'
        ? analysis.pendingReview
        : scope === 'approved'
          ? analysis.approvedExceptions
          : analysis.findings;

    const byTl = new Map();
    for (const finding of sourceFindings) {
      const tlName = (finding.tl || '').trim() || 'Unassigned';
      if (!byTl.has(tlName)) byTl.set(tlName, []);
      byTl.get(tlName).push(finding);
    }

    const results = { sent: [], skipped: [], failed: [] };

    for (const [tlName, tlFindings] of byTl.entries()) {
      const target = tlDirectory[tlName] || '';
      const isWebhookTarget = /^https?:\/\//i.test(target);
      const effectiveWebhook = isWebhookTarget ? target : (mode === 'webhook' ? defaultWebhookUrl : '');
      const effectiveEmail = !isWebhookTarget ? target : '';

      if (mode === 'graph' && !effectiveEmail && !isWebhookTarget) {
        results.skipped.push({ tl: tlName, count: tlFindings.length, reason: 'No Teams email/webhook mapped' });
        continue;
      }
      if (mode === 'webhook' && !effectiveWebhook) {
        results.skipped.push({ tl: tlName, count: tlFindings.length, reason: 'No Webhook URL mapped' });
        continue;
      }

      const renderedMessage = renderTemplate(template || DEFAULT_TL_TEMPLATE, {
        tl: tlName,
        count: tlFindings.length,
        reportDate: reportDate || session.reportDate || 'Today',
        findingsList: formatFindingsBulletList(tlFindings),
        lob: [...new Set(tlFindings.map((f) => f.lob))].join(', ')
      });

      try {
        await dispatchTeamsMessage({
          mode: isWebhookTarget ? 'webhook' : mode,
          graphToken,
          webhookUrl: effectiveWebhook,
          recipientEmail: effectiveEmail,
          title: `Attendance Update for ${tlName} (${tlFindings.length} items)`,
          message: renderedMessage
        });
        results.sent.push({ tl: tlName, count: tlFindings.length, target: effectiveEmail || 'Webhook' });
      } catch (err) {
        results.failed.push({ tl: tlName, count: tlFindings.length, error: err.message });
      }
    }

    return res.json({
      ok: true,
      totalTls: byTl.size,
      ...results
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username = '', password = '', inviteToken = '' } = req.body || {};
    const extraUsers = await loadUsers();
    const result = authenticateUser({ username, password, inviteToken, extraUsers });
    return res.json({ ok: true, ...result });
  } catch (error) {
    return res.status(401).json({ error: error.message });
  }
});

app.post('/api/auth/verify', (req, res) => {
  const { token = '' } = req.body || {};
  const user = verifySessionToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Session expired or invalid.' });
  }
  return res.json({ ok: true, user });
});

app.get('/api/auth/users', async (req, res) => {
  try {
    const users = await loadUsers();
    return res.json({ ok: true, users });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/auth/hash-users', async (req, res) => {
  try {
    const { users = [] } = req.body || {};
    const bundle = buildHashedUsersBundle(users);
    await saveUsers(bundle.users);
    return res.json({ ok: true, ...bundle });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.get('/api/sharepoint/state', async (req, res) => {
  try {
    const sp = await loadSharePointState();
    return res.json({ ok: true, config: sp.config || null, imports: sp.imports || [] });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/sharepoint/save', async (req, res) => {
  try {
    const sp = await loadSharePointState();
    const incoming = req.body?.config || {};
    const nextConfig = {
      siteUrl: String(incoming.siteUrl || '').trim(),
      folderPath: String(incoming.folderPath || '/').trim(),
      filePattern: String(incoming.filePattern || '*.xlsx').trim(),
      checkInterval: String(incoming.checkInterval || 'hourly'),
      autoImport: Boolean(incoming.autoImport),
      notifyOnFailure: Boolean(incoming.notifyOnFailure),
      graphToken: String(incoming.graphToken || sp.config?.graphToken || '').trim(),
      connected: Boolean(incoming.connected)
    };
    const nextState = { config: nextConfig, imports: sp.imports || [] };
    await saveSharePointState(nextState);
    return res.json({ ok: true, ...nextState });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/sharepoint/disconnect', async (req, res) => {
  try {
    const sp = await loadSharePointState();
    const nextConfig = sp.config ? { ...sp.config, connected: false, autoImport: false, graphToken: '' } : null;
    const nextState = { config: nextConfig, imports: sp.imports || [] };
    await saveSharePointState(nextState);
    return res.json({ ok: true, ...nextState });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/sharepoint/test', async (req, res) => {
  try {
    const { siteUrl = '', folderPath = '/', filePattern = '*.xlsx', graphToken = '' } = req.body || {};
    const result = await testSharePointConnection({ siteUrl, folderPath, filePattern, graphToken });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

async function processSharePointBuffer(fileName, buffer) {
  const parsed = parseWorkbook(buffer);
  const lobs = getUniqueLobs(parsed.records);
  const tls = getUniqueTls(parsed.records);
  const analysis = analyzeAttendance(parsed.records, [], []);
  const uploadId = saveSession({
    fileName,
    records: parsed.records,
    sheets: parsed.sheets,
    availableSheets: parsed.availableSheets,
    missingSheets: parsed.missingSheets,
    ignoredSheets: parsed.ignoredSheets,
    warnings: parsed.warnings,
    reportDate: parsed.reportDate
  });

  const latestPayload = {
    uploadId,
    fileName,
    reportDate: parsed.reportDate,
    availableSheets: parsed.availableSheets,
    missingSheets: parsed.missingSheets,
    ignoredSheets: parsed.ignoredSheets,
    warnings: parsed.warnings,
    lobs,
    tls,
    records: parsed.records,
    source: 'SharePoint'
  };
  const saved = await saveLatestUpload(latestPayload);
  await saveTrendsCache({}).catch(() => {});

  const sp = await loadSharePointState();
  const nextImports = [
    { fileName, importedAt: new Date().toISOString(), status: 'Success' },
    ...(sp.imports || [])
  ].slice(0, 20);
  await saveSharePointState({ config: sp.config, imports: nextImports });
  await addNotification({
    type: 'report_uploaded',
    audience: 'ALL',
    title: 'New attendance report imported',
    body: `${fileName} was imported from SharePoint and is ready for TL and WFM review.`,
    actor: 'SharePoint auto-import',
    meta: { uploadId, fileName, reportDate: parsed.reportDate, revision: saved.revision }
  }).catch(() => {});

  return { ...latestPayload, revision: saved.revision, savedAt: saved.savedAt, summary: analysis.summary, imports: nextImports };
}

app.post('/api/sharepoint/import', async (req, res) => {
  const sp = await loadSharePointState();
  const cfg = req.body?.config || sp.config || {};
  try {
    const downloaded = await downloadLatestSharePointFile({
      siteUrl: cfg.siteUrl,
      folderPath: cfg.folderPath,
      filePattern: cfg.filePattern,
      graphToken: cfg.graphToken
    });
    const result = await processSharePointBuffer(downloaded.fileName, downloaded.buffer);
    return res.json({ ok: true, ...result });
  } catch (error) {
    const nextImports = [
      { fileName: cfg.filePattern || 'SharePoint Import', importedAt: new Date().toISOString(), status: 'Failed', error: error.message },
      ...(sp.imports || [])
    ].slice(0, 20);
    await saveSharePointState({ config: sp.config, imports: nextImports }).catch(() => {});
    return res.status(400).json({ error: error.message, imports: nextImports });
  }
});

app.post('/api/sharepoint/webhook-import', async (req, res) => {
  try {
    const { fileName = 'SharePoint_Attendance.xlsx', fileBase64 = '' } = req.body || {};
    if (!fileBase64) {
      return res.status(400).json({ error: 'fileBase64 is required.' });
    }
    const buffer = Buffer.from(fileBase64, 'base64');
    const result = await processSharePointBuffer(fileName, buffer);
    return res.json({ ok: true, fileName: result.fileName, recordsCount: result.records.length });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.get('/api/sharepoint/roster', async (req, res) => {
  try {
    const roster = await loadRosterEmails();
    return res.json({ ok: true, count: Object.keys(roster).length, roster, source: 'cache' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/roster', async (req, res) => {
  try {
    const roster = await loadRosterEmails();
    return res.json({ ok: true, count: Object.keys(roster).length, roster, source: 'cache' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/sharepoint/roster', async (req, res) => {
  try {
    const { siteUrl, listName = 'Samsung Agents Roster', graphToken, roster: manualRoster, auto = false } = req.body || {};
    if (manualRoster && typeof manualRoster === 'object') {
      const existing = await loadRosterEmails();
      const merged = { ...existing };
      for (const [k, v] of Object.entries(manualRoster)) {
        if (k && v && String(v).includes('@')) {
          merged[String(k).trim().toLowerCase()] = String(v).trim();
        }
      }
      await saveRosterEmails(merged);
      return res.json({ ok: true, count: Object.keys(merged).length, roster: merged, source: 'Manual', syncedAt: new Date().toISOString() });
    }

    const sp = await loadSharePointState();
    const token = String(graphToken || sp.config?.graphToken || process.env.MS_GRAPH_TOKEN || '').trim();
    const existing = await loadRosterEmails();

    if (!token) {
      if (auto) {
        return res.json({
          ok: true,
          count: Object.keys(existing).length,
          roster: existing,
          source: 'cache',
          warning: 'No Microsoft Graph token configured. Showing the last saved roster. Add MS_GRAPH_TOKEN on the server to sync live from SharePoint.'
        });
      }
      throw new Error('A Microsoft Graph token is required. Add MS_GRAPH_TOKEN to the server environment or paste one in Integrations → Samsung Agents Roster.');
    }

    // Keep the token in the SharePoint config after the first successful use so
    // roster syncs and workbook imports work without re-entering it.
    if (graphToken) {
      const baseConfig = sp.config || {
        siteUrl: 'https://sitel.sharepoint.com/sites/RomaniaWFME',
        folderPath: '/Samsung/WFM/Attendance WFM',
        filePattern: 'Samsung Attendance *.xlsm',
        checkInterval: 'hourly',
        autoImport: true,
        notifyOnFailure: true
      };
      await saveSharePointState({
        config: {
          ...baseConfig,
          siteUrl: siteUrl || baseConfig.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME',
          graphToken: token,
          connected: true
        },
        imports: sp.imports || []
      }).catch(() => {});
    }

    const result = await fetchRosterEmails({
      siteUrl: siteUrl || sp.config?.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME',
      listName,
      graphToken: token
    });
    const merged = { ...existing, ...result.roster };
    await saveRosterEmails(merged);
    return res.json({
      ok: true,
      count: Object.keys(merged).length,
      roster: merged,
      scanned: result.scanned,
      source: 'SharePoint',
      syncedAt: new Date().toISOString()
    });
  } catch (error) {
    if (req.body?.auto) {
      const existing = await loadRosterEmails().catch(() => ({}));
      return res.json({
        ok: true,
        count: Object.keys(existing).length,
        roster: existing,
        source: 'cache',
        warning: error.message
      });
    }
    return res.status(400).json({ error: error.message });
  }
});

app.get('/api/findings/approvals', async (req, res) => {
  try {
    const approvals = await loadApprovals();
    return res.json({ ok: true, approvals });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/findings/approval', async (req, res) => {
  try {
    const { keys = [], approved = true, by = 'Admin', role = 'WFM', decision } = req.body || {};
    if (!Array.isArray(keys) || !keys.length) {
      return res.status(400).json({ error: 'No approval keys provided.' });
    }
    const finalDecision = decision === 'reject' || decision === 'approve'
      ? decision
      : (approved ? 'approve' : 'reject');
    const isTl = String(role).toUpperCase() === 'TL';
    const approvals = await loadApprovals();
    const at = new Date().toISOString();

    for (const key of keys) {
      const current = approvals[key] || {};
      if (isTl) {
        const next = {
          ...current,
          tlDecision: finalDecision,
          tlBy: by,
          tlAt: at,
          stage: 'wfm_pending',
          approvalStatus: 'Pending WFM',
          approved: false,
          by,
          at
        };
        // A fresh TL decision sends the case back for WFM review.
        delete next.wfmDecision;
        delete next.wfmBy;
        delete next.wfmAt;
        approvals[key] = next;
      } else {
        approvals[key] = {
          ...current,
          wfmDecision: finalDecision,
          wfmBy: by,
          wfmAt: at,
          stage: 'final',
          approvalStatus: finalDecision === 'approve' ? 'Yes' : 'No',
          approved: finalDecision === 'approve',
          by,
          at
        };
      }
    }
    await saveApprovals(approvals);
    const verb = finalDecision === 'approve' ? 'approved' : 'not approved';
    await addNotification({
      type: isTl ? 'approval_tl' : 'approval_wfm',
      audience: isTl ? 'WFM' : 'TL',
      title: `${isTl ? 'TL' : 'WFM'} ${verb} ${keys.length} exception(s)`,
      body: isTl
        ? `${by} submitted the first-stage decision. ${keys.length} exception(s) now need WFM final approval.`
        : `${by} submitted the final decision. ${keys.length} exception(s) were ${verb}.`,
      actor: by,
      meta: { keys: keys.slice(0, 50), decision: finalDecision, role: isTl ? 'TL' : 'WFM', stage: isTl ? 'wfm_pending' : 'final' }
    }).catch(() => {});
    return res.json({ ok: true, approvals, stage: isTl ? 'wfm_pending' : 'final' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

/* ---------- Team chat ---------- */
function chatRole(value) {
  return String(value || 'WFM').toUpperCase() === 'TL' ? 'TL' : 'WFM';
}

app.get('/api/chat/threads', (req, res) => {
  try {
    const user = req.query.user || '';
    const role = chatRole(req.query.role);
    return res.json({ ok: true, threads: chatStore.listThreads(user, role) });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/chat/directory', async (req, res) => {
  try {
    const role = chatRole(req.query.role);
    const user = String(req.query.user || '').trim();
    const isAdmin = String(req.query.admin || '') === '1';
    const users = await loadUsers();
    const roster = await loadRosterEmails().catch(() => ({}));
    const wfmDesk = {
      id: chatStore.WFM_THREAD_ID,
      name: chatStore.WFM_PARTICIPANT,
      role: 'WFM',
      subtitle: 'Shared WFM and Team Leader conversation',
      email: ''
    };
    const teamLeaders = {
      id: chatStore.TEAM_LEADERS_THREAD_ID,
      name: chatStore.TL_PARTICIPANT,
      role: 'WFM',
      subtitle: 'Team Leader group conversation',
      email: ''
    };
    // Team Leaders see the WFM Desk. WFM users see the Team Leaders chat.
    // Admins get both entry points to the shared conversation.
    const contacts = role === 'TL'
      ? [wfmDesk]
      : (isAdmin ? [wfmDesk, teamLeaders] : [teamLeaders]);

    if (role === 'WFM') {
      for (const account of users) {
        if (account.active === false) continue;
        const name = String(account.displayName || account.username || '').trim();
        if (!name || name.toLowerCase() === user.toLowerCase()) continue;
        contacts.push({
          id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name,
          role: chatRole(account.role),
          subtitle: `${chatRole(account.role)} · @${account.username || name}`,
          email: roster[name.toLowerCase()] || ''
        });
      }
    }

    return res.json({ ok: true, contacts });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/chat/messages', (req, res) => {
  try {
    const { threadId, user = '', role = 'WFM' } = req.query;
    if (!threadId) return res.status(400).json({ error: 'threadId is required.' });
    const thread = chatStore.getThread(threadId);
    if (!thread) return res.status(404).json({ error: 'Conversation not found.' });
    if (!chatStore.canAccessThread(thread, role)) {
      return res.status(403).json({ error: 'You do not have access to this conversation.' });
    }
    chatStore.markRead(threadId, user, role);
    return res.json({ ok: true, thread, messages: chatStore.getMessages(threadId, user, role) });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/chat/thread', (req, res) => {
  try {
    const body = req.body || {};
    const requesterRole = chatRole(body.createdByRole || body.role);
    if (requesterRole === 'TL') {
      const thread = chatStore.ensureThread({
        id: chatStore.WFM_THREAD_ID,
        name: chatStore.WFM_PARTICIPANT,
        subtitle: 'WFM team conversation',
        role: 'WFM',
        participants: [chatStore.WFM_PARTICIPANT, chatStore.TL_PARTICIPANT]
      });
      return res.json({ ok: true, thread });
    }
    const name = String(body.name || body.id || '').trim();
    if (!name) return res.status(400).json({ error: 'A conversation name is required.' });
    const targetRole = chatRole(body.targetRole || body.role);
    const thread = chatStore.ensureThread({
      id: body.id || name,
      name,
      subtitle: body.subtitle || (targetRole === 'WFM' ? 'WFM team member' : 'Team Leader'),
      role: targetRole,
      participants: [name, chatStore.WFM_PARTICIPANT],
      createdBy: body.createdBy || '',
      createdByRole: 'WFM'
    });
    return res.json({ ok: true, thread });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/chat/message', (req, res) => {
  try {
    const message = chatStore.addMessage(req.body || {});
    return res.json({ ok: true, message });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post('/api/chat/read', (req, res) => {
  try {
    const { threadId, user = '', role = 'WFM' } = req.body || {};
    chatStore.markRead(threadId, user, role);
    return res.json({ ok: true, unread: chatStore.unreadCount(user, role) });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/chat/updates', (req, res) => {
  try {
    const { user = '', since = '', role = 'WFM' } = req.query;
    const result = chatStore.updatesSince(user, role, since);
    return res.json({ ok: true, messages: result.messages, threads: result.threads, unread: chatStore.unreadCount(user, role) });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

/* ---------- Cross-user notifications ---------- */
app.get('/api/notifications', async (req, res) => {
  try {
    const { role = 'WFM', user = '', since = '', limit = 40 } = req.query;
    const notifications = await listNotifications({ role, user, since, limit });
    return res.json({ ok: true, notifications });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/notifications/read', async (req, res) => {
  try {
    const { ids = [], user = '' } = req.body || {};
    await markRead({ ids, user });
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

/* ---------- Reports ---------- */
function findingKeyOf(finding) {
  return `${finding.sheet}::${finding.row}::${finding.category}`;
}

function sheetFromRows(name, rows) {
  return { name, rows };
}

function buildReportSheets(reportType, context) {
  const { records = [], fileName = '', reportDate = '', approvals = {}, roster = {} } = context;
  const analysis = records.length ? analyzeAttendance(records, [], []) : null;
  const findings = analysis?.findings || [];

  if (reportType === 'template') {
    const header = [
      'Subsidiary', 'LOB', 'HR ID', 'Team Leader', 'Agent Name', 'Agent ID', 'Sprinklr User', 'Status',
      'Actual (h)', 'Schedule (h)', 'VS (h)', 'Log IN Actual', 'Log IN Schedule', 'Log IN Diff (min)',
      'Log OUT Actual', 'Log OUT Schedule', 'Log OUT Diff (min)', 'Approved Log IN?', 'Approved Log OUT?',
      'Comments', 'WFM Comments'
    ];
    return [sheetFromRows('Template', [
      header.reduce((row, key) => ({ ...row, [key]: key }), {}),
      {
        Subsidiary: 'Samsung', LOB: 'Samsung Voice', 'HR ID': 'H1001', 'Team Leader': 'Elena Popescu',
        'Agent Name': 'Sample Agent', 'Agent ID': 'A1001', 'Sprinklr User': 'sample.agent', Status: 'Active',
        'Actual (h)': 7.5, 'Schedule (h)': 8, 'VS (h)': -0.5, 'Log IN Actual': '09:12', 'Log IN Schedule': '09:00',
        'Log IN Diff (min)': 12, 'Log OUT Actual': '20:00', 'Log OUT Schedule': '20:00', 'Log OUT Diff (min)': 0,
        'Approved Log IN?': 'No', 'Approved Log OUT?': 'Yes', Comments: 'Traffic delay', 'WFM Comments': 'Pending TL review'
      },
      {
        Subsidiary: 'Samsung', LOB: 'Samsung Digital', 'HR ID': 'H1002', 'Team Leader': 'Marcus Vance',
        'Agent Name': 'Second Agent', 'Agent ID': 'A1002', 'Sprinklr User': 'second.agent', Status: 'Active',
        'Actual (h)': 8.4, 'Schedule (h)': 8, 'VS (h)': 0.4, 'Log IN Actual': '09:00', 'Log IN Schedule': '09:00',
        'Log IN Diff (min)': 0, 'Log OUT Actual': '20:24', 'Log OUT Schedule': '20:00', 'Log OUT Diff (min)': 24,
        'Approved Log IN?': 'Yes', 'Approved Log OUT?': 'Yes', Comments: 'Handled escalation', 'WFM Comments': 'Approved OT'
      }
    ])];
  }

  if (reportType === 'roster') {
    const rows = Object.entries(roster).map(([name, email]) => ({ 'Agent Name': name, Email: email }));
    return [sheetFromRows('Roster', rows)];
  }

  if (!analysis) {
    throw new Error('Upload an attendance workbook before generating this report.');
  }

  if (reportType === 'exceptions') {
    const rows = findings.map((f) => {
      const ov = approvals[findingKeyOf(f)] || {};
      return {
        'Report Date': reportDate || '',
        'Source File': fileName || '',
        'Agent Name': f.agentName,
        'Agent ID': f.agentId,
        'HR ID': f.hrId,
        LOB: f.lob,
        'Team Leader': f.tl,
        Issue: f.issue,
        Category: f.category,
        Scheduled: f.scheduled,
        Actual: f.actual,
        Variance: f.diffDisplay,
        Severity: f.severity,
        'Approval Status': ov.approvalStatus || f.approvalStatus,
        'Approval Stage': ov.stage || '',
        'TL Decision': ov.tlDecision || '',
        'WFM Decision': ov.wfmDecision || '',
        Comments: f.comments,
        'WFM Comments': f.wfmComments,
        'Recommended Action': f.action
      };
    });
    return [sheetFromRows('Exceptions', rows)];
  }

  if (reportType === 'daily') {
    const summary = analysis.summary || {};
    const lobRows = (summary.byLob || []).map((r) => ({
      Group: 'LOB', Name: r.lob, Agents: r.agents, Exceptions: r.exceptions,
      Approved: r.approvedExceptions, Pending: r.pendingReview, 'Late IN': r.lateIn,
      'Early OUT': r.earlyOut, Overtime: r.overtime, 'Staffed Var.': r.staffedVariance,
      Breaks: r.lateBreaks || 0, Outage: r.outage || 0
    }));
    const tlRows = (summary.byTl || []).map((r) => ({
      Group: 'Team Leader', Name: r.tl, Agents: r.agents, Exceptions: r.exceptions,
      Approved: r.approvedExceptions, Pending: r.pendingReview, 'Late IN': r.lateIn,
      'Early OUT': r.earlyOut, Overtime: r.overtime, 'Staffed Var.': r.staffedVariance,
      Breaks: r.lateBreaks || 0, Outage: r.outage || 0
    }));
    return [
      sheetFromRows('Daily Summary', [...lobRows, ...tlRows]),
      sheetFromRows('LOB Totals', lobRows),
      sheetFromRows('TL Totals', tlRows)
    ];
  }

  if (reportType === 'agent-risk') {
    const map = new Map();
    for (const f of findings) {
      const key = f.agentName || 'Unknown';
      if (!map.has(key)) {
        map.set(key, { agent: key, id: f.agentId, lob: f.lob, tl: f.tl, lateIn: 0, earlyOut: 0, overtime: 0, breaks: 0, outage: 0, total: 0, minutes: 0 });
      }
      const row = map.get(key);
      row.total += 1;
      row.minutes += Math.abs(f.diffMinutes || 0);
      if (['late_in', 'early_in'].includes(f.category)) row.lateIn += 1;
      else if (['early_out', 'early_out_extra'].includes(f.category)) row.earlyOut += 1;
      else if (f.category === 'overtime') row.overtime += 1;
      else if (f.category === 'late_breaks') row.breaks += 1;
      else if (String(f.category).startsWith('outage')) row.outage += 1;
    }
    const rows = [...map.values()]
      .map((r) => ({ ...r, score: r.lateIn * 3 + r.earlyOut * 2 + r.outage * 3 + r.breaks * 1.5 + r.overtime * 0.5 }))
      .sort((a, b) => b.score - a.score)
      .map((r) => ({
        Agent: r.agent, 'Agent ID': r.id, LOB: r.lob, 'Team Leader': r.tl,
        'Late IN': r.lateIn, 'Early OUT': r.earlyOut, Overtime: r.overtime,
        Breaks: r.breaks, Outage: r.outage, 'Total Findings': r.total,
        'Total Variance (min)': Math.round(r.minutes), 'Risk Score': Math.round(r.score * 10) / 10,
        'Recommended Action': r.lateIn >= 3 ? 'Formal lateness conversation' : r.outage >= 1 ? 'Verify outage tickets' : r.breaks >= 2 ? 'Review break compliance' : 'Coach and monitor'
      }));
    return [sheetFromRows('Agent Risk', rows)];
  }

  if (reportType === 'approval-audit') {
    const rows = Object.entries(approvals).map(([key, ov]) => {
      const [sheet, row, category] = String(key).split('::');
      return {
        'Finding Key': key, Sheet: sheet, Row: row, Category: category,
        'TL Decision': ov.tlDecision || '—', 'TL By': ov.tlBy || '—', 'TL At': ov.tlAt || '—',
        'WFM Decision': ov.wfmDecision || '—', 'WFM By': ov.wfmBy || '—', 'WFM At': ov.wfmAt || '—',
        'Final Status': ov.approvalStatus || (ov.approved ? 'Yes' : 'No'),
        Stage: ov.stage || 'final'
      };
    });
    return [sheetFromRows('Approval Audit', rows)];
  }

  throw new Error('Unknown report type.');
}

app.post('/api/reports', async (req, res) => {
  try {
    const {
      reportType = 'exceptions', format = 'xlsx', uploadId, records: bodyRecords,
      fileName = '', reportDate = ''
    } = req.body || {};
    const session = resolveSessionData(req.body || {}) || await loadLatestUpload() || {};
    const records = Array.isArray(bodyRecords) && bodyRecords.length ? bodyRecords : (session.records || []);
    const context = {
      records,
      fileName: fileName || session.fileName || '',
      reportDate: reportDate || session.reportDate || '',
      approvals: await loadApprovals(),
      roster: await loadRosterEmails()
    };
    const sheets = buildReportSheets(reportType, context);

    if (format === 'csv') {
      const first = sheets[0];
      const worksheet = XLSX.utils.json_to_sheet(first.rows.length ? first.rows : [{ Message: 'No rows' }]);
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      const name = `samsung-${reportType}-${(context.reportDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z-]+/g, '-')}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(csv);
    }

    const workbook = XLSX.utils.book_new();
    for (const sheet of sheets) {
      const worksheet = XLSX.utils.json_to_sheet(sheet.rows.length ? sheet.rows : [{ Message: 'No rows' }]);
      const safeName = String(sheet.name).slice(0, 31);
      XLSX.utils.book_append_sheet(workbook, worksheet, safeName);
    }
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const name = `samsung-${reportType}-${(context.reportDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z-]+/g, '-')}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return res.send(buffer);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

/* ---------- Trends ---------- */
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseMonthKey(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})$/);
  if (match) return { year: Number(match[1]), month: Number(match[2]) };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function monthSequence(endKey, count) {
  const { year, month } = parseMonthKey(endKey);
  const list = [];
  const total = Math.max(1, Math.min(24, Number(count) || 6));
  for (let offset = total - 1; offset >= 0; offset -= 1) {
    const date = new Date(year, month - 1 - offset, 1);
    list.push({
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
      label: `${MONTH_NAMES[date.getMonth()]} ${String(date.getFullYear()).slice(2)}`
    });
  }
  return list;
}

function attendanceRoot(rootFolder) {
  let root = String(rootFolder || '/Samsung/WFM/Attendance WFM').trim();
  root = root
    .replace(/\/+$/, '')
    .replace(/\/\d{4}\/\d{1,2}\s+[A-Za-z]{3,9}$/i, '')
    .replace(/\/\d{4}$/i, '');
  return root || '/';
}

function monthFolderCandidates(rootFolder, year, month) {
  const root = attendanceRoot(rootFolder);
  const mm = String(month).padStart(2, '0');
  const mon = MONTH_NAMES[month - 1];
  return [...new Set([
    `${root}/${year}/${mm} ${mon}`,
    `${root}/${year}/${month} ${mon}`,
    `${root}/${year}/${mon}`,
    `${root}/${year}/${mm}-${mon}`,
    `${root}/${year}/${mon} ${year}`
  ])];
}

function folderMatchesMonth(folderPath, month) {
  const normalized = String(folderPath || '').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const mm = String(month).padStart(2, '0');
  const mon = MONTH_NAMES[month - 1].toLowerCase();
  return normalized.includes(`${mm} ${mon}`)
    || normalized.includes(`${month} ${mon}`)
    || new RegExp(`/${mm}(?:/|$)`).test(normalized);
}

function emptyTrendRow() {
  return {
    agents: 0,
    exceptions: 0,
    lateIn: 0,
    earlyOut: 0,
    overtime: 0,
    staffedVariance: 0,
    lateBreaks: 0,
    outage: 0,
    approvedExceptions: 0,
    pendingReview: 0
  };
}

function mergeTrendRow(total, row) {
  if (!row) return total;
  total.agents = Math.max(total.agents, Number(row.agents || 0));
  for (const key of ['exceptions', 'lateIn', 'earlyOut', 'overtime', 'staffedVariance', 'lateBreaks', 'outage', 'approvedExceptions', 'pendingReview']) {
    total[key] += Number(row[key] || 0);
  }
  return total;
}

async function collectMonthFiles({ siteUrl, rootFolder, year, month, filePattern, token, yearScanCache }) {
  for (const candidate of monthFolderCandidates(rootFolder, year, month)) {
    try {
      const listing = await listAllMatchingSharePointFiles({
        siteUrl,
        folderPath: candidate,
        filePattern,
        graphToken: token,
        maxFiles: 45
      });
      if (listing.files.length) return listing.files;
    } catch (error) { /* try the next naming convention */ }
  }

  // Fall back to a recursive scan of the year folder, then filter by the month
  // in each file's folder path. This catches month folders with custom names.
  const yearRoot = `${attendanceRoot(rootFolder)}/${year}`;
  if (!yearScanCache[yearRoot]) {
    try {
      yearScanCache[yearRoot] = await listAllMatchingSharePointFiles({
        siteUrl,
        folderPath: yearRoot,
        filePattern,
        graphToken: token,
        maxFiles: 400
      });
    } catch (error) {
      yearScanCache[yearRoot] = { files: [] };
    }
  }
  return (yearScanCache[yearRoot].files || []).filter((file) => folderMatchesMonth(file.folderPath, month));
}

function pickLobRow(analysis, lob) {
  const rows = analysis?.summary?.byLob || [];
  if (!lob) {
    return rows.reduce((acc, row) => ({
      agents: acc.agents + (row.agents || 0),
      exceptions: acc.exceptions + (row.exceptions || 0),
      lateIn: acc.lateIn + (row.lateIn || 0),
      earlyOut: acc.earlyOut + (row.earlyOut || 0),
      overtime: acc.overtime + (row.overtime || 0),
      staffedVariance: acc.staffedVariance + (row.staffedVariance || 0),
      lateBreaks: acc.lateBreaks + (row.lateBreaks || 0),
      outage: acc.outage + (row.outage || 0),
      approvedExceptions: acc.approvedExceptions + (row.approvedExceptions || 0),
      pendingReview: acc.pendingReview + (row.pendingReview || 0)
    }), { agents: 0, exceptions: 0, lateIn: 0, earlyOut: 0, overtime: 0, staffedVariance: 0, lateBreaks: 0, outage: 0, approvedExceptions: 0, pendingReview: 0 });
  }
  const wanted = String(lob).toLowerCase();
  return rows.find((row) => String(row.lob || '').toLowerCase() === wanted)
    || rows.find((row) => String(row.lob || '').toLowerCase().includes(wanted))
    || null;
}

app.post('/api/trends', async (req, res) => {
  try {
    const { lob = '', month = '', range = 6, year = '' } = req.body || {};
    const endMonth = month || (year ? `${year}-12` : '');
    const months = monthSequence(endMonth, range);
    const sp = await loadSharePointState();
    const token = String(process.env.MS_GRAPH_TOKEN || sp.config?.graphToken || '').trim();
    const siteUrl = sp.config?.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME';
    const rootFolder = attendanceRoot(sp.config?.folderPath || '/Samsung/WFM/Attendance WFM');
    const filePattern = sp.config?.filePattern || 'Samsung Attendance *.xlsm';

    if (token) {
      const series = [];
      const errors = [];
      const warnings = [];
      const yearScanCache = {};
      const cache = await loadTrendsCache();
      const cacheTtl = 10 * 60 * 1000;
      let sourceFiles = 0;
      let cachedMonths = 0;

      for (const item of months) {
        const cacheKey = `${siteUrl}|${rootFolder}|${lob}|${item.key}|${filePattern}`;
        const cached = cache[cacheKey];
        if (cached && Date.now() - Number(cached.at || 0) < cacheTtl && cached.row) {
          series.push({ ...item, ...cached.row, files: cached.files || 0, fileNames: cached.fileNames || [], source: 'sharepoint', cached: true });
          sourceFiles += Number(cached.files || 0);
          cachedMonths += 1;
          continue;
        }

        try {
          const files = await collectMonthFiles({
            siteUrl,
            rootFolder,
            year: item.year,
            month: item.month,
            filePattern,
            token,
            yearScanCache
          });

          if (!files.length) {
            series.push({ ...item, ...emptyTrendRow(), files: 0, source: 'sharepoint', missing: true });
            errors.push(`${item.label}: no attendance files found`);
            continue;
          }

          const total = emptyTrendRow();
          const fileNames = [];
          let readable = 0;
          for (const file of files) {
            try {
              const buffer = await downloadSharePointFile({ siteUrl, latest: file, graphToken: token });
              const parsed = parseWorkbook(buffer);
              const analysis = analyzeAttendance(parsed.records, [], []);
              mergeTrendRow(total, pickLobRow(analysis, lob));
              fileNames.push(file.name);
              readable += 1;
            } catch (error) {
              warnings.push(`${item.label} · ${file.name}: ${error.message}`);
            }
          }

          if (!readable) {
            series.push({ ...item, ...emptyTrendRow(), files: 0, source: 'sharepoint', missing: true });
            errors.push(`${item.label}: files were found but none could be read`);
            continue;
          }

          series.push({
            ...item,
            ...total,
            files: readable,
            fileNames: fileNames.slice(0, 20),
            source: 'sharepoint'
          });
          sourceFiles += readable;
          cache[cacheKey] = {
            at: Date.now(),
            row: total,
            files: readable,
            fileNames: fileNames.slice(0, 20)
          };
        } catch (error) {
          series.push({ ...item, ...emptyTrendRow(), files: 0, source: 'sharepoint', missing: true });
          errors.push(`${item.label}: ${error.message}`);
        }
      }

      await saveTrendsCache(cache).catch(() => {});
      const loadedMonths = series.filter((item) => !item.missing).length;
      if (loadedMonths) {
        const bits = [`${loadedMonths} month(s)`, `${sourceFiles} attendance file(s)`];
        if (cachedMonths) bits.push(`${cachedMonths} cached`);
        if (warnings.length) bits.push(`${warnings.length} file warning(s)`);
        return res.json({
          ok: true,
          source: 'sharepoint',
          lob,
          months: series,
          warning: errors.length ? `${errors.length} month(s) have no readable attendance data. ${bits.join(' · ')}.` : `Loaded ${bits.join(' · ')}.`,
          coverage: { loadedMonths, requestedMonths: months.length, sourceFiles, cachedMonths, errors: errors.slice(0, 12) }
        });
      }
      // Fall through to the current workbook when SharePoint has no readable data.
    }

    const session = resolveSessionData(req.body || {}) || await loadLatestUpload();
    if (!session || !Array.isArray(session.records) || !session.records.length) {
      return res.status(400).json({
        error: token
          ? 'No attendance workbooks could be read from the selected SharePoint months. Check the folder pattern and file permissions.'
          : 'Connect SharePoint with a Microsoft Graph token, or upload a workbook to chart the current period.'
      });
    }
    const analysis = analyzeAttendance(session.records, [], []);
    const row = pickLobRow(analysis, lob);
    const reportDate = session.reportDate || '';
    const dateMatch = String(reportDate).match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
    const current = dateMatch
      ? { year: Number(dateMatch[3]), month: Number(dateMatch[2]), key: `${dateMatch[3]}-${String(dateMatch[2]).padStart(2, '0')}`, label: `${MONTH_NAMES[Number(dateMatch[2]) - 1]} ${dateMatch[3].slice(2)}` }
      : months[months.length - 1];

    return res.json({
      ok: true,
      source: 'workbook',
      lob,
      months: [{
        ...current,
        ...(row || emptyTrendRow()),
        file: session.fileName || 'Current workbook',
        files: 1,
        fileNames: [session.fileName || 'Current workbook'],
        source: 'workbook'
      }],
      warning: token
        ? 'SharePoint months were not readable, so this chart uses the workbook loaded in the dashboard.'
        : 'No Microsoft Graph token configured. This chart uses the workbook loaded in the dashboard; add MS_GRAPH_TOKEN to pull monthly history from SharePoint.'
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/sample', (req, res) => {
  try {
    const wb = XLSX.utils.book_new();
    const header1 = Array(21).fill(null);
    header1[8] = 'Staffed Time (hours)';
    header1[11] = 'Log IN time';
    header1[14] = 'Log OUT Time';

    const header2 = [
      'Subsidiary', 'LOB', 'HR ID', 'Team Leader', 'Agent Name', 'Agent ID',
      'Sprinklr User', 'Status', 'Actual', 'Schedule', 'VS',
      'Actual', 'Schedule', 'diff (min)', 'Actual', 'Schedule', 'diff (min)',
      'Approved Log IN?', 'Approved Log OUT?', 'Comments', 'WFM Comments'
    ];

    const t = (h, m) => (h * 60 + m) / 1440;
    const voiceRows = [
      header1,
      header2,
      ['SEI', 'SEI - HHP', 'H101', 'Elena Popescu', 'Barbu, Oana Diana', 'A101', 'oana.barbu', 'Active', 7.6, 8, -0.4, t(9, 0), t(9, 0), 0, t(19, 36), t(20, 0), -24, '', 'Yes', 'Medical appointment', 'Verified by WFM'],
      ['SEI', 'SEI - HHP', 'H102', 'Elena Popescu', 'Ionescu, Andrei', 'A102', 'andrei.i', 'Active', 8.4, 8, 0.4, t(9, 0), t(9, 0), 0, t(20, 24), t(20, 0), 24, '', 'Yes', 'Handled escalation call', 'Approved OT'],
      ['SEI', 'SEI - Digital', 'H103', 'Marcus Vance', 'Dumitru, Sofia', 'A103', 'sofia.d', 'Active', 8, 8, 0, t(9, 18), t(9, 0), 18, t(20, 0), t(20, 0), 0, 'No', '', 'Traffic delay', 'Pending TL confirmation'],
      ['SEI', 'SEI - Digital', 'H104', 'Marcus Vance', 'Georgescu, Vlad', 'A104', 'vlad.g', 'Active', 7.8, 8, -0.2, t(9, 0), t(9, 0), 0, t(19, 45), t(20, 0), -15, '', 'No', '', 'Unapproved early logout']
    ];

    const wsVoice = XLSX.utils.aoa_to_sheet(voiceRows);
    wsVoice['!merges'] = [
      { s: { r: 0, c: 8 }, e: { r: 0, c: 10 } },
      { s: { r: 0, c: 11 }, e: { r: 0, c: 13 } },
      { s: { r: 0, c: 14 }, e: { r: 0, c: 16 } }
    ];
    XLSX.utils.book_append_sheet(wb, wsVoice, 'SEI Voice');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="sample-attendance-2026-12-04.xlsx"');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File is too large. Maximum size is 25 MB.' });
    }

    return res.status(400).json({ error: err.message });
  }

  if (err.message) {
    return res.status(400).json({ error: err.message });
  }

  return res.status(500).json({ error: 'Unexpected server error.' });
});

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Samsung Attendance Analysis Bot running on port ${PORT}`);
  });
}

module.exports = app;