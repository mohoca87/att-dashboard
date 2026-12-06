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
  saveRosterEmails
} = require('./services/cloudStore');
const {
  testSharePointConnection,
  downloadLatestSharePointFile,
  fetchRosterEmails
} = require('./services/sharepointConnector');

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
  res.json({ status: 'ok', time: new Date().toISOString() });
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
      records: parsed.records
    };

    const saveResult = await saveLatestUpload(latestPayload);

    return res.json({
      ...latestPayload,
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
      records
    });
    return res.json({ ok: true, cloudSaved: Boolean(saveResult?.savedToGitHub) });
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

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(findingRows), 'Findings');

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
      graphToken: String(incoming.graphToken || '').trim(),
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
    records: parsed.records
  };
  await saveLatestUpload(latestPayload);

  const sp = await loadSharePointState();
  const nextImports = [
    { fileName, importedAt: new Date().toISOString(), status: 'Success' },
    ...(sp.imports || [])
  ].slice(0, 20);
  await saveSharePointState({ config: sp.config, imports: nextImports });

  return { ...latestPayload, summary: analysis.summary, imports: nextImports };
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
    return res.json({ ok: true, count: Object.keys(roster).length, roster });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/sharepoint/roster', async (req, res) => {
  try {
    const { siteUrl, listName = 'Samsung Agents Roster', graphToken, roster: manualRoster } = req.body || {};
    if (manualRoster && typeof manualRoster === 'object') {
      const existing = await loadRosterEmails();
      const merged = { ...existing };
      for (const [k, v] of Object.entries(manualRoster)) {
        if (k && v && String(v).includes('@')) {
          merged[String(k).trim().toLowerCase()] = String(v).trim();
        }
      }
      await saveRosterEmails(merged);
      return res.json({ ok: true, count: Object.keys(merged).length, roster: merged });
    }

    const sp = await loadSharePointState();
    const result = await fetchRosterEmails({
      siteUrl: siteUrl || sp.config?.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME',
      listName,
      graphToken: graphToken || sp.config?.graphToken || ''
    });
    const existing = await loadRosterEmails();
    const merged = { ...existing, ...result.roster };
    await saveRosterEmails(merged);
    return res.json({ ok: true, count: Object.keys(merged).length, roster: merged });
  } catch (error) {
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
    const { keys = [], approved = true, by = 'Admin' } = req.body || {};
    if (!Array.isArray(keys) || !keys.length) {
      return res.status(400).json({ error: 'No finding keys provided.' });
    }
    const approvals = await loadApprovals();
    const at = new Date().toISOString();
    for (const key of keys) {
      approvals[key] = {
        approved: Boolean(approved),
        approvalStatus: approved ? 'Yes' : 'No',
        by,
        at
      };
    }
    await saveApprovals(approvals);
    return res.json({ ok: true, approvals });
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
    console.log(`SEI Attendance Analysis Bot running on port ${PORT}`);
  });
}

module.exports = app;