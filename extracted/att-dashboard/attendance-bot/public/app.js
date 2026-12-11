const state = {
  currentUser: null,
  uploadId: null,
  rosterEmails: {},
  approvals: {},
  fileName: '',
  reportDate: '',
  records: [],
  lobs: [],
  selectedLobs: [],
  tls: [],
  selectedTls: [],
  analysis: null,
  activeTab: 'pending',
  viewMode: 'table',
  page: 1,
  pageSize: 10,
  selectedRowIds: new Set(),
  spotlightId: null,
  activityLog: [],
  selectedCategories: [],
  dismissedCardIds: new Set(),
  chatContext: { agentName: null },
  cardIndex: new Map(),
  breakdownMode: 'lob',
  tableSort: { key: 'name', dir: 'asc' },
  findingsSort: 'default',
  quickSearch: '',
  groupByAgent: false,
  copyFormat: 'text',
  currentFileKey: null,
  latestRevision: null,
  serverNotifications: [],
  seenNotificationIds: new Set(),
  notificationTimer: null,
  workbookTimer: null
};

function $(selector) { return document.querySelector(selector); }

function icon(name, cls = '') {
  return `<svg class="ico${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

/* ---------- Theme ---------- */
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('sei-attendance-theme', theme);
  const button = $('#theme-toggle');
  if (button) button.innerHTML = theme === 'dark' ? `<span class="icon">${icon('sun')}</span> Light Mode` : `<span class="icon">${icon('moon')}</span> Dark Mode`;
}

function initTheme() {
  const savedTheme = localStorage.getItem('sei-attendance-theme') || 'light';
  setTheme(savedTheme);
  $('#theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    setTheme(current === 'dark' ? 'light' : 'dark');
  });
}

/* ---------- Notifications & Upload Details (Bell Modal) ---------- */
/* ---------- Approval notifications ---------- */
function loadApprovalNotifications() {
  try {
    const list = JSON.parse(localStorage.getItem('samsung-approval-notifications') || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}

function saveApprovalNotifications(list) {
  try { localStorage.setItem('samsung-approval-notifications', JSON.stringify(list.slice(0, 40))); } catch (e) { /* ignore */ }
}

function renderApprovalNotifications() {
  const container = $('#approval-notifications');
  if (!container) return;
  const list = loadApprovalNotifications();
  if (!list.length) {
    container.innerHTML = '<div class="activity-item"><span class="muted">No approval notifications yet.</span></div>';
    return;
  }
  container.innerHTML = list.map((n) => `
    <div class="activity-item notif-approval-item">
      <div>
        <div style="font-weight:600;">${escapeHtml(n.title)}</div>
        <div class="muted" style="font-size:11px;">${escapeHtml(n.body)}</div>
      </div>
      <span class="muted" style="font-size:10.5px;white-space:nowrap;">${n.at ? new Date(n.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span>
    </div>`).join('');
}

function pushApprovalNotification({ title, body, status = 'info' }) {
  const list = loadApprovalNotifications();
  list.unshift({ title, body, status, at: new Date().toISOString() });
  saveApprovalNotifications(list);
  renderApprovalNotifications();
  const bellCount = $('#warnings-count');
  if (bellCount) {
    const current = Number(bellCount.dataset.count || 0);
    bellCount.dataset.count = String(current + 1);
    bellCount.textContent = String(current + 1);
    bellCount.classList.remove('hidden');
  }
}

function notificationRole() {
  return String(state.currentUser?.role || 'WFM').toUpperCase() === 'TL' ? 'TL' : 'WFM';
}

function notificationUser() {
  return state.currentUser?.displayName || state.currentUser?.username || 'Admin';
}

function renderServerNotifications() {
  const container = $('#server-notifications');
  if (!container) return;
  const list = state.serverNotifications || [];
  if (!list.length) {
    container.innerHTML = '<div class="activity-item"><span class="muted">No team notifications yet.</span></div>';
    return;
  }
  container.innerHTML = list.map((notification) => `
    <div class="activity-item notif-server-item ${notification.read ? '' : 'unread'}" data-id="${escapeHtml(notification.id)}">
      <span class="notif-type-dot ${escapeHtml(notification.type || 'info')}"></span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:600;">${escapeHtml(notification.title)}</div>
        <div class="muted" style="font-size:11px;">${escapeHtml(notification.body)}</div>
      </div>
      <span class="muted" style="font-size:10.5px;white-space:nowrap;">${notification.at ? new Date(notification.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>
    </div>`).join('');
}

function updateBellCount() {
  const bell = $('#warnings-count');
  if (!bell) return;
  const unread = (state.serverNotifications || []).filter((notification) => !notification.read).length;
  bell.textContent = String(unread);
  bell.classList.toggle('hidden', unread === 0);
  bell.dataset.count = String(unread);
}

async function loadServerNotifications({ quiet = true } = {}) {
  try {
    const data = await apiFetch(`/api/notifications?role=${encodeURIComponent(notificationRole())}&user=${encodeURIComponent(notificationUser())}&limit=60`);
    const notifications = Array.isArray(data.notifications) ? data.notifications : [];
    if (!quiet) {
      for (const notification of notifications) {
        if (notification.read || state.seenNotificationIds.has(notification.id)) continue;
        state.seenNotificationIds.add(notification.id);
        if (window.Enterprise) window.Enterprise.toast(notification.title, notification.type === 'report_uploaded' ? 'success' : 'info');
      }
    } else {
      notifications.forEach((notification) => state.seenNotificationIds.add(notification.id));
    }
    state.serverNotifications = notifications;
    renderServerNotifications();
    updateBellCount();
  } catch (error) { /* keep the last known list */ }
}

async function markServerNotificationsRead() {
  const unreadIds = (state.serverNotifications || []).filter((notification) => !notification.read).map((notification) => notification.id);
  if (!unreadIds.length) return;
  state.serverNotifications = state.serverNotifications.map((notification) => ({ ...notification, read: true }));
  renderServerNotifications();
  updateBellCount();
  await apiFetch('/api/notifications/read', {
    method: 'POST',
    body: JSON.stringify({ ids: unreadIds, user: notificationUser() })
  }).catch(() => {});
}

function startServerNotificationPolling() {
  if (state.notificationTimer) clearInterval(state.notificationTimer);
  loadServerNotifications({ quiet: true });
  state.notificationTimer = setInterval(() => loadServerNotifications({ quiet: false }), 12000);
}

function updateNotifReadUI(warningsCount = null) {  const isRead = localStorage.getItem('sei-notif-read') === 'true';
  const badge = $('#notif-read-badge');
  const btn = $('#notif-mark-read-btn');
  const bellCount = $('#warnings-count');

  if (badge) {
    badge.textContent = isRead ? 'Read' : 'Unread';
    badge.className = `badge ${isRead ? 'bg-green' : 'bg-orange'}`;
  }
  if (btn) {
    btn.innerHTML = isRead ? `${icon('refresh')} Mark as Unread` : `${icon('check')} Mark as Read`;
  }
  if (bellCount) {
    if (warningsCount !== null) bellCount.dataset.count = String(warningsCount);
    const total = Number(bellCount.dataset.count || 0);
    bellCount.textContent = String(total);
    bellCount.classList.toggle('hidden', isRead || total === 0);
  }
}

function setUploadStatus(text) {
  if (state.currentUser) return;
  const status = $('#file-status');
  if (status) status.textContent = text;
  localStorage.setItem('sei-notif-read', 'false');
  updateNotifReadUI();
}

function renderWarnings(warnings = []) {
  const container = $('#warnings');
  if (!container) return;
  if (state.currentUser) {
    $('#warnings-bell-btn')?.classList.add('hidden');
    return;
  }
  localStorage.setItem('sei-notif-read', 'false');
  updateNotifReadUI(warnings.length);
  if (!warnings.length) {
    container.innerHTML = '<div class="muted" style="font-size:12px;">No warnings for this upload.</div>';
    return;
  }
  container.innerHTML = warnings.map(w => `<div class="warning-item">${escapeHtml(w)}</div>`).join('');
}

/* ---------- Report Date Helper ---------- */
function getReportDate(fileName, fileObj) {
  if (!fileName) return '—';
  const regex = /(\d{1,4}[.\-/]\d{1,2}[.\-/]\d{1,4})/;
  const match = fileName.match(regex);
  if (match) return match[1];
  if (fileObj) {
    const lastMod = fileObj.lastModifiedDate || new Date(fileObj.lastModified);
    if (lastMod) return lastMod.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return '—';
}

/* ---------- LOB Controls ---------- */
function renderLobs() {
  const container = $('#lob-list');
  container.innerHTML = '';
  const allLabel = document.createElement('label');
  allLabel.className = 'lob-item';
  const allCheckbox = document.createElement('input');
  allCheckbox.type = 'checkbox';
  allCheckbox.checked = state.selectedLobs.length === 0;
  allCheckbox.addEventListener('change', () => {
    state.selectedLobs = [];
    renderLobs();
    analyzeWorkbook();
  });
  allLabel.appendChild(allCheckbox);
  allLabel.appendChild(document.createTextNode('All LOBs'));
  container.appendChild(allLabel);

  for (const lob of state.lobs) {
    const label = document.createElement('label');
    label.className = 'lob-item';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.selectedLobs.includes(lob);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) { if (!state.selectedLobs.includes(lob)) state.selectedLobs.push(lob); }
      else { state.selectedLobs = state.selectedLobs.filter(i => i !== lob); }
      renderLobs();
      analyzeWorkbook();
    });
    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(lob));
    container.appendChild(label);
  }
  if ($('#sidebar-lob-label')) {
    $('#sidebar-lob-label').textContent = state.selectedLobs.length === 0
      ? 'All LOBs'
      : state.selectedLobs.length === 1
        ? state.selectedLobs[0]
        : `${state.selectedLobs.length} LOBs selected`;
  }
}

function renderTls() {
  const container = $('#tl-list');
  if (!container) return;
  container.innerHTML = '';

  const allLabel = document.createElement('label');
  allLabel.className = 'lob-item';
  const allCheckbox = document.createElement('input');
  allCheckbox.type = 'checkbox';
  allCheckbox.checked = state.selectedTls.length === 0;
  allCheckbox.addEventListener('change', () => {
    state.selectedTls = [];
    renderTls();
    analyzeWorkbook();
  });
  allLabel.appendChild(allCheckbox);
  allLabel.appendChild(document.createTextNode('All TLs'));
  container.appendChild(allLabel);

  for (const tl of state.tls) {
    const label = document.createElement('label');
    label.className = 'lob-item';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.selectedTls.includes(tl);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) { if (!state.selectedTls.includes(tl)) state.selectedTls.push(tl); }
      else { state.selectedTls = state.selectedTls.filter(i => i !== tl); }
      renderTls();
      analyzeWorkbook();
    });
    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(tl));
    container.appendChild(label);
  }
  if ($('#sidebar-tl-label')) {
    $('#sidebar-tl-label').textContent = state.selectedTls.length === 0
      ? 'All TLs'
      : state.selectedTls.length === 1
        ? state.selectedTls[0]
        : `${state.selectedTls.length} TLs selected`;
  }
}

/* ---------- Charts & Dashboard ---------- */
function renderCharts(summary) {
  const catContainer = $('#chart-categories');
  const appContainer = $('#chart-approval');
  if (!catContainer || !appContainer) return;

  const counts = summary?.counts || {};
  const categories = [
    { label: 'Late IN', value: counts.lateIn || 0, color: 'var(--red)' },
    { label: 'Early OUT', value: counts.earlyOut || 0, color: 'var(--red)' },
    { label: 'Overtime', value: counts.overtime || 0, color: 'var(--orange)' },
    { label: 'Staffed Var.', value: counts.staffedVariance || 0, color: 'var(--purple)' },
    { label: 'Late Breaks', value: counts.lateBreaks || 0, color: 'var(--orange)' },
    { label: 'Outage', value: counts.outage || 0, color: 'var(--blue)' }
  ];

  const maxVal = Math.max(1, ...categories.map(c => c.value));
  catContainer.innerHTML = categories.map(c => {
    const pct = Math.round((c.value / maxVal) * 100);
    return `
      <div class="bar-row">
        <span class="bar-label">${escapeHtml(c.label)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${c.color};"></div></div>
        <span class="bar-value">${c.value}</span>
      </div>`;
  }).join('');

  const approved = counts.approvedExceptions || 0;
  const pending = counts.pendingReview || 0;
  const info = Math.max(0, (counts.totalFindings || 0) - approved - pending);
  const total = Math.max(1, approved + pending + info);

  const r = 42;
  const circ = 2 * Math.PI * r;
  const appLen = (approved / total) * circ;
  const pendLen = (pending / total) * circ;
  const infoLen = (info / total) * circ;

  appContainer.innerHTML = `
    <div class="donut-wrap">
      <svg width="110" height="110" viewBox="0 0 110 110" aria-label="Approval ratio chart">
        <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--border)" stroke-width="14"></circle>
        <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--green)" stroke-width="14"
          stroke-dasharray="${appLen} ${circ}" stroke-dashoffset="0" transform="rotate(-90 55 55)"></circle>
        <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--orange)" stroke-width="14"
          stroke-dasharray="${pendLen} ${circ}" stroke-dashoffset="${-appLen}" transform="rotate(-90 55 55)"></circle>
        <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--blue)" stroke-width="14"
          stroke-dasharray="${infoLen} ${circ}" stroke-dashoffset="${-(appLen + pendLen)}" transform="rotate(-90 55 55)"></circle>
        <text x="55" y="59" text-anchor="middle" fill="var(--text-main)" font-size="16" font-weight="700">${counts.totalFindings || 0}</text>
      </svg>
      <div class="donut-legend">
        <div class="legend-item"><span class="legend-dot" style="background:var(--green)"></span> Approved: <strong>${approved}</strong></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--orange)"></span> Pending Review: <strong>${pending}</strong></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--blue)"></span> Informational: <strong>${info}</strong></div>
      </div>
    </div>`;
}

function renderSummary() {
  const summary = state.analysis?.summary;
  const totalAgents = summary?.totalAgents ?? 0;
  const affected = summary?.affectedAgents ?? 0;
  const approved = state.analysis?.approvedExceptions?.length ?? 0;
  const pending = state.analysis?.pendingReview?.length ?? 0;
  const rejected = state.analysis?.notApprovedExceptions?.length ?? 0;
  const totalFindings = summary?.counts?.totalFindings ?? 0;

  $('#totalAgents').textContent = totalAgents;
  $('#affectedAgents').textContent = affected;
  if ($('#kpi-affected-pct')) {
    const pct = totalAgents > 0 ? Math.round((affected / totalAgents) * 100) : 0;
    $('#kpi-affected-pct').textContent = `${pct}%`;
  }
  $('#lateInCount').textContent = summary?.counts?.lateIn ?? 0;
  $('#earlyOutCount').textContent = summary?.counts?.earlyOut ?? 0;
  $('#overtimeCount').textContent = summary?.counts?.overtime ?? 0;
  $('#staffedCount').textContent = summary?.counts?.staffedVariance ?? 0;
  if ($('#lateBreaksCount')) $('#lateBreaksCount').textContent = summary?.counts?.lateBreaks ?? 0;
  if ($('#outageCount')) $('#outageCount').textContent = summary?.counts?.outage ?? 0;
  $('#pendingCount').textContent = pending;
  $('#approvedCount').textContent = approved;

  if ($('#approvalSlaPct')) {
    const totalReq = approved + pending;
    $('#approvalSlaPct').textContent = totalReq > 0 ? `${Math.round((approved / totalReq) * 100)}%` : '—';
  }
  if ($('#nav-findings-badge')) $('#nav-findings-badge').textContent = totalFindings;
  if ($('#nav-pending-badge')) $('#nav-pending-badge').textContent = pending;
  if ($('#tab-count-all')) $('#tab-count-all').textContent = totalFindings;
  if ($('#tab-count-pending')) $('#tab-count-pending').textContent = pending;
  if ($('#tab-count-approved')) $('#tab-count-approved').textContent = approved;
  if ($('#tab-count-rejected')) $('#tab-count-rejected').textContent = rejected;

  if ($('#overview-subtitle') && state.fileName) {
    const lobCount = (summary?.byLob || []).length;
    const tlCount = (summary?.byTl || []).length;
    $('#overview-subtitle').textContent = `${state.reportDate || 'Today'} • ${totalAgents} agents, ${lobCount} LOBs, ${tlCount} Team Leaders`;
  }

  const sidebarLob = $('#sidebar-lob-quick');
  if (sidebarLob) {
    const prev = sidebarLob.value;
    sidebarLob.innerHTML = '<option value="">All Lines of Business</option>' +
      state.lobs.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
    sidebarLob.value = state.selectedLobs.length === 1 ? state.selectedLobs[0] : (prev && state.lobs.includes(prev) ? prev : '');
  }

  renderCharts(summary);
  renderHeatmap(summary);
  renderAlerts(summary);

  if (window.Enterprise) window.Enterprise.renderBreakdownView();
}

/* ---------- Cards ---------- */
function field(label, value) {
  if (!value && value !== 0) return '';
  return `<div><div class="field-label">${escapeHtml(label)}</div><div class="field-value">${escapeHtml(value)}</div></div>`;
}

function findingToText(finding) {
  const lines = [
    `Agent: ${finding.agentName}`, `LOB: ${finding.lob}`, `Worksheet: ${finding.sheet} (row ${finding.row})`,
    `Issue: ${finding.issue}`, `Actual: ${finding.actual}`, `Scheduled: ${finding.scheduled}`,
    `Difference: ${finding.diffDisplay}`, `Approval: ${finding.approvalStatus}`,
    `Comments: ${finding.comments}`, `WFM Comments: ${finding.wfmComments}`, `Action: ${finding.action}`
  ];
  return lines.join('\n');
}

function findingToMarkdown(finding) {
  const parts = [
    `**${finding.agentName}** — *${finding.issue}* (${finding.approvalStatus})`,
    `- **LOB / TL:** ${finding.lob}${finding.tl ? ` | TL: ${finding.tl}` : ''}`,
    `- **Source:** ${finding.sheet} (row ${finding.row})`
  ];
  if (finding.actual || finding.scheduled) {
    parts.push(`- **Time:** Actual ${finding.actual || '—'} / Scheduled ${finding.scheduled || '—'}`);
  }
  if (finding.diffDisplay) parts.push(`- **Difference:** ${finding.diffDisplay}`);
  if (finding.comments) parts.push(`- **Comments:** ${finding.comments}`);
  if (finding.wfmComments) parts.push(`- **WFM Comments:** ${finding.wfmComments}`);
  parts.push(`- **Action:** ${finding.action}`);
  return parts.join('\n');
}

function formatFindingForCopy(finding) {
  return state.copyFormat === 'markdown' ? findingToMarkdown(finding) : findingToText(finding);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (error) {
    const textarea = document.createElement('textarea');
    textarea.value = text; document.body.appendChild(textarea); textarea.select(); document.execCommand('copy'); document.body.removeChild(textarea);
    return true;
  }
}

function approvalStageBadge(finding) {
  if (finding.approvalStage === 'wfm_pending') {
    return `<span class="badge bg-blue">${finding.tlDecision === 'reject' ? 'TL rejected' : 'TL approved'} · WFM review</span>`;
  }
  if (finding.approvalStage === 'final') {
    const rejected = finding.wfmDecision === 'reject';
    return `<span class="badge bg-${rejected ? 'red' : 'green'}">WFM ${rejected ? 'not approved' : 'approved'}</span>`;
  }
  if (finding.approvalStage === 'tl_pending') {
    return '<span class="badge bg-gray">Awaiting TL</span>';
  }
  return '';
}

function findingCard(finding) {
  state.cardIndex.set(finding.id, finding);
  const approvalColor = finding.approved ? 'green' : finding.approvalStatus === 'No' ? 'red' : 'gray';
  const warnings = finding.warnings?.length ? `<div class="warning-box">${finding.warnings.map(escapeHtml).join('<br>')}</div>` : '';
  return `
    <article class="card border-${finding.color}">
      <button class="card-dismiss-btn" data-id="${finding.id}" title="Dismiss finding">×</button>
      <div class="card-header"><div class="card-title">${escapeHtml(finding.agentName)}</div></div>
      <div class="badges">
        <span class="badge bg-${finding.color}">${escapeHtml(finding.issue)}</span>
        <span class="badge bg-${approvalColor}">Approval: ${escapeHtml(finding.approvalStatus)}</span>
        ${approvalStageBadge(finding)}
        <span class="badge bg-gray">${escapeHtml(finding.sheet)} row ${finding.row}</span>
      </div>
      <div class="card-grid">
        ${field('LOB', finding.lob)} ${field('Team Leader', finding.tl)}
        ${field('Actual', finding.actual)} ${field('Scheduled', finding.scheduled)}
        ${field('Difference', finding.diffDisplay)} ${field('Source', finding.source)}
        ${field('Comments', finding.comments)} ${field('WFM Comments', finding.wfmComments)}
      </div>
      ${warnings}
      <div class="action-box"><div class="field-label">Recommended Action</div><div class="field-value">${escapeHtml(finding.action)}</div></div>
      <div class="card-actions-row">
        <button class="btn secondary copy-btn" data-id="${finding.id}">Copy Message</button>
        <button class="btn secondary teams-card-btn" data-id="${finding.id}">${icon('send')} Send to Teams</button>
      </div>
    </article>`;
}

/* ---------- Filters ---------- */
const CATEGORY_OPTIONS = [
  { key: 'late_in', label: 'Late IN', categories: ['late_in'] },
  { key: 'early_in', label: 'Early IN', categories: ['early_in'] },
  { key: 'early_out', label: 'Early OUT', categories: ['early_out', 'early_out_extra'] },
  { key: 'overtime', label: 'Overtime', categories: ['overtime'] },
  { key: 'staffed', label: 'Staffed Time', categories: ['staffed_variance', 'staffed_calculated_discrepancy'] },
  { key: 'breaks', label: 'Late / Exceed Breaks', categories: ['late_breaks'] },
  { key: 'outage', label: 'Outage', categories: ['outage', 'outage_not_approved'] },
  { key: 'total_late', label: 'Total Late', categories: ['total_late'] },
  { key: 'leave', label: 'Leave', categories: ['approved_leave', 'unapproved_leave'] },
  { key: 'other', label: 'Other', categories: ['other'] }
];

function findingCategoryGroup(finding) {
  for (const option of CATEGORY_OPTIONS) { if (option.categories.includes(finding.category)) return option.key; }
  return 'other';
}

function filterFindingsByCategory(findings) {
  if (!state.selectedCategories.length) return findings;
  return findings.filter(f => state.selectedCategories.includes(findingCategoryGroup(f)));
}

function renderCategoryFilters() {
  const container = $('#category-filters');
  if (!container) return;
  container.innerHTML = '';
  const allFindings = state.analysis?.findings || [];
  for (const option of CATEGORY_OPTIONS) {
    const count = allFindings.filter(f => findingCategoryGroup(f) === option.key).length;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (state.selectedCategories.includes(option.key) ? ' active' : '');
    chip.innerHTML = `<span>${option.label}</span><span class="chip-count">${count}</span>`;
    chip.addEventListener('click', () => {
      if (state.selectedCategories.includes(option.key)) state.selectedCategories = state.selectedCategories.filter(k => k !== option.key);
      else state.selectedCategories.push(option.key);
      renderCategoryFilters();
      renderCards();
    });
    container.appendChild(chip);
  }
}

/* ---------- Dismiss & Reset ---------- */
function saveDismissals() {
  if (!state.currentFileKey) return;
  try {
    localStorage.setItem(`sei-dismissed-${state.currentFileKey}`, JSON.stringify([...state.dismissedCardIds]));
  } catch (e) { /* ignore storage quota errors */ }
}

function loadDismissals(fileKey) {
  state.currentFileKey = fileKey;
  state.dismissedCardIds.clear();
  if (!fileKey) return;
  try {
    const saved = JSON.parse(localStorage.getItem(`sei-dismissed-${fileKey}`) || '[]');
    if (Array.isArray(saved)) saved.forEach(id => state.dismissedCardIds.add(id));
  } catch (e) { /* ignore parse errors */ }
}

function dismissCard(id) {
  state.dismissedCardIds.add(id);
  saveDismissals();
  renderCards();
}

function resetView() {
  state.dismissedCardIds.clear();
  saveDismissals();
  renderCards();
}

function clearDismissalsOnNewUpload() {
  state.dismissedCardIds.clear();
}

const SEVERITY_RANK = { high: 0, medium: 1, info: 2 };

function getCurrentFindings() {
  if (!state.analysis) return [];
  let findings = [];
  if (state.activeTab === 'approved') findings = state.analysis.approvedExceptions || [];
  else if (state.activeTab === 'rejected') findings = state.analysis.notApprovedExceptions || [];
  else if (state.activeTab === 'pending') findings = state.analysis.pendingReview || [];
  else if (state.activeTab === 'all') findings = state.analysis.findings || [];

  let filtered = filterFindingsByCategory(findings).filter(f => !state.dismissedCardIds.has(f.id));

  if (state.quickSearch) {
    const q = state.quickSearch.toLowerCase();
    filtered = filtered.filter(f =>
      (f.agentName || '').toLowerCase().includes(q) ||
      (f.tl || '').toLowerCase().includes(q) ||
      (f.lob || '').toLowerCase().includes(q) ||
      (f.issue || '').toLowerCase().includes(q) ||
      (f.comments || '').toLowerCase().includes(q) ||
      (f.wfmComments || '').toLowerCase().includes(q)
    );
  }

  if (state.findingsSort === 'severity') {
    filtered = [...filtered].sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3));
  } else if (state.findingsSort === 'diff') {
    filtered = [...filtered].sort((a, b) => Math.abs(b.diffMinutes || 0) - Math.abs(a.diffMinutes || 0));
  } else if (state.findingsSort === 'agent') {
    filtered = [...filtered].sort((a, b) => (a.agentName || '').localeCompare(b.agentName || ''));
  }

  return filtered;
}

function groupedAgentCard(agentName, items) {
  const first = items[0];
  const hasHigh = items.some(i => i.severity === 'high');
  const border = hasHigh ? 'red' : items[0].color || 'blue';
  const rowsHtml = items.map(f => {
    state.cardIndex.set(f.id, f);
    const appColor = f.approved ? 'green' : f.approvalStatus === 'No' ? 'red' : 'gray';
    return `
      <div class="agent-group-item">
        <div class="badges" style="margin-bottom:6px;">
          <span class="badge bg-${f.color}">${escapeHtml(f.issue)}</span>
          <span class="badge bg-${appColor}">Approval: ${escapeHtml(f.approvalStatus)}</span>
          ${approvalStageBadge(f)}
          ${f.diffDisplay ? `<span class="badge bg-gray">${escapeHtml(f.diffDisplay)}</span>` : ''}
        </div>
        <div class="muted" style="font-size:12px;">${escapeHtml(f.action)}</div>
      </div>`;
  }).join('');

  return `
    <article class="card border-${border}">
      <div class="card-header">
        <div class="card-title">${escapeHtml(agentName)}</div>
      </div>
      <div class="card-grid" style="margin-bottom:8px;">
        ${field('LOB', first.lob)} ${field('Team Leader', first.tl)}
        ${field('Findings Count', items.length)} ${field('Worksheet', first.sheet)}
      </div>
      <div class="agent-group-items">${rowsHtml}</div>
    </article>`;
}

function logActivity(text) {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  state.activityLog.unshift({ time, text });
  if (state.activityLog.length > 15) state.activityLog.pop();
  const list = $('#activity-log');
  if (list) {
    list.innerHTML = state.activityLog
      .map(item => `<div class="activity-item"><strong>${escapeHtml(item.time)}</strong> &nbsp;${escapeHtml(item.text)}</div>`)
      .join('');
  }
}

function renderHeatmap(summary) {
  const container = $('#chart-heatmap');
  if (!container) return;
  const rows = summary?.byLob || [];
  if (!rows.length) {
    container.innerHTML = '<div class="muted" style="font-size:13px;">Upload a workbook to view the LOB heatmap.</div>';
    return;
  }

  const cols = [
    { key: 'lateIn', label: 'Late' },
    { key: 'earlyOut', label: 'Early' },
    { key: 'overtime', label: 'OT' },
    { key: 'staffedVariance', label: 'Staff' },
    { key: 'lateBreaks', label: 'Brk' },
    { key: 'outage', label: 'Out' }
  ];

  const heatClass = (val) => {
    if (!val) return 'hm-0';
    if (val <= 2) return 'hm-1';
    if (val <= 5) return 'hm-2';
    if (val <= 10) return 'hm-3';
    return 'hm-4';
  };

  const head = `<tr><th>LOB</th>${cols.map(c => `<th>${c.label}</th>`).join('')}</tr>`;
  const body = rows.slice(0, 6).map(r => {
    const cells = cols.map(c => {
      const v = r[c.key] || 0;
      return `<td class="hm-cell ${heatClass(v)}">${v}</td>`;
    }).join('');
    return `<tr><td class="hm-lob" title="${escapeHtml(r.lob)}">${escapeHtml(r.lob)}</td>${cells}</tr>`;
  }).join('');

  container.innerHTML = `<table class="heatmap-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function renderAlerts(summary) {
  const container = $('#alerts-list');
  if (!container) return;
  if (!summary) {
    container.innerHTML = '<div class="muted" style="font-size:13px;">No alerts yet. Upload a workbook to run checks.</div>';
    return;
  }

  const alerts = [];
  const c = summary.counts || {};
  if ((c.pendingReview || 0) > 0) {
    alerts.push({ dot: 'red', text: `${c.pendingReview} exception(s) pending approval review`, tab: 'pending' });
  }
  if ((c.outage || 0) > 0) {
    alerts.push({ dot: 'orange', text: `${c.outage} outage record(s) require recovery check`, cat: 'outage' });
  }
  if ((c.lateIn || 0) > 0) {
    alerts.push({ dot: 'orange', text: `${c.lateIn} Late IN exception(s) detected`, cat: 'late_in' });
  }
  if ((c.warnings || 0) > 0) {
    alerts.push({ dot: 'blue', text: `${c.warnings} data warning(s) flagged in findings`, tab: 'all' });
  }

  if (!alerts.length) {
    container.innerHTML = '<div class="muted" style="font-size:13px;">All clear — no critical attendance alerts.</div>';
    return;
  }

  container.innerHTML = alerts.slice(0, 4).map((a, idx) => `
    <div class="alert-row">
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="alert-dot ${a.dot}"></span>
        <span>${escapeHtml(a.text)}</span>
      </div>
      <button type="button" class="btn ghost small alert-jump-btn" data-tab="${a.tab || ''}" data-cat="${a.cat || ''}" data-idx="${idx}">View</button>
    </div>`).join('');

  container.querySelectorAll('.alert-jump-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.tab) {
        document.querySelector(`.tab-btn[data-tab="${btn.dataset.tab}"]`)?.click();
      }
      if (btn.dataset.cat) {
        state.selectedCategories = [btn.dataset.cat];
        renderCategoryFilters();
        renderCards();
      }
      $('#section-workspace')?.scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function isUrgentFinding(finding) {
  if (!finding) return false;
  return finding.severity === 'high'
    || ['outage', 'outage_not_approved', 'unapproved_leave'].includes(finding.category)
    || Math.abs(finding.diffMinutes || 0) >= 30;
}

function renderSpotlight(finding) {
  const body = $('#spotlight-body');
  const badge = $('#spotlight-badge');
  const card = $('#spotlight-card');
  if (!body || !badge || !card) return;
  if (!finding || !isUrgentFinding(finding)) {
    card.classList.add('hidden');
    if (body) body.innerHTML = '<div class="muted" style="font-size:13px;">Urgent findings appear here when one is selected.</div>';
    state.spotlightId = null;
    return;
  }
  card.classList.remove('hidden');

  state.spotlightId = finding.id;
  badge.textContent = finding.approvalStatus;
  badge.className = `badge bg-${finding.approved ? 'green' : finding.approvalStatus === 'No' ? 'red' : 'gray'}`;

  body.innerHTML = `
    <div style="font-weight:700;font-size:15px;margin-bottom:4px;">${escapeHtml(finding.agentName)}</div>
    <div class="muted" style="font-size:12px;margin-bottom:10px;">${escapeHtml(finding.lob)} • TL: ${escapeHtml(finding.tl || 'Unassigned')}</div>
    <div class="badges" style="margin-bottom:10px;">
      <span class="badge bg-${finding.color}">${escapeHtml(finding.issue)}</span>
      ${finding.diffDisplay ? `<span class="badge bg-gray">${escapeHtml(finding.diffDisplay)}</span>` : ''}
    </div>
    <div style="font-size:12px;margin-bottom:10px;">
      <div><strong>Scheduled:</strong> ${escapeHtml(finding.scheduled || '—')}</div>
      <div class="timeline-track"><div class="timeline-fill" style="width:100%;"></div></div>
      <div><strong>Actual:</strong> ${escapeHtml(finding.actual || '—')}</div>
      <div class="timeline-track"><div class="timeline-fill" style="width:${finding.severity === 'high' ? 78 : 92}%;background:var(--${finding.color === 'red' ? 'red' : 'primary'});"></div></div>
    </div>
    ${finding.comments ? `<div class="muted" style="font-size:12px;margin-bottom:6px;"><strong>Comment:</strong> ${escapeHtml(finding.comments)}</div>` : ''}
    ${finding.wfmComments ? `<div class="muted" style="font-size:12px;margin-bottom:8px;"><strong>WFM:</strong> ${escapeHtml(finding.wfmComments)}</div>` : ''}
    <div class="action-box" style="margin-bottom:10px;padding:10px;">
      <div class="field-label">Action</div>
      <div class="field-value" style="font-size:12px;">${escapeHtml(finding.action)}</div>
    </div>
    <div class="card-actions-row" style="margin-top:0;">
      <button type="button" class="btn secondary small spotlight-approve-btn" data-id="${finding.id}" style="color:var(--green);">✓ Approve</button>
      <button type="button" class="btn secondary small spotlight-reject-btn" data-id="${finding.id}" style="color:var(--red);">✕ Not Approve</button>
    </div>
    <div class="card-actions-row" style="margin-top:6px;">
      <button type="button" class="btn secondary small copy-btn" data-id="${finding.id}">${icon('copy')} Copy</button>
      <button type="button" class="btn primary small teams-card-btn" data-id="${finding.id}">${icon('send')} Teams</button>
    </div>`;
}

function updateBulkBar() {
  const bar = $('#bulk-action-bar');
  const countEl = $('#bulk-selected-count');
  if (!bar || !countEl) return;
  const count = state.selectedRowIds.size;
  bar.classList.toggle('hidden', count === 0);
  countEl.textContent = String(count);
}

function renderFindingsTable(findings) {
  const tbody = $('#findings-table-body');
  const pageInfo = $('#pagination-info');
  const pageInd = $('#page-indicator');
  if (!tbody) return;

  const total = findings.length;
  const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  if (state.page < 1) state.page = 1;

  const start = (state.page - 1) * state.pageSize;
  const pageItems = findings.slice(start, start + state.pageSize);

  if (pageInfo) pageInfo.textContent = total ? `Showing ${start + 1}–${Math.min(start + state.pageSize, total)} of ${total}` : 'Showing 0 of 0';
  if (pageInd) pageInd.textContent = `Page ${state.page} / ${totalPages}`;

  if (!pageItems.length) {
    const hasDismissed = state.dismissedCardIds.size > 0;
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:28px;" class="muted">${hasDismissed ? 'All findings dismissed. Click "↺ Reset" to show them again.' : 'No findings match your current filters.'}</td></tr>`;
    updateBulkBar();
    return;
  }

  tbody.innerHTML = pageItems.map(f => {
    state.cardIndex.set(f.id, f);
    const checked = state.selectedRowIds.has(f.id) ? 'checked' : '';
    const appColor = f.approved ? 'green' : f.approvalStatus === 'No' ? 'red' : 'gray';
    const selectedCls = state.spotlightId === f.id ? 'selected-row' : '';
    return `
      <tr class="finding-row ${selectedCls}" data-id="${f.id}">
        <td><input type="checkbox" class="row-select-cb" data-id="${f.id}" ${checked} /></td>
        <td><strong>${escapeHtml(f.agentName)}</strong></td>
        <td>${escapeHtml(f.lob)}</td>
        <td>${escapeHtml(f.tl || '—')}</td>
        <td><span class="badge bg-${f.color}">${escapeHtml(f.issue)}</span></td>
        <td>${escapeHtml(f.scheduled || '—')}</td>
        <td>${escapeHtml(f.actual || '—')}</td>
        <td><strong>${escapeHtml(f.diffDisplay || '—')}</strong></td>
        <td><span class="badge bg-${appColor}">${escapeHtml(f.approvalStatus)}</span> ${approvalStageBadge(f)}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn ghost small row-approve-btn" data-id="${f.id}" title="${currentApprovalRole() === 'TL' ? 'Approve and send to WFM' : 'Final approve'}" style="color:var(--green);">✓</button>
          <button type="button" class="btn ghost small row-reject-btn" data-id="${f.id}" title="${currentApprovalRole() === 'TL' ? 'Reject and send to WFM' : 'Final reject'}" style="color:var(--red);">✕</button>
          <button type="button" class="btn ghost small copy-btn" data-id="${f.id}" title="Copy">${icon('copy')}</button>
          <button type="button" class="btn ghost small teams-card-btn" data-id="${f.id}" title="Send to Teams">${icon('send')}</button>
          <button type="button" class="btn ghost small card-dismiss-btn" data-id="${f.id}" title="Dismiss">×</button>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('.row-select-cb').forEach(cb => {
    cb.addEventListener('click', e => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedRowIds.add(cb.dataset.id);
      else state.selectedRowIds.delete(cb.dataset.id);
      updateBulkBar();
    });
  });

  tbody.querySelectorAll('tr.finding-row').forEach(tr => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      const f = state.cardIndex.get(tr.dataset.id);
      if (f) {
        renderSpotlight(f);
        tbody.querySelectorAll('tr.finding-row').forEach(r => r.classList.toggle('selected-row', r === tr));
      }
    });
  });

  updateBulkBar();
}

function renderCards() {
  state.cardIndex.clear();
  const container = $('#results');
  const tableWrap = $('#results-table-wrap');
  const findings = getCurrentFindings();

  if (state.viewMode === 'table' && !state.groupByAgent) {
    tableWrap?.classList.remove('hidden');
    container?.classList.add('hidden');
    renderFindingsTable(findings);
    if (!state.spotlightId && findings.length) renderSpotlight(findings[0]);
    return;
  }

  tableWrap?.classList.add('hidden');
  container?.classList.remove('hidden');

  if (!findings.length) {
    const hasDismissed = state.dismissedCardIds.size > 0;
    container.innerHTML = `<div class="empty">${hasDismissed ? 'All findings dismissed. Click "↺ Reset" to show them again.' : 'No findings match your current filters.'}</div>`;
    return;
  }

  if (state.groupByAgent) {
    const groups = new Map();
    for (const f of findings) {
      const key = f.agentName || 'Unknown';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    container.innerHTML = Array.from(groups.entries())
      .map(([agentName, items]) => groupedAgentCard(agentName, items))
      .join('');
    return;
  }

  container.innerHTML = findings.map(findingCard).join('');
  if (!state.spotlightId && findings.length) renderSpotlight(findings[0]);
}

function renderChatCards(cards, container) {
  const wrapper = document.createElement('div');
  wrapper.className = 'cards';
  wrapper.innerHTML = cards.map(findingCard).join('');
  container.appendChild(wrapper);
}

function addChatMessage(sender, text) {
  const container = $('#chat-messages');
  const message = document.createElement('div');
  message.className = `chat-message ${sender}`;
  message.textContent = text;
  container.appendChild(message);
  container.scrollTop = container.scrollHeight;
  return message;
}

/* ---------- Upload & Analysis ---------- */
async function uploadWorkbook() {
  const fileInput = $('#file-input');
  const file = fileInput.files[0];
  if (!file) { setUploadStatus('Please choose an Excel file first.'); return; }

  const uploadBtn = $('#upload-btn');
  if (uploadBtn) {
    uploadBtn.classList.add('loading');
    uploadBtn.innerHTML = '<span class="icon">⏳</span> Analyzing...';
  }
  setUploadStatus('Uploading and parsing workbook...');

  const formData = new FormData();
  formData.append('file', file);

  try {
    const response = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Upload failed.');

    state.uploadId = data.uploadId;
    state.fileName = data.fileName || '';
    state.latestRevision = data.revision || `${data.fileName || ''}::${data.reportDate || ''}::${(data.records || []).length}`;
    state.records = data.records || [];
    state.lobs = data.lobs || [];
    state.tls = data.tls || [];
    state.selectedLobs = [];
    state.selectedTls = [];
    state.selectedCategories = [];

    const reportDate = data.reportDate || getReportDate(data.fileName, file);
    state.reportDate = reportDate;
    loadDismissals(`${data.fileName}::${reportDate}`);

    renderWarnings(data.warnings);
    renderLobs();
    renderTls();
    renderTeamsDirectories();

    const dateElement = $('#reportDateValue');
    if (dateElement) dateElement.textContent = reportDate;

    setUploadStatus(`Uploaded ${data.fileName}. Available sheets: ${data.availableSheets.join(', ') || 'none'}.`);
    logActivity(`Uploaded ${data.fileName} (${data.records?.length || 0} rows)`);
    await analyzeWorkbook();
    autoSyncRosterEmails();
  } catch (error) {
    setUploadStatus(error.message);
  } finally {
    if (uploadBtn) {
      uploadBtn.classList.remove('loading');
      uploadBtn.innerHTML = `${icon('upload')} Upload &amp; Analyze`;
    }
  }
}

async function analyzeWorkbook() {
  if (!state.uploadId) return;
  let effectiveLobs = state.selectedLobs;
  let effectiveTls = state.selectedTls;

  if (state.currentUser) {
    const perms = state.currentUser.permissions || {};
    if (!perms.viewAllTls && state.currentUser.assignedTl) {
      effectiveTls = [state.currentUser.assignedTl];
      state.selectedTls = [state.currentUser.assignedTl];
    }
    if (state.currentUser.assignedLob) {
      effectiveLobs = [state.currentUser.assignedLob];
      state.selectedLobs = [state.currentUser.assignedLob];
    }
  }

  try {
    const data = await apiFetch('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({
        uploadId: state.uploadId,
        records: state.records,
        fileName: state.fileName,
        reportDate: state.reportDate,
        lobs: effectiveLobs,
        tls: effectiveTls
      })
    });
    state.analysis = data.analysis;
    applyApprovalsToAnalysis();
    updatePersonalizedHeader();
    renderSummary();
    renderCategoryFilters();
    if (['approved', 'pending', 'rejected', 'all'].includes(state.activeTab)) renderCards();
    const urgent = (state.analysis?.findings || []).find(isUrgentFinding);
    renderSpotlight(urgent);
    if (window.Enterprise) {
      window.Enterprise.maybeNotifyAtRiskAgents?.();
    }
  } catch (error) { setUploadStatus(error.message); }
}

function findingKey(f) {
  return `${f.sheet}::${f.row}::${f.category}`;
}

async function loadApprovals() {
  try {
    const res = await fetch('/api/findings/approvals');
    if (res.ok) {
      const data = await res.json();
      if (data.approvals && typeof data.approvals === 'object') {
        state.approvals = data.approvals;
      }
    }
  } catch (e) { /* ignore */ }
}

function applyApprovalsToAnalysis() {
  if (!state.analysis?.findings) return;
  for (const f of state.analysis.findings) {
    if (!f.requiresApproval) continue;
    const ov = state.approvals[findingKey(f)] || null;
    const final = ov?.stage === 'final';
    f.approved = Boolean(final && ov?.approved);
    f.approvalStage = final ? 'final' : (ov?.stage || 'tl_pending');
    f.approvalStatus = final
      ? (ov?.approved ? 'Yes' : 'No')
      : (ov?.stage === 'wfm_pending' ? 'Pending WFM' : 'Pending TL');
    f.tlDecision = ov?.tlDecision || '';
    f.wfmDecision = ov?.wfmDecision || '';
    f.tlBy = ov?.tlBy || '';
    f.wfmBy = ov?.wfmBy || '';
  }
  const approvalFindings = state.analysis.findings.filter(f => f.requiresApproval);
  state.analysis.approvedExceptions = approvalFindings.filter(f => f.approvalStage === 'final' && f.approved);
  state.analysis.notApprovedExceptions = approvalFindings.filter(f => f.approvalStage === 'final' && !f.approved);
  state.analysis.pendingReview = approvalFindings.filter(f => f.approvalStage !== 'final');
  if (state.analysis.summary?.counts) {
    state.analysis.summary.counts.approvedExceptions = state.analysis.approvedExceptions.length;
    state.analysis.summary.counts.pendingReview = state.analysis.pendingReview.length;
  }
}

function currentApprovalRole() {
  const role = String(state.currentUser?.role || 'WFM').toUpperCase();
  return role === 'TL' ? 'TL' : 'WFM';
}

function renderApprovalRoleBanner() {
  const banner = $('#approval-role-banner');
  if (!banner) return;
  const isTl = currentApprovalRole() === 'TL';
  const text = isTl
    ? 'Step 1 of 2 — your decision goes to WFM for final sign-off. Approve or reject your team findings here; every decision notifies WFM.'
    : 'Step 2 of 2 — TL decisions arrive here as "Pending WFM". Approve or reject to close the case; every decision notifies the TL.';
  banner.innerHTML = `
    <span class="arb-step">${isTl ? 'TL' : 'WFM'}</span>
    <div class="arb-copy">
      <strong>Two-stage approval</strong>
      <span>${escapeHtml(text)}</span>
    </div>`;
  banner.classList.remove('hidden');
}

async function submitApprovals(findingsList, approved) {
  const keys = (findingsList || []).map(findingKey);
  if (!keys.length) return;
  const role = currentApprovalRole();
  const actor = state.currentUser ? `${state.currentUser.displayName} (${role})` : 'Mohamed Abdelkhalek (WFM)';
  const decision = approved ? 'approve' : 'reject';
  try {
    const res = await apiFetch('/api/findings/approval', {
      method: 'POST',
      body: JSON.stringify({ keys, decision, approved, role, by: actor })
    });
    if (res.approvals) state.approvals = res.approvals;
  } catch (e) {
    for (const k of keys) {
      const existing = state.approvals[k] || {};
      if (role === 'TL') {
        state.approvals[k] = { ...existing, tlDecision: decision, tlBy: actor, tlAt: new Date().toISOString(), stage: 'wfm_pending', approvalStatus: 'Pending WFM', approved: false };
      } else {
        state.approvals[k] = { ...existing, wfmDecision: decision, wfmBy: actor, wfmAt: new Date().toISOString(), stage: 'final', approvalStatus: approved ? 'Yes' : 'No', approved: Boolean(approved) };
      }
    }
  }
  applyApprovalsToAnalysis();
  renderSummary();
  renderCards();
  if (findingsList.length === 1) renderSpotlight(findingsList[0]);
  const label = approved ? 'approved' : 'rejected';
  if (role === 'TL') {
    logActivity(`TL ${label} ${keys.length} finding(s); sent to WFM for final approval`);
    pushApprovalNotification({
      title: `TL ${label} ${keys.length} finding(s)`,
      body: `${actor} submitted ${approved ? 'an approval' : 'a rejection'} decision. Awaiting WFM final approval.`,
      status: 'wfm_pending'
    });
    if (window.Enterprise) window.Enterprise.toast(`Sent to WFM for final approval`, 'info');
  } else {
    logActivity(`WFM ${label} ${keys.length} finding(s)`);
    pushApprovalNotification({
      title: `WFM ${label} ${keys.length} finding(s)`,
      body: `${actor} recorded the final decision.`,
      status: approved ? 'approved' : 'rejected'
    });
    if (window.Enterprise) window.Enterprise.toast(`Final ${label === 'approved' ? 'approval' : 'rejection'} saved`, approved ? 'success' : 'warn');
  }
}

async function exportReport(format) {
  if (!state.uploadId) {
    $('#copy-status').textContent = 'Upload a workbook before exporting.';
    setTimeout(() => { $('#copy-status').textContent = ''; }, 3000);
    return;
  }
  try {
    const visibleFindings = getCurrentFindings();
    const response = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadId: state.uploadId,
        records: state.records,
        fileName: state.fileName,
        reportDate: state.reportDate,
        lobs: state.selectedLobs,
        tls: state.selectedTls,
        format,
        findings: visibleFindings.length ? visibleFindings : null
      })
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || 'Export failed.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'csv' ? 'attendance-findings.csv' : 'attendance-analysis.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    $('#copy-status').textContent = `Exported ${format.toUpperCase()} report.`;
    setTimeout(() => { $('#copy-status').textContent = ''; }, 3000);
  } catch (error) {
    $('#copy-status').textContent = error.message;
  }
}

/* ---------- Chat & Search ---------- */
async function askBot(question, targetSelector, isChat = false) {
  if (!state.uploadId) {
    if (isChat) addChatMessage('bot', 'Please upload an attendance workbook first.');
    else $(targetSelector).innerHTML = '<div class="empty">Upload a workbook first.</div>';
    return;
  }
  try {
    const answer = await apiFetch('/api/ask', { method: 'POST', body: JSON.stringify({ uploadId: state.uploadId, records: state.records, question, lobs: state.selectedLobs, tls: state.selectedTls, context: state.chatContext }) });
    
    if (!isChat) {
      const container = $(targetSelector);
      container.innerHTML = '';
      if (answer.text) {
        const textBlock = document.createElement('div');
        textBlock.className = 'empty'; textBlock.style.whiteSpace = 'pre-wrap'; textBlock.textContent = answer.text;
        container.appendChild(textBlock);
      }
      if (answer.candidates?.length) {
        const buttons = document.createElement('div');
        buttons.className = 'candidate-buttons';
        for (const candidate of answer.candidates) {
          const button = document.createElement('button');
          button.className = 'btn secondary'; button.textContent = candidate;
          button.addEventListener('click', () => askBot(`Show all attendance exceptions for ${candidate}`, targetSelector));
          buttons.appendChild(button);
        }
        container.appendChild(buttons);
      }
      if (answer.cards?.length) {
        const cards = document.createElement('div');
        cards.className = 'cards';
        cards.innerHTML = answer.cards.map(findingCard).join('');
        container.appendChild(cards);
        const names = [...new Set(answer.cards.map(c => c.agentName))];
        if (names.length === 1) state.chatContext.agentName = names[0];
      }
      return;
    }

    if (answer.text) addChatMessage('bot', answer.text);
    const container = $('#chat-messages');
    if (answer.candidates?.length) {
      const wrapper = document.createElement('div');
      wrapper.className = 'chat-message bot candidate-buttons';
      for (const candidate of answer.candidates) {
        const button = document.createElement('button');
        button.className = 'btn secondary'; button.textContent = candidate;
        button.addEventListener('click', () => { addChatMessage('user', `Show all attendance exceptions for ${candidate}`); askBot(`Show all attendance exceptions for ${candidate}`, null, true); });
        wrapper.appendChild(button);
      }
      container.appendChild(wrapper);
      container.scrollTop = container.scrollHeight;
    }
    if (answer.cards?.length) {
      renderChatCards(answer.cards, container);
      container.scrollTop = container.scrollHeight;
      const names = [...new Set(answer.cards.map(c => c.agentName))];
      if (names.length === 1) state.chatContext.agentName = names[0];
    }
  } catch (error) {
    if (isChat) addChatMessage('bot', error.message);
    else $(targetSelector).innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
}

/* ---------- Tabs & Events ---------- */
function initTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  buttons.forEach(button => {
    button.addEventListener('click', () => {
      state.activeTab = button.dataset.tab;
      buttons.forEach(item => item.classList.toggle('active', item === button));
      $('#panel-analysis').classList.toggle('hidden', !['approved', 'pending', 'rejected', 'all'].includes(state.activeTab));
      if (['approved', 'pending', 'rejected', 'all'].includes(state.activeTab)) renderCards();
    });
  });
}

function switchMainView(view) {
  const views = ['overview', 'findings', 'breakdown', 'search', 'messages', 'reports', 'trends', 'feedback', 'integrations', 'ai', 'access'];
  for (const name of views) {
    $(`#view-${name}`)?.classList.toggle('hidden', view !== name);
  }
  if (view === 'feedback') renderFeedbackView();
  if (view === 'integrations') renderIntegrationsView();
  if (view === 'access') renderAccessPageTable();
  if (view === 'search' && window.Enterprise) window.Enterprise.renderSearchView();
  if (view === 'messages' && window.Enterprise) window.Enterprise.renderMessagesView();
  if (view === 'reports' && window.Enterprise) window.Enterprise.renderReportsView();
  if (view === 'trends' && window.Enterprise) window.Enterprise.renderTrendsView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updatePersonalizedHeader() {
  const hour = new Date().getHours();
  const partOfDay = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const dateLabel = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase();
  if ($('#greeting-date')) $('#greeting-date').textContent = dateLabel;

  const user = state.currentUser;
  const displayName = user ? (user.displayName || user.username) : 'Mohamed Abdelkhaleq';
  const roleLabel = user ? (user.role || 'TL') : 'WFM Analyst';

  let workspaceLabel = 'WFM Operations • All Teams';
  if (user) {
    const parts = [];
    if (user.assignedLob) parts.push(user.assignedLob);
    if (user.assignedTl) parts.push(user.assignedTl);
    workspaceLabel = parts.length ? parts.join(' • ') : `${displayName}'s Team`;
  } else if (state.selectedLobs.length === 1) {
    workspaceLabel = state.selectedLobs[0];
  } else if (state.selectedTls.length === 1) {
    workspaceLabel = `${state.selectedTls[0]}'s Team`;
  }

  if ($('#greeting-title')) $('#greeting-title').textContent = `${partOfDay}, ${displayName}`;
  if ($('#sidebar-workspace-name')) $('#sidebar-workspace-name').textContent = workspaceLabel;
  if ($('#breadcrumb-workspace')) $('#breadcrumb-workspace').textContent = workspaceLabel;
  if ($('#sidebar-user-name')) $('#sidebar-user-name').textContent = displayName;
  if ($('#teams-status-badge')) $('#teams-status-badge').textContent = roleLabel;
  if ($('#sidebar-avatar')) {
    const initials = displayName.split(/\s+/).map(p => p[0] || '').join('').slice(0, 2).toUpperCase() || 'MA';
    $('#sidebar-avatar').textContent = initials;
  }
}

function initEvents() {
  renderApprovalNotifications();
  $('#warnings-bell-btn')?.addEventListener('click', () => {
    updateNotifReadUI();
    loadServerNotifications({ quiet: true }).then(() => {
      setTimeout(markServerNotificationsRead, 600);
    });
    $('#notifications-modal')?.classList.remove('hidden');
  });
  $('#notif-modal-close')?.addEventListener('click', () => $('#notifications-modal')?.classList.add('hidden'));
  $('#notif-mark-read-btn')?.addEventListener('click', () => {
    const next = localStorage.getItem('sei-notif-read') !== 'true';
    localStorage.setItem('sei-notif-read', String(next));
    updateNotifReadUI();
    if (next) markServerNotificationsRead();
  });

  $('#sidebar-lob-dropdown-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    $('#sidebar-tl-menu')?.classList.add('hidden');
    $('#sidebar-lob-menu')?.classList.toggle('hidden');
  });
  $('#sidebar-tl-dropdown-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    $('#sidebar-lob-menu')?.classList.add('hidden');
    $('#sidebar-tl-menu')?.classList.toggle('hidden');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.sidebar-multi-wrap')) {
      $('#sidebar-lob-menu')?.classList.add('hidden');
      $('#sidebar-tl-menu')?.classList.add('hidden');
    }
  });

  $('#mobile-menu-btn')?.addEventListener('click', () => {
    $('#sidebar')?.classList.toggle('open');
  });

  document.querySelectorAll('.sidebar-nav .nav-item[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-nav .nav-item[data-nav]').forEach(b => b.classList.toggle('active', b === btn));
      $('#sidebar')?.classList.remove('open');
      const target = btn.dataset.nav;
      if ($('#breadcrumb-page')) $('#breadcrumb-page').textContent = btn.textContent.trim();
      $('#approval-role-banner')?.classList.add('hidden');

      if (target === 'feedback') {
        switchMainView('feedback');
        return;
      }
      if (target === 'integrations') {
        switchMainView('integrations');
        return;
      }
      if (target === 'ai') {
        switchMainView('ai');
        return;
      }
      if (target === 'access') {
        loadAccessStore().then(() => { renderAccessPageTable(); switchMainView('access'); });
        return;
      }
      if (target === 'breakdown') {
        switchMainView('breakdown');
        renderSummary();
        if (window.Enterprise) window.Enterprise.renderBreakdownView();
        return;
      }
      if (target === 'reports') {
        switchMainView('reports');
        return;
      }
      if (target === 'trends') {
        switchMainView('trends');
        return;
      }
      if (target === 'messages') {
        switchMainView('messages');
        return;
      }
      if (target === 'approvals') {
        if ($('#findings-breadcrumb')) $('#findings-breadcrumb').textContent = 'Approvals';
        if ($('#findings-page-title')) $('#findings-page-title').textContent = 'Approval Centre';
        switchMainView('findings');
        document.querySelector('.tab-btn[data-tab="pending"]')?.click();
        renderApprovalRoleBanner();
        return;
      }
      if (target === 'search') {
        switchMainView('search');
        return;
      }

      switchMainView('overview');
    });
  });

  $('#nav-playbook-btn')?.addEventListener('click', () => {
    $('#sidebar')?.classList.remove('open');
    $('#playbook-modal')?.classList.remove('hidden');
  });
  $('#playbook-close')?.addEventListener('click', () => $('#playbook-modal')?.classList.add('hidden'));

  document.querySelectorAll('.tpl-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.tpl-pill').forEach(p => p.classList.toggle('active', p === pill));
      const mode = pill.dataset.tplView;
      if (mode === 'executive') {
        switchMainView('overview');
      } else if (mode === 'operations') {
        document.querySelector('.nav-item[data-nav="approvals"]')?.click();
      } else if (mode === 'teams') {
        document.querySelector('.nav-item[data-nav="breakdown"]')?.click();
      } else if (mode === 'agent') {
        document.querySelector('.nav-item[data-nav="search"]')?.click();
      }
    });
  });

  const runAiHeroQuery = (q) => {
    const query = String(q || '').trim();
    if (!query) return;
    $('#ai-hero-results-panel')?.classList.remove('hidden');
    askBot(query, '#ai-hero-results', false);
  };
  $('#ai-hero-ask-btn')?.addEventListener('click', () => runAiHeroQuery($('#ai-hero-input')?.value));
  $('#ai-hero-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runAiHeroQuery($('#ai-hero-input')?.value);
  });
  document.querySelectorAll('.ai-hero-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const p = chip.dataset.prompt || '';
      if ($('#ai-hero-input')) $('#ai-hero-input').value = p;
      runAiHeroQuery(p);
    });
  });

  $('#sidebar-lob-quick')?.addEventListener('change', (e) => {
    const val = e.target.value;
    state.selectedLobs = val ? [val] : [];
    renderLobs();
    analyzeWorkbook();
  });

  const globalSearch = $('#global-search-input');
  if (globalSearch) {
    globalSearch.addEventListener('input', (e) => {
      state.quickSearch = e.target.value.trim();
      if ($('#findings-quick-search')) $('#findings-quick-search').value = state.quickSearch;
      state.page = 1;
      renderCards();
    });
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('#global-search-input')?.focus();
    }
  });

  $('#view-table-btn')?.addEventListener('click', () => {
    state.viewMode = 'table';
    $('#view-table-btn')?.classList.add('secondary', 'active');
    $('#view-table-btn')?.classList.remove('ghost');
    $('#view-cards-btn')?.classList.remove('secondary', 'active');
    $('#view-cards-btn')?.classList.add('ghost');
    renderCards();
  });

  $('#view-cards-btn')?.addEventListener('click', () => {
    state.viewMode = 'cards';
    $('#view-cards-btn')?.classList.add('secondary', 'active');
    $('#view-cards-btn')?.classList.remove('ghost');
    $('#view-table-btn')?.classList.remove('secondary', 'active');
    $('#view-table-btn')?.classList.add('ghost');
    renderCards();
  });

  $('#page-prev')?.addEventListener('click', () => {
    if (state.page > 1) { state.page -= 1; renderCards(); }
  });
  $('#page-next')?.addEventListener('click', () => {
    state.page += 1;
    renderCards();
  });

  $('#select-all-findings')?.addEventListener('change', (e) => {
    const checked = e.target.checked;
    document.querySelectorAll('.row-select-cb').forEach(cb => {
      cb.checked = checked;
      if (checked) state.selectedRowIds.add(cb.dataset.id);
      else state.selectedRowIds.delete(cb.dataset.id);
    });
    updateBulkBar();
  });

  $('#bulk-clear-btn')?.addEventListener('click', () => {
    state.selectedRowIds.clear();
    if ($('#select-all-findings')) $('#select-all-findings').checked = false;
    renderCards();
  });

  $('#bulk-approve-btn')?.addEventListener('click', () => {
    const items = Array.from(state.selectedRowIds).map(id => state.cardIndex.get(id)).filter(Boolean);
    if (items.length) submitApprovals(items, true);
  });

  $('#bulk-reject-btn')?.addEventListener('click', () => {
    const items = Array.from(state.selectedRowIds).map(id => state.cardIndex.get(id)).filter(Boolean);
    if (items.length) submitApprovals(items, false);
  });

  $('#bulk-copy-btn')?.addEventListener('click', async () => {
    const items = Array.from(state.selectedRowIds).map(id => state.cardIndex.get(id)).filter(Boolean);
    if (!items.length) return;
    await copyText(items.map(formatFindingForCopy).join('\n\n---\n\n'));
    logActivity(`Copied ${items.length} selected finding(s)`);
    $('#copy-status').textContent = `Copied ${items.length} selected finding(s).`;
    setTimeout(() => { $('#copy-status').textContent = ''; }, 3000);
  });

  $('#bulk-teams-btn')?.addEventListener('click', () => {
    const items = Array.from(state.selectedRowIds).map(id => state.cardIndex.get(id)).filter(Boolean);
    if (!items.length) return;
    openDirectSendModal(items.map(findingToText).join('\n\n---\n\n'));
  });

  $('#quick-export-btn')?.addEventListener('click', () => exportReport('xlsx'));

  const filterClear = $('#filter-clear');
  if (filterClear) filterClear.addEventListener('click', () => {
    state.selectedCategories = [];
    state.quickSearch = '';
    if ($('#findings-quick-search')) $('#findings-quick-search').value = '';
    renderCategoryFilters();
    renderCards();
  });

  const resetBtn = $('#reset-view-btn');
  if (resetBtn) resetBtn.addEventListener('click', resetView);

  const quickSearch = $('#findings-quick-search');
  if (quickSearch) quickSearch.addEventListener('input', (e) => {
    state.quickSearch = e.target.value.trim();
    renderCards();
  });

  const sortSelect = $('#findings-sort');
  if (sortSelect) sortSelect.addEventListener('change', (e) => {
    state.findingsSort = e.target.value;
    renderCards();
  });

  const groupToggle = $('#group-by-agent');
  if (groupToggle) groupToggle.addEventListener('change', (e) => {
    state.groupByAgent = e.target.checked;
    renderCards();
  });

  const copyFormat = $('#copy-format');
  if (copyFormat) copyFormat.addEventListener('change', (e) => {
    state.copyFormat = e.target.value;
  });

  const exportXlsx = $('#export-xlsx');
  if (exportXlsx) exportXlsx.addEventListener('click', () => exportReport('xlsx'));

  const exportCsv = $('#export-csv');
  if (exportCsv) exportCsv.addEventListener('click', () => exportReport('csv'));

  document.querySelectorAll('[data-breakdown]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.breakdownMode = btn.dataset.breakdown;
      document.querySelectorAll('[data-breakdown]').forEach(b => {
        b.classList.toggle('secondary', b === btn);
        b.classList.toggle('active', b === btn);
        b.classList.toggle('ghost', b !== btn);
      });
      renderSummary();
    });
  });

  document.querySelectorAll('#lob-summary-table th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.tableSort.key === key) {
        state.tableSort.dir = state.tableSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.tableSort.key = key;
        state.tableSort.dir = key === 'name' ? 'asc' : 'desc';
      }
      renderSummary();
    });
  });

  const dropZone = $('#drop-zone');
  if (dropZone) {
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        const dt = new DataTransfer();
        dt.items.add(file);
        $('#file-input').files = dt.files;
        $('#file-name-display').textContent = `Selected: ${file.name}`;
        uploadWorkbook();
      }
    });
  }

  document.querySelectorAll('.prompt-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const prompt = chip.dataset.prompt;
      if (!prompt) return;
      addChatMessage('user', prompt);
      askBot(prompt, null, true);
    });
  });

  $('#upload-btn').addEventListener('click', uploadWorkbook);

  $('#file-input').addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (file) {
      const display = $('#file-name-display');
      if (display) display.textContent = `Selected: ${file.name}`;
      uploadWorkbook();
    }
  });

  $('#copy-all').addEventListener('click', async () => {
    const findings = getCurrentFindings();
    if (!findings.length) { $('#copy-status').textContent = 'No visible findings to copy.'; return; }
    const sep = state.copyFormat === 'markdown' ? '\n\n---\n\n' : '\n\n---\n\n';
    const text = findings.map(formatFindingForCopy).join(sep);
    await copyText(text);
    $('#copy-status').textContent = `Copied visible report (${state.copyFormat === 'markdown' ? 'Markdown' : 'Plain Text'}) to clipboard.`;
    setTimeout(() => { $('#copy-status').textContent = ''; }, 3000);
  });

  document.addEventListener('click', async (event) => {
    const dismissBtn = event.target.closest('.card-dismiss-btn');
    if (dismissBtn) { dismissCard(dismissBtn.dataset.id); return; }

    const appBtn = event.target.closest('.row-approve-btn, .spotlight-approve-btn');
    if (appBtn) {
      const f = state.cardIndex.get(appBtn.dataset.id);
      if (f) submitApprovals([f], true);
      return;
    }

    const rejBtn = event.target.closest('.row-reject-btn, .spotlight-reject-btn');
    if (rejBtn) {
      const f = state.cardIndex.get(rejBtn.dataset.id);
      if (f) submitApprovals([f], false);
      return;
    }

    if (event.target.classList.contains('copy-btn')) {
      const id = event.target.dataset.id;
      const finding = state.cardIndex.get(id);
      if (!finding) return;
      await copyText(formatFindingForCopy(finding));
      event.target.textContent = 'Copied!';
      setTimeout(() => { event.target.textContent = 'Copy Message'; }, 2000);
      return;
    }

    if (event.target.classList.contains('teams-card-btn')) {
      const id = event.target.dataset.id;
      const finding = state.cardIndex.get(id);
      if (!finding) return;
      openDirectSendModal(findingToText(finding), finding.tl);
    }
  });
}

/* ---------- Microsoft Teams Integration ---------- */
const DEFAULT_TEAMS_TEMPLATE = `Hi {{tl}},

Here is the attendance summary for your team ({{reportDate}}):
Total exceptions requiring attention: {{count}}

{{findingsList}}

Please review and confirm approval/action in WFM.`;

const teamsConfig = {
  mode: 'graph',
  graphToken: '',
  webhookUrl: '',
  autoScope: 'pending',
  tlTemplate: DEFAULT_TEAMS_TEMPLATE,
  managers: [],
  tlDirectory: {},
  connectedLabel: ''
};

function loadTeamsConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem('sei-teams-config') || '{}');
    if (raw && typeof raw === 'object') {
      Object.assign(teamsConfig, raw);
      if (!teamsConfig.tlTemplate) teamsConfig.tlTemplate = DEFAULT_TEAMS_TEMPLATE;
      if (!Array.isArray(teamsConfig.managers)) teamsConfig.managers = [];
      if (!teamsConfig.tlDirectory || typeof teamsConfig.tlDirectory !== 'object') teamsConfig.tlDirectory = {};
    }
  } catch (e) { /* ignore */ }
  updateTeamsBadge();
}

function saveTeamsConfig() {
  try {
    localStorage.setItem('sei-teams-config', JSON.stringify(teamsConfig));
  } catch (e) { /* ignore */ }
  updateTeamsBadge();
}

function updateTeamsBadge() {
  const badge = $('#teams-status-badge');
  if (!badge) return;
  const configured =
    teamsConfig.mode === 'deeplink' ||
    (teamsConfig.mode === 'graph' && teamsConfig.graphToken) ||
    (teamsConfig.mode === 'webhook' && teamsConfig.webhookUrl);
  badge.textContent = teamsConfig.connectedLabel
    ? `Teams: ${teamsConfig.connectedLabel}`
    : teamsConfig.mode === 'deeplink'
      ? 'Teams: My App'
      : configured
        ? 'Teams: Configured'
        : 'Teams: Setup';
}

function syncTeamsModeFields() {
  const mode = $('#teams-mode')?.value || 'graph';
  $('#teams-graph-fields')?.classList.toggle('hidden', mode !== 'graph');
  $('#teams-webhook-fields')?.classList.toggle('hidden', mode !== 'webhook');
  $('#teams-deeplink-fields')?.classList.toggle('hidden', mode !== 'deeplink');
}

function buildTeamsDeepLink(email, message) {
  return `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(email)}&message=${encodeURIComponent(message)}`;
}

function renderClientTlTemplate(template, vars) {
  return String(template || DEFAULT_TEAMS_TEMPLATE).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

function renderTeamsDirectories() {
  const mgrList = $('#teams-managers-list');
  if (mgrList) {
    if (!teamsConfig.managers.length) {
      mgrList.innerHTML = '<div class="muted" style="font-size:12px;">No managers added yet. Add a manager above for 1-click messaging.</div>';
    } else {
      mgrList.innerHTML = teamsConfig.managers.map((m, idx) => `
        <div class="teams-dir-row">
          <strong>${escapeHtml(m.name)}</strong>
          <span class="muted" style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.target)}</span>
          <button type="button" class="btn ghost small teams-remove-mgr" data-index="${idx}">Remove</button>
        </div>`).join('');
    }
  }

  const tlDir = $('#teams-tl-directory');
  if (tlDir) {
    const tls = state.tls.length ? state.tls : Object.keys(teamsConfig.tlDirectory);
    if (!tls.length) {
      tlDir.innerHTML = '<div class="muted" style="font-size:12px;">Upload an attendance workbook to auto-list Team Leaders here.</div>';
    } else {
      tlDir.innerHTML = tls.map((tl) => `
        <div class="teams-dir-row">
          <span>${escapeHtml(tl)}</span>
          <input type="text" class="quick-search-input teams-tl-input" data-tl="${escapeHtml(tl)}"
            value="${escapeHtml(teamsConfig.tlDirectory[tl] || '')}"
            placeholder="TL Teams email or Webhook URL" />
          <span class="muted" style="font-size:11px;">${teamsConfig.tlDirectory[tl] ? '✓ Mapped' : 'Unmapped'}</span>
        </div>`).join('');
    }
  }
}

function openTeamsModal() {
  if ($('#teams-mode')) $('#teams-mode').value = teamsConfig.mode || 'graph';
  if ($('#teams-graph-token')) $('#teams-graph-token').value = teamsConfig.graphToken || '';
  if ($('#teams-webhook-url')) $('#teams-webhook-url').value = teamsConfig.webhookUrl || '';
  if ($('#teams-tl-template')) $('#teams-tl-template').value = teamsConfig.tlTemplate || DEFAULT_TEAMS_TEMPLATE;
  if ($('#teams-auto-scope')) $('#teams-auto-scope').value = teamsConfig.autoScope || 'pending';
  syncTeamsModeFields();
  renderTeamsDirectories();
  $('#teams-modal')?.classList.remove('hidden');
}

function readTeamsModalInputs() {
  teamsConfig.mode = $('#teams-mode')?.value || 'graph';
  teamsConfig.graphToken = $('#teams-graph-token')?.value.trim() || '';
  teamsConfig.webhookUrl = $('#teams-webhook-url')?.value.trim() || '';
  teamsConfig.tlTemplate = $('#teams-tl-template')?.value || DEFAULT_TEAMS_TEMPLATE;
  teamsConfig.autoScope = $('#teams-auto-scope')?.value || 'pending';
  document.querySelectorAll('.teams-tl-input').forEach((input) => {
    const tl = input.dataset.tl;
    const val = input.value.trim();
    if (tl) {
      if (val) teamsConfig.tlDirectory[tl] = val;
      else delete teamsConfig.tlDirectory[tl];
    }
  });
}

function getUserSavedEmailsKey() {
  const role = state.currentUser ? (state.currentUser.role || 'TL') : 'Admin';
  return `sei-user-emails-${role.toLowerCase()}`;
}

function loadUserSavedEmails() {
  try {
    const list = JSON.parse(localStorage.getItem(getUserSavedEmailsKey()) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}

function renderUserSavedEmailChips() {
  const container = $('#teams-user-saved-emails');
  if (!container) return;
  const emails = loadUserSavedEmails();
  if (!emails.length) {
    container.innerHTML = '<span class="muted" style="font-size:11px;">No saved emails yet. Type an email above and click + Save Email.</span>';
    return;
  }
  container.innerHTML = emails.map(email => `
    <button type="button" class="chip prompt-chip user-saved-email-chip" data-email="${escapeHtml(email)}">${escapeHtml(email)}</button>`).join('');
  container.querySelectorAll('.user-saved-email-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const inp = $('#teams-recipient-custom');
      if (!inp) return;
      const cur = inp.value.trim();
      const email = btn.dataset.email;
      if (!cur) inp.value = email;
      else if (!cur.split(',').map(s => s.trim().toLowerCase()).includes(email.toLowerCase())) {
        inp.value = `${cur}, ${email}`;
      }
    });
  });
}

function openDirectSendModal(prefillMessage, preselectTl = '') {
  const isTlRole = state.currentUser && String(state.currentUser.role || 'TL').toUpperCase() === 'TL';
  if ($('#teams-send-title')) {
    $('#teams-send-title').textContent = isTlRole
      ? 'Send Message to Workforce Team'
      : 'Send Message to Team Leader';
  }
  if ($('#teams-send-direction-label')) {
    $('#teams-send-direction-label').textContent = isTlRole
      ? 'Workforce Team Email(s) — From TL to Workforce'
      : 'Team Leader Email(s) — From Workforce to TL';
  }

  const inp = $('#teams-recipient-custom');
  if (inp) {
    const mapped = preselectTl && teamsConfig.tlDirectory[preselectTl];
    inp.value = mapped && !/^https?:\/\//i.test(mapped) ? mapped : '';
  }
  renderUserSavedEmailChips();

  if ($('#teams-direct-message')) $('#teams-direct-message').value = prefillMessage || '';
  if ($('#teams-send-feedback')) $('#teams-send-feedback').textContent = '';
  $('#teams-send-modal')?.classList.remove('hidden');
}

function initTeamsEvents() {
  $('#teams-open-btn')?.addEventListener('click', openTeamsModal);
  $('#teams-modal-close')?.addEventListener('click', () => $('#teams-modal')?.classList.add('hidden'));
  $('#teams-send-close')?.addEventListener('click', () => $('#teams-send-modal')?.classList.add('hidden'));
  $('#teams-deeplink-close')?.addEventListener('click', () => $('#teams-deeplink-modal')?.classList.add('hidden'));
  $('#teams-mode')?.addEventListener('change', syncTeamsModeFields);

  $('#teams-reset-template')?.addEventListener('click', () => {
    if ($('#teams-tl-template')) $('#teams-tl-template').value = DEFAULT_TEAMS_TEMPLATE;
  });

  document.querySelectorAll('#teams-template-vars .prompt-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const ta = $('#teams-tl-template');
      if (!ta) return;
      const token = chip.dataset.var || '';
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
      ta.focus();
    });
  });

  $('#teams-add-mgr-btn')?.addEventListener('click', () => {
    const name = $('#teams-mgr-name')?.value.trim();
    const target = $('#teams-mgr-target')?.value.trim();
    if (!name || !target) return;
    teamsConfig.managers.push({ name, target });
    $('#teams-mgr-name').value = '';
    $('#teams-mgr-target').value = '';
    saveTeamsConfig();
    renderTeamsDirectories();
  });

  document.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('.teams-remove-mgr');
    if (removeBtn) {
      const idx = Number(removeBtn.dataset.index);
      teamsConfig.managers.splice(idx, 1);
      saveTeamsConfig();
      renderTeamsDirectories();
    }
  });

  $('#teams-test-btn')?.addEventListener('click', async () => {
    readTeamsModalInputs();
    const statusEl = $('#teams-conn-status');
    if (statusEl) statusEl.textContent = 'Testing connection...';
    try {
      const res = await apiFetch('/api/teams/test', {
        method: 'POST',
        body: JSON.stringify({
          mode: teamsConfig.mode,
          graphToken: teamsConfig.graphToken,
          webhookUrl: teamsConfig.webhookUrl
        })
      });
      teamsConfig.connectedLabel = res.account || 'Connected';
      saveTeamsConfig();
      if (statusEl) statusEl.textContent = `✓ Connected: ${teamsConfig.connectedLabel}`;
    } catch (err) {
      teamsConfig.connectedLabel = '';
      saveTeamsConfig();
      if (statusEl) statusEl.textContent = `✕ ${err.message}`;
    }
  });

  $('#teams-save-btn')?.addEventListener('click', () => {
    readTeamsModalInputs();
    saveTeamsConfig();
    renderTeamsDirectories();
    $('#teams-modal')?.classList.add('hidden');
    $('#copy-status').textContent = 'Microsoft Teams settings saved.';
    setTimeout(() => { $('#copy-status').textContent = ''; }, 3000);
  });

  $('#teams-save-user-email-btn')?.addEventListener('click', () => {
    const raw = $('#teams-recipient-custom')?.value.trim() || '';
    const email = raw.split(',')[0].trim();
    if (!email || !email.includes('@')) return;
    const saved = loadUserSavedEmails();
    if (!saved.some(e => e.toLowerCase() === email.toLowerCase())) {
      saved.push(email);
      localStorage.setItem(getUserSavedEmailsKey(), JSON.stringify(saved));
      renderUserSavedEmailChips();
    }
  });

  $('#teams-send-manager-btn')?.addEventListener('click', () => {
    const findings = getCurrentFindings();
    if (!findings.length) {
      $('#copy-status').textContent = 'No visible findings to send.';
      return;
    }
    const text = findings.slice(0, 15).map(findingToText).join('\n\n---\n\n');
    const suffix = findings.length > 15 ? `\n\n...and ${findings.length - 15} more finding(s).` : '';
    openDirectSendModal(text + suffix);
  });

  $('#teams-send-confirm')?.addEventListener('click', async () => {
    const raw = $('#teams-recipient-custom')?.value.trim() || '';
    const targets = [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))];
    const message = $('#teams-direct-message')?.value.trim() || '';
    const feedback = $('#teams-send-feedback');

    if (!message) { if (feedback) feedback.textContent = 'Message cannot be empty.'; return; }
    if (!targets.length) {
      if (feedback) feedback.textContent = 'Please enter at least one email address.';
      return;
    }

    if (feedback) feedback.textContent = `Sending to ${targets.length} recipient(s)...`;
    let sentCount = 0;
    const errors = [];
    const deepLinks = [];

    for (const target of targets) {
      const isWebhook = /^https?:\/\//i.test(target);
      const effectiveMode = isWebhook ? 'webhook' : teamsConfig.mode;

      if (effectiveMode === 'deeplink') {
        const url = buildTeamsDeepLink(target, message);
        deepLinks.push({ target, url });
        sentCount += 1;
        continue;
      }

      const webhookUrl = isWebhook ? target : teamsConfig.webhookUrl;
      const recipientEmail = !isWebhook ? target : '';

      try {
        await apiFetch('/api/teams/send', {
          method: 'POST',
          body: JSON.stringify({
            mode: effectiveMode,
            graphToken: teamsConfig.graphToken,
            webhookUrl,
            recipientEmail,
            title: 'Attendance Notification',
            message
          })
        });
        sentCount += 1;
      } catch (err) {
        errors.push(err.message);
      }
    }

    if (deepLinks.length > 0) {
      window.open(deepLinks[0].url, '_blank', 'noopener');
      if (feedback) {
        if (deepLinks.length === 1 && errors.length === 0) {
          feedback.innerHTML = `✓ Opened Teams chat for <strong>${escapeHtml(deepLinks[0].target)}</strong>. Press Enter in Teams to send!`;
        } else {
          const linksHtml = deepLinks.map((d) =>
            `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener" class="btn secondary small" style="text-decoration:none;">${icon('send')} Open ${escapeHtml(d.target)}</a>`
          ).join(' ');
          feedback.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;"><span>Click to open each chat:</span>${linksHtml}</div>`;
        }
      }
      return;
    }

    if (errors.length === 0) {
      if (feedback) feedback.textContent = `✓ Sent to ${sentCount}/${targets.length} recipient(s)!`;
      setTimeout(() => $('#teams-send-modal')?.classList.add('hidden'), 1200);
    } else {
      if (feedback) feedback.textContent = `Sent ${sentCount}/${targets.length}. Failed: ${errors[0]}`;
    }
  });

  $('#teams-auto-send-btn')?.addEventListener('click', async () => {
    if (!state.uploadId) {
      $('#copy-status').textContent = 'Upload an attendance workbook first.';
      return;
    }
    readTeamsModalInputs();

    if (teamsConfig.mode === 'deeplink') {
      const sourceFindings =
        teamsConfig.autoScope === 'pending'
          ? (state.analysis?.pendingReview || [])
          : teamsConfig.autoScope === 'approved'
            ? (state.analysis?.approvedExceptions || [])
            : (state.analysis?.findings || []);

      const byTl = new Map();
      for (const f of sourceFindings) {
        const tlName = (f.tl || '').trim() || 'Unassigned';
        if (!byTl.has(tlName)) byTl.set(tlName, []);
        byTl.get(tlName).push(f);
      }

      const listEl = $('#teams-deeplink-list');
      if (!listEl) return;
      if (!byTl.size) {
        listEl.innerHTML = '<div class="muted">No findings match the selected Auto-Send scope.</div>';
      } else {
        const reportDate = $('#reportDateValue')?.textContent || 'Today';
        const rows = [];
        for (const [tlName, tlFindings] of byTl.entries()) {
          const email = teamsConfig.tlDirectory[tlName] || '';
          const findingsList = tlFindings.map((f, i) => {
            const diff = f.diffDisplay ? ` (${f.diffDisplay})` : '';
            const app = f.approvalStatus ? ` [Approval: ${f.approvalStatus}]` : '';
            return `${i + 1}. ${f.agentName} — ${f.issue}${diff}${app}\n   Action: ${f.action}`;
          }).join('\n');

          const msg = renderClientTlTemplate(teamsConfig.tlTemplate, {
            tl: tlName,
            count: tlFindings.length,
            reportDate,
            findingsList,
            lob: [...new Set(tlFindings.map((f) => f.lob))].join(', ')
          });

          const isEmail = email && !/^https?:\/\//i.test(email);
          const linkHtml = isEmail
            ? `<a href="${escapeHtml(buildTeamsDeepLink(email, msg))}" target="_blank" rel="noopener" class="btn primary small" style="text-decoration:none;">💬 Open Chat</a>`
            : `<span class="muted" style="font-size:12px;">Map email in Setup</span>`;

          rows.push(`
            <div class="teams-dir-row" style="grid-template-columns: 1fr auto auto;">
              <div>
                <strong>${escapeHtml(tlName)}</strong>
                <div class="muted" style="font-size:12px;">${tlFindings.length} item(s) ${email ? `• ${escapeHtml(email)}` : ''}</div>
              </div>
              <button type="button" class="btn secondary small deeplink-copy-btn" data-msg="${escapeHtml(msg)}">${icon('copy')} Copy</button>
              ${linkHtml}
            </div>`);
        }
        listEl.innerHTML = rows.join('');
        listEl.querySelectorAll('.deeplink-copy-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await copyText(btn.dataset.msg || '');
            btn.textContent = 'Copied!';
            setTimeout(() => { btn.innerHTML = `${icon('copy')} Copy`; }, 1800);
          });
        });
      }
      $('#teams-deeplink-modal')?.classList.remove('hidden');
      return;
    }

    const mappedCount = Object.keys(teamsConfig.tlDirectory).length;
    if (teamsConfig.mode === 'graph' && !mappedCount) {
      openTeamsModal();
      $('#teams-conn-status').textContent = 'Map at least one Team Leader email/webhook before Auto-Send.';
      return;
    }

    $('#copy-status').textContent = 'Sending automated messages to Team Leaders...';
    try {
      const reportDate = $('#reportDateValue')?.textContent || '';
      const res = await apiFetch('/api/teams/auto-send-tl', {
        method: 'POST',
        body: JSON.stringify({
          uploadId: state.uploadId,
          records: state.records,
          fileName: state.fileName,
          lobs: state.selectedLobs,
          tls: state.selectedTls,
          scope: teamsConfig.autoScope,
          mode: teamsConfig.mode,
          graphToken: teamsConfig.graphToken,
          defaultWebhookUrl: teamsConfig.webhookUrl,
          tlDirectory: teamsConfig.tlDirectory,
          template: teamsConfig.tlTemplate,
          reportDate
        })
      });
      const summary = `Auto-Send complete — Sent: ${res.sent.length}, Skipped (unmapped): ${res.skipped.length}, Failed: ${res.failed.length}.`;
      $('#copy-status').textContent = summary;
    } catch (err) {
      $('#copy-status').textContent = `Auto-Send error: ${err.message}`;
    }
  });
}

/* ---------- TL Access & Permissions (Admin Passwordless) ---------- */
const accessStore = {
  users: [],
  tlUsersJson: '[]',
  inviteToken: ''
};

async function loadAccessStore() {
  try {
    const raw = JSON.parse(localStorage.getItem('sei-tl-users-bundle') || '{}');
    if (Array.isArray(raw.users)) accessStore.users = raw.users;
    if (raw.tlUsersJson) accessStore.tlUsersJson = raw.tlUsersJson;
    if (raw.inviteToken) accessStore.inviteToken = raw.inviteToken;
  } catch (e) { /* ignore */ }
  try {
    const res = await fetch('/api/auth/users');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.users) && data.users.length) {
        accessStore.users = data.users;
        accessStore.tlUsersJson = JSON.stringify(data.users);
        saveAccessStore();
      }
    }
  } catch (e) { /* ignore */ }
}

async function loadLatestWorkbook({ force = false, notify = false } = {}) {
  try {
    const res = await fetch('/api/latest');
    if (!res.ok) return;
    const data = await res.json();
    if (!data.available || !Array.isArray(data.records) || !data.records.length) return;

    const latestKey = data.revision || `${data.fileName || ''}::${data.reportDate || ''}::${data.records.length}`;
    if (!force && state.latestRevision === latestKey) return;
    const isNewReport = Boolean(state.latestRevision && state.latestRevision !== latestKey);
    state.latestRevision = latestKey;

    state.uploadId = data.uploadId || 'latest';
    state.fileName = data.fileName || '';
    state.records = data.records || [];
    state.lobs = data.lobs || [];
    state.tls = data.tls || [];
    state.reportDate = data.reportDate || '—';

    if ($('#file-name-display')) $('#file-name-display').textContent = state.fileName;
    if ($('#reportDateValue')) $('#reportDateValue').textContent = state.reportDate;

    loadDismissals(`${state.fileName}::${state.reportDate}`);
    renderWarnings(data.warnings || []);
    renderLobs();
    renderTls();
    renderTeamsDirectories();
    logActivity(`Loaded saved workbook: ${state.fileName}`);
    await analyzeWorkbook();
    if (notify && isNewReport && window.Enterprise) {
      window.Enterprise.toast(`New attendance report loaded: ${state.fileName}`, 'success');
    }
  } catch (e) { /* ignore */ }
}

async function checkForNewWorkbook() {
  if (document.hidden) return;
  try {
    const res = await fetch('/api/latest/meta');
    if (!res.ok) return;
    const meta = await res.json();
    if (!meta.available) return;
    const key = meta.revision || `${meta.fileName || ''}::${meta.reportDate || ''}::${meta.records || 0}`;
    if (key && state.latestRevision && key !== state.latestRevision) {
      await loadLatestWorkbook({ force: true, notify: true });
    }
  } catch (error) { /* keep the loaded report */ }
}

function startWorkbookWatcher() {
  if (state.workbookTimer) clearInterval(state.workbookTimer);
  state.workbookTimer = setInterval(checkForNewWorkbook, 8000);
}

function saveAccessStore() {
  try {
    localStorage.setItem('sei-tl-users-bundle', JSON.stringify(accessStore));
  } catch (e) { /* ignore */ }
}

function applyUserPermissions(user) {
  state.currentUser = user || null;

  if (!user) {
    // Admin mode: no login required, full rights
    $('#nav-access-btn')?.classList.remove('hidden');
    $('#nav-integrations-btn')?.classList.remove('hidden');
    $('#nav-configure-label')?.classList.remove('hidden');
    $('#warnings-bell-btn')?.classList.remove('hidden');
    $('#section-breakdown')?.classList.remove('hidden');
    document.querySelector('.nav-item[data-nav="search"]')?.classList.remove('hidden');
    document.querySelector('.nav-item[data-nav="ai"]')?.classList.remove('hidden');
    document.querySelector('.nav-item[data-nav="reports"]')?.classList.remove('hidden');
    document.querySelector('.nav-item[data-nav="trends"]')?.classList.remove('hidden');
    $('#sidebar-lob-dropdown-btn')?.closest('.sidebar-multi-wrap')?.classList.remove('hidden');
    $('#tl-logout-btn')?.classList.add('hidden');
    updatePersonalizedHeader();
    if (window.Enterprise) window.Enterprise.setBreakdownMode?.('lob');
    setTimeout(() => loadServerNotifications({ quiet: true }), 0);
    return;
  }

  // The test alert is an admin-only tool; remove it after a TL signs in.
  $('#msg-test-alert')?.remove();

  const p = user.permissions || {};
  $('#nav-access-btn')?.classList.add('hidden');
  $('#nav-integrations-btn')?.classList.add('hidden');
  $('#nav-configure-label')?.classList.add('hidden');
  $('#warnings-panel')?.classList.add('hidden');
  $('#warnings-bell-btn')?.classList.remove('hidden');
  $('#tl-logout-btn')?.classList.remove('hidden');

  // Keep comparison charts visible for TLs; they are scoped to the TL's own team.
  $('#section-breakdown')?.classList.toggle('hidden', p.viewOverview === false);
  document.querySelector('.nav-item[data-nav="reports"]')?.classList.toggle('hidden', !p.viewAllTls);
  $('#sidebar-tl-dropdown-btn')?.closest('.sidebar-multi-wrap')?.classList.toggle('hidden', !p.viewAllTls && Boolean(user.assignedTl));
  $('#sidebar-lob-dropdown-btn')?.closest('.sidebar-multi-wrap')?.classList.toggle('hidden', Boolean(user.assignedLob));
  updatePersonalizedHeader();
  if (window.Enterprise) window.Enterprise.setBreakdownMode?.(currentApprovalRole() === 'TL' ? 'tl' : 'lob');

  $('#section-kpis')?.classList.toggle('hidden', p.viewOverview === false);
  $('#section-analytics')?.classList.toggle('hidden', p.viewOverview === false);

  $('.upload-cta')?.classList.toggle('hidden', !p.uploadWorkbook);
  $('a[href="/api/sample"]')?.classList.toggle('hidden', !p.uploadWorkbook);

  $('#copy-all')?.classList.toggle('hidden', p.exportReports === false);
  $('#export-xlsx')?.classList.toggle('hidden', p.exportReports === false);
  $('#export-csv')?.classList.toggle('hidden', p.exportReports === false);
  $('#quick-export-btn')?.classList.toggle('hidden', p.exportReports === false);
  $('#bulk-copy-btn')?.classList.toggle('hidden', p.exportReports === false);

  const allowChat = p.useAiChat !== false;
  document.querySelector('.nav-item[data-nav="search"]')?.classList.toggle('hidden', !allowChat);
  document.querySelector('.nav-item[data-nav="ai"]')?.classList.toggle('hidden', !allowChat);

  const allowTeamsSend = Boolean(p.sendTeams);
  $('#teams-send-manager-btn')?.classList.toggle('hidden', !allowTeamsSend);
  $('#teams-auto-send-btn')?.classList.toggle('hidden', !allowTeamsSend);
  $('#bulk-teams-btn')?.classList.toggle('hidden', !allowTeamsSend);

  const allowTeamsCfg = Boolean(p.manageTeamsSettings);
  $('#teams-open-btn')?.classList.toggle('hidden', !allowTeamsCfg);
  $('#nav-teams-btn')?.classList.toggle('hidden', !allowTeamsCfg);

  if (!p.viewAllTls && user.assignedTl) {
    state.selectedTls = [user.assignedTl];
    $('#tl-list')?.closest('div')?.classList.add('hidden');
  }
  if (user.assignedLob) {
    state.selectedLobs = [user.assignedLob];
    $('#lob-list')?.closest('div')?.classList.add('hidden');
  }
  setTimeout(() => loadServerNotifications({ quiet: true }), 0);
}

function renderAccessUsersList() {
  const container = $('#acc-users-list');
  if (!container) return;

  if ($('#acc-tl-suggestions')) {
    $('#acc-tl-suggestions').innerHTML = state.tls.map(t => `<option value="${escapeHtml(t)}">`).join('');
  }
  if ($('#acc-lob-suggestions')) {
    $('#acc-lob-suggestions').innerHTML = state.lobs.map(l => `<option value="${escapeHtml(l)}">`).join('');
  }

  if (!accessStore.users.length) {
    container.innerHTML = '<div class="muted" style="font-size:12px;">No TL accounts created yet.</div>';
    return;
  }

  container.innerHTML = accessStore.users.map((u, idx) => {
    const isActive = u.active !== false;
    const scope = [u.assignedTl ? `TL: ${u.assignedTl}` : 'All TLs', u.assignedLob ? `LOB: ${u.assignedLob}` : 'All LOBs'].join(' • ');
    const enabledPerms = Object.entries(u.permissions || {}).filter(([, v]) => v).map(([k]) => k).join(', ');
    return `
      <div class="teams-dir-row" style="grid-template-columns: 1fr auto auto auto;">
        <div>
          <strong>${escapeHtml(u.displayName || u.username)}</strong>
          <span class="muted">(@${escapeHtml(u.username)})</span>
          <span class="badge ${isActive ? 'bg-green' : 'bg-red'}" style="margin-left:6px;">${isActive ? 'Active' : 'Disabled'}</span>
          <div class="muted" style="font-size:11px;">${escapeHtml(scope)} • Perms: ${escapeHtml(enabledPerms || 'none')}</div>
        </div>
        <button type="button" class="btn secondary small acc-edit-user" data-index="${idx}">${icon('edit')} Edit</button>
        <button type="button" class="btn ghost small acc-toggle-user" data-index="${idx}">${isActive ? 'Disable' : 'Enable'}</button>
        <button type="button" class="btn ghost small acc-delete-user" data-index="${idx}">Delete</button>
      </div>`;
  }).join('');
}

function renderAccessPageTable() {
  const tbody = $('#access-page-tbody');
  if (!tbody) return;
  if (!accessStore.users.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px;">No users created yet. Click "+ Invite user" to add a TL or WFM user.</td></tr>';
    return;
  }
  tbody.innerHTML = accessStore.users.map((u, idx) => {
    const isActive = u.active !== false;
    const initials = (u.displayName || u.username).split(/\s+/).map(p => p[0] || '').join('').slice(0, 2).toUpperCase();
    const lobScope = [u.assignedLob || '', u.assignedTl || ''].filter(Boolean).join(' • ') || 'All LOBs / TLs';
    const approvalLabel = u.permissions?.viewAllTls ? 'Full review + approve' : 'Team review + approve';
    return `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:10px;">
            <div class="fc-avatar" style="background:var(--primary-light);color:var(--primary);">${escapeHtml(initials || 'TL')}</div>
            <div>
              <strong>${escapeHtml(u.displayName || u.username)}</strong>
              <div class="muted" style="font-size:11px;">@${escapeHtml(u.username)}</div>
            </div>
          </div>
        </td>
        <td>${escapeHtml(u.role || 'TL')}</td>
        <td>${escapeHtml(lobScope)}</td>
        <td>${escapeHtml(approvalLabel)}</td>
        <td><span class="badge ${isActive ? 'bg-green' : 'bg-red'}">${isActive ? 'Active' : 'Disabled'}</span></td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn secondary small acc-edit-user" data-index="${idx}">${icon('edit')} Edit</button>
          <button type="button" class="btn ghost small acc-toggle-user" data-index="${idx}">${isActive ? 'Disable' : 'Enable'}</button>
          <button type="button" class="btn ghost small acc-delete-user" data-index="${idx}">Delete</button>
        </td>
      </tr>`;
  }).join('');
}

async function syncHashedUsers(usersList) {
  const res = await apiFetch('/api/auth/hash-users', {
    method: 'POST',
    body: JSON.stringify({ users: usersList })
  });
  accessStore.users = res.users || [];
  accessStore.tlUsersJson = res.tlUsersJson || '[]';
  accessStore.inviteToken = res.inviteToken || '';
  saveAccessStore();
  renderAccessUsersList();
  renderAccessPageTable();
}

function initAccessControlEvents() {
  const openCreateModal = async () => {
    await loadAccessStore();
    renderAccessUsersList();
    $('#access-modal')?.classList.remove('hidden');
    if (state.records.length > 0) {
      fetch('/api/latest/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uploadId: state.uploadId,
          fileName: state.fileName,
          reportDate: state.reportDate,
          lobs: state.lobs,
          tls: state.tls,
          records: state.records
        })
      }).catch(() => {});
    }
  };

  $('#access-open-create-btn')?.addEventListener('click', openCreateModal);
  $('#access-page-copy-link')?.addEventListener('click', async () => {
    const url = `${window.location.origin}/?tl=1`;
    await copyText(url);
    $('#copy-status').textContent = `✓ Copied short TL link: ${url}`;
  });
  $('#access-page-copy-env')?.addEventListener('click', async () => {
    await copyText(accessStore.tlUsersJson || '[]');
    $('#copy-status').textContent = '✓ Copied TL_USERS_JSON!';
  });

  $('#access-modal-close')?.addEventListener('click', () => $('#access-modal')?.classList.add('hidden'));

  $('#acc-create-btn')?.addEventListener('click', async () => {
    const username = $('#acc-username')?.value.trim();
    const password = $('#acc-password')?.value;
    const displayName = $('#acc-display')?.value.trim() || username;
    const role = $('#acc-role')?.value || 'TL';
    const assignedTl = $('#acc-tl')?.value.trim() || '';
    const assignedLob = $('#acc-lob')?.value.trim() || '';
    const statusEl = $('#acc-status');

    const existing = accessStore.users.find(u => u.username.toLowerCase() === (username || '').toLowerCase());
    if (!username || (!password && !existing)) {
      if (statusEl) statusEl.textContent = 'Username and password are required for new users.';
      return;
    }

    const permissions = {
      viewOverview: Boolean($('#perm-viewOverview')?.checked),
      uploadWorkbook: Boolean($('#perm-uploadWorkbook')?.checked),
      viewAllTls: Boolean($('#perm-viewAllTls')?.checked),
      exportReports: Boolean($('#perm-exportReports')?.checked),
      useAiChat: Boolean($('#perm-useAiChat')?.checked),
      sendTeams: Boolean($('#perm-sendTeams')?.checked),
      manageTeamsSettings: Boolean($('#perm-manageTeamsSettings')?.checked)
    };

    const userRecord = {
      username,
      displayName,
      role,
      assignedTl,
      assignedLob,
      active: existing ? existing.active !== false : true,
      permissions
    };
    if (password) userRecord.password = password;
    else if (existing?.passwordHash) userRecord.passwordHash = existing.passwordHash;

    const updated = [...accessStore.users.filter(u => u.username.toLowerCase() !== username.toLowerCase()), userRecord];

    if (statusEl) statusEl.textContent = 'Saving...';
    try {
      await syncHashedUsers(updated);
      $('#acc-username').value = '';
      $('#acc-password').value = '';
      $('#acc-display').value = '';
      $('#acc-tl').value = '';
      $('#acc-lob').value = '';
      if (statusEl) statusEl.textContent = `✓ Saved TL user "${username}".`;
      logActivity(`Saved TL user "${username}"`);
    } catch (err) {
      if (statusEl) statusEl.textContent = `✕ ${err.message}`;
    }
  });

  document.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.acc-edit-user');
    if (editBtn) {
      const u = accessStore.users[Number(editBtn.dataset.index)];
      if (!u) return;
      if ($('#acc-username')) $('#acc-username').value = u.username || '';
      if ($('#acc-password')) $('#acc-password').value = '';
      if ($('#acc-display')) $('#acc-display').value = u.displayName || '';
      if ($('#acc-role')) $('#acc-role').value = u.role || 'TL';
      if ($('#acc-tl')) $('#acc-tl').value = u.assignedTl || '';
      if ($('#acc-lob')) $('#acc-lob').value = u.assignedLob || '';
      const p = u.permissions || {};
      if ($('#perm-viewOverview')) $('#perm-viewOverview').checked = p.viewOverview !== false;
      if ($('#perm-uploadWorkbook')) $('#perm-uploadWorkbook').checked = Boolean(p.uploadWorkbook);
      if ($('#perm-viewAllTls')) $('#perm-viewAllTls').checked = Boolean(p.viewAllTls);
      if ($('#perm-exportReports')) $('#perm-exportReports').checked = p.exportReports !== false;
      if ($('#perm-useAiChat')) $('#perm-useAiChat').checked = p.useAiChat !== false;
      if ($('#perm-sendTeams')) $('#perm-sendTeams').checked = Boolean(p.sendTeams);
      if ($('#perm-manageTeamsSettings')) $('#perm-manageTeamsSettings').checked = Boolean(p.manageTeamsSettings);
      if ($('#acc-status')) $('#acc-status').textContent = `Editing "${u.username}" — update permissions and click Create / Update (leave password blank to keep current).`;
      $('#access-modal')?.classList.remove('hidden');
      return;
    }

    const toggleBtn = e.target.closest('.acc-toggle-user');
    if (toggleBtn) {
      const idx = Number(toggleBtn.dataset.index);
      const updated = accessStore.users.map((u, i) => i === idx ? { ...u, active: u.active === false } : u);
      await syncHashedUsers(updated);
      return;
    }

    const delBtn = e.target.closest('.acc-delete-user');
    if (delBtn) {
      const idx = Number(delBtn.dataset.index);
      const updated = accessStore.users.filter((_, i) => i !== idx);
      await syncHashedUsers(updated);
    }
  });

  $('#acc-copy-invite')?.addEventListener('click', async () => {
    const url = `${window.location.origin}/?tl=1`;
    await copyText(url);
    $('#acc-status').textContent = `✓ Copied short TL link: ${url}`;
  });

  $('#acc-copy-env')?.addEventListener('click', async () => {
    await copyText(accessStore.tlUsersJson || '[]');
    $('#acc-status').textContent = '✓ Copied TL_USERS_JSON for Vercel Environment Variables!';
  });

  $('#tl-login-submit')?.addEventListener('click', async () => {
    const username = $('#tl-login-username')?.value.trim();
    const password = $('#tl-login-password')?.value;
    const errEl = $('#tl-login-error');
    const params = new URLSearchParams(window.location.search);
    const inviteToken = params.get('invite') || accessStore.inviteToken || '';

    if (errEl) errEl.textContent = '';
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, inviteToken })
      });
      sessionStorage.setItem('sei-tl-session', res.token);
      $('#tl-login-overlay')?.classList.add('hidden');
      applyUserPermissions(res.user);
      logActivity(`Signed in as ${res.user.displayName} (TL)`);
      await loadLatestWorkbook();
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
    }
  });

  $('#tl-login-password')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#tl-login-submit')?.click();
  });

  $('#tl-logout-btn')?.addEventListener('click', () => {
    sessionStorage.removeItem('sei-tl-session');
    window.location.href = `${window.location.origin}/?tl=1`;
  });
}

async function initAuthGate() {
  await loadAccessStore();
  initAccessControlEvents();

  const params = new URLSearchParams(window.location.search);
  const isTlPortal = params.get('tl') === '1' || params.has('invite');
  const savedSession = sessionStorage.getItem('sei-tl-session');

  if (savedSession) {
    try {
      const res = await apiFetch('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ token: savedSession })
      });
      applyUserPermissions(res.user);
      await loadLatestWorkbook();
      return;
    } catch (e) {
      sessionStorage.removeItem('sei-tl-session');
    }
  }

  if (isTlPortal) {
    $('#tl-login-overlay')?.classList.remove('hidden');
    return;
  }

  // Default Admin mode: works immediately without username or password
  applyUserPermissions(null);
  await loadLatestWorkbook();
}

/* ---------- SharePoint Folder Integration ---------- */
const spState = {
  config: {
    siteUrl: 'https://sitel.sharepoint.com/sites/RomaniaWFME',
    folderPath: '/Samsung/WFM/Attendance WFM/2026/12 Dec',
    filePattern: 'Samsung Attendance *.xlsm',
    checkInterval: 'hourly',
    autoImport: true,
    notifyOnFailure: true,
    graphToken: '',
    connected: false
  },
  imports: [],
  timerId: null
};

function updateSharePointPill() {
  const pill = $('#sp-conn-pill');
  if (!pill) return;
  const connected = Boolean(spState.config?.connected);
  pill.textContent = connected ? '● Connected' : '● Disconnected';
  pill.className = `sp-status-pill ${connected ? 'connected' : 'disconnected'}`;
}

function renderSharePointImports() {
  const tbody = $('#sp-imports-tbody');
  if (!tbody) return;
  if (!spState.imports.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="muted" style="text-align:center;">No SharePoint imports yet.</td></tr>';
    return;
  }
  tbody.innerHTML = spState.imports.map((item) => {
    const dt = item.importedAt
      ? new Date(item.importedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
    const isOk = item.status === 'Success';
    return `
      <tr>
        <td><strong>${escapeHtml(item.fileName)}</strong></td>
        <td class="muted">${escapeHtml(dt)}</td>
        <td><span class="badge ${isOk ? 'bg-green' : 'bg-red'}" title="${escapeHtml(item.error || '')}">${escapeHtml(item.status)}</span></td>
      </tr>`;
  }).join('');
}

function populateSharePointForm() {
  const c = spState.config || {};
  if ($('#sp-site-url')) $('#sp-site-url').value = c.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME';
  if ($('#sp-folder-path')) $('#sp-folder-path').value = c.folderPath || '/Samsung/WFM/Attendance WFM/2026/12 Dec';
  if ($('#sp-file-pattern')) $('#sp-file-pattern').value = c.filePattern || 'Samsung Attendance *.xlsm';
  if ($('#sp-check-interval')) $('#sp-check-interval').value = c.checkInterval || 'hourly';
  if ($('#sp-auto-import')) $('#sp-auto-import').checked = c.autoImport !== false;
  if ($('#sp-notify-failure')) $('#sp-notify-failure').checked = c.notifyOnFailure !== false;
  if ($('#sp-graph-token')) $('#sp-graph-token').value = c.graphToken || '';
  if ($('#sp-webhook-endpoint')) {
    $('#sp-webhook-endpoint').textContent = `${window.location.origin}/api/sharepoint/webhook-import`;
  }
  updateSharePointPill();
  renderSharePointImports();
}

function readSharePointForm() {
  return {
    ...spState.config,
    siteUrl: $('#sp-site-url')?.value.trim() || '',
    folderPath: $('#sp-folder-path')?.value.trim() || '/',
    filePattern: $('#sp-file-pattern')?.value.trim() || '*.xlsx',
    checkInterval: $('#sp-check-interval')?.value || 'hourly',
    autoImport: Boolean($('#sp-auto-import')?.checked),
    notifyOnFailure: Boolean($('#sp-notify-failure')?.checked),
    graphToken: $('#sp-graph-token')?.value.trim() || ''
  };
}

async function loadSharePointState() {
  try {
    const local = JSON.parse(localStorage.getItem('sei-sharepoint-config') || 'null');
    if (local) spState.config = { ...spState.config, ...local };
  } catch (e) { /* ignore */ }
  try {
    const res = await fetch('/api/sharepoint/state');
    if (res.ok) {
      const data = await res.json();
      if (data.config) spState.config = { ...spState.config, ...data.config };
      if (Array.isArray(data.imports)) spState.imports = data.imports;
    }
  } catch (e) { /* ignore */ }
  scheduleSharePointAutoCheck();
}

function scheduleSharePointAutoCheck() {
  if (spState.timerId) {
    clearInterval(spState.timerId);
    spState.timerId = null;
  }
  if (state.currentUser) return; // Only Admin runs background SharePoint checks
  if (!spState.config.connected || !spState.config.autoImport) return;
  const intervalMap = { '15m': 15 * 60 * 1000, hourly: 60 * 60 * 1000, '6h': 6 * 60 * 60 * 1000, daily: 24 * 60 * 60 * 1000 };
  const ms = intervalMap[spState.config.checkInterval];
  if (!ms) return;
  spState.timerId = setInterval(() => {
    runSharePointImport(true);
  }, ms);
}

async function runSharePointImport(silent = false) {
  const statusEl = $('#sp-test-status');
  if (!silent && statusEl) statusEl.textContent = 'Importing latest file...';
  try {
    const cfg = silent ? spState.config : readSharePointForm();
    const res = await apiFetch('/api/sharepoint/import', {
      method: 'POST',
      body: JSON.stringify({ config: cfg })
    });
    if (Array.isArray(res.imports)) spState.imports = res.imports;
    spState.config.connected = true;
    localStorage.setItem('sei-sharepoint-config', JSON.stringify(spState.config));

    state.uploadId = res.uploadId;
    state.fileName = res.fileName || '';
    state.records = res.records || [];
    state.lobs = res.lobs || [];
    state.tls = res.tls || [];
    state.reportDate = res.reportDate || '—';

    if ($('#file-name-display')) $('#file-name-display').textContent = state.fileName;
    if ($('#reportDateValue')) $('#reportDateValue').textContent = state.reportDate;
    loadDismissals(`${state.fileName}::${state.reportDate}`);
    renderWarnings(res.warnings || []);
    renderLobs();
    renderTls();
    renderTeamsDirectories();
    await analyzeWorkbook();

    renderSharePointImports();
    updateSharePointPill();
    logActivity(`Imported from SharePoint: ${state.fileName}`);
    if (!silent && statusEl) statusEl.textContent = `✓ Imported ${state.fileName}`;
  } catch (err) {
    await loadSharePointState();
    renderSharePointImports();
    if (!silent && statusEl) statusEl.textContent = `✕ ${err.message}`;
  }
}

function initSharePointEvents() {
  $('#nav-sharepoint-btn')?.addEventListener('click', async () => {
    $('#sidebar')?.classList.remove('open');
    await loadSharePointState();
    populateSharePointForm();
    if ($('#sp-test-status')) $('#sp-test-status').textContent = '';
    $('#sharepoint-modal')?.classList.remove('hidden');
  });

  $('#sp-modal-close')?.addEventListener('click', () => $('#sharepoint-modal')?.classList.add('hidden'));

  $('#sp-test-btn')?.addEventListener('click', async () => {
    const cfg = readSharePointForm();
    const statusEl = $('#sp-test-status');
    if (statusEl) statusEl.textContent = 'Testing connection...';
    try {
      const res = await apiFetch('/api/sharepoint/test', {
        method: 'POST',
        body: JSON.stringify(cfg)
      });
      spState.config = { ...cfg, connected: true };
      updateSharePointPill();
      if (statusEl) {
        statusEl.style.color = 'var(--green)';
        statusEl.textContent = `✓ Connection OK, ${res.filesFound} file(s) found`;
      }
    } catch (err) {
      spState.config.connected = false;
      updateSharePointPill();
      if (statusEl) {
        statusEl.style.color = 'var(--red)';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  });

  $('#sp-import-btn')?.addEventListener('click', () => runSharePointImport(false));

  $('#sp-save-btn')?.addEventListener('click', async () => {
    const cfg = readSharePointForm();
    const statusEl = $('#sp-test-status');
    try {
      const res = await apiFetch('/api/sharepoint/save', {
        method: 'POST',
        body: JSON.stringify({ config: cfg })
      });
      spState.config = res.config || cfg;
      localStorage.setItem('sei-sharepoint-config', JSON.stringify(spState.config));
      scheduleSharePointAutoCheck();
      updateSharePointPill();
      logActivity('Saved SharePoint folder settings');
      if (statusEl) {
        statusEl.style.color = 'var(--green)';
        statusEl.textContent = '✓ Settings saved';
      }
    } catch (err) {
      if (statusEl) {
        statusEl.style.color = 'var(--red)';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  });

  $('#sp-disconnect-btn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/sharepoint/disconnect', { method: 'POST' });
      spState.config = res.config || { ...spState.config, connected: false, autoImport: false, graphToken: '' };
      localStorage.setItem('sei-sharepoint-config', JSON.stringify(spState.config));
      scheduleSharePointAutoCheck();
      populateSharePointForm();
      if ($('#sp-test-status')) $('#sp-test-status').textContent = 'Disconnected.';
    } catch (err) { /* ignore */ }
  });
}

/* ---------- Feedback Centre & Integrations Views ---------- */
const FEEDBACK_TEMPLATES = {
  late_in: `Hi {agent_name},\n\nOur records show a {issue} variance of {minutes} for {lob}.\nPlease confirm the reason for the late arrival and ensure approval is logged with your Team Leader ({tl}).\n\nThanks,\n{signature}`,
  early_out: `Hi {agent_name},\n\nWe noticed an {issue} of {minutes} on your recent shift ({lob}).\nPlease confirm with {tl} whether this early departure was pre-approved.\n\nThanks,\n{signature}`,
  overtime: `Hi {agent_name},\n\nThank you for covering extra time ({minutes} {issue}) in {lob}.\nPlease ensure your overtime justification is documented with {tl}.\n\nThanks,\n{signature}`,
  outage: `Hi {agent_name},\n\nWe recorded {issue} ({minutes}) on your shift in {lob}.\nPlease confirm if this outage was ticketed and approved by {tl}.\n\nThanks,\n{signature}`
};

function getUserSignature() {
  if (state.currentUser) {
    const name = state.currentUser.displayName || state.currentUser.username;
    const role = state.currentUser.role || 'TL';
    return `${name}\n${role}`;
  }
  return 'Admin\nWFM Team';
}

function getAgentEmail(agentName) {
  const key = String(agentName || '').trim().toLowerCase();
  if (!key) return '';
  if (state.rosterEmails[key]) return state.rosterEmails[key];
  const foundKey = Object.keys(state.rosterEmails).find(k => k.includes(key) || key.includes(k));
  return foundKey ? state.rosterEmails[foundKey] : '';
}

function applyRosterCache(roster, count = 0) {
  if (!roster || typeof roster !== 'object') return;
  state.rosterEmails = roster;
  const size = count || Object.keys(roster).length;
  if ($('#fc-roster-badge')) $('#fc-roster-badge').textContent = `Roster: ${size} emails`;
  if ($('#int-roster-count')) $('#int-roster-count').textContent = `${size} emails`;
}

function readRosterLocalCache() {
  try {
    const cached = JSON.parse(localStorage.getItem('samsung-roster-cache') || 'null');
    if (cached?.roster && typeof cached.roster === 'object') {
      applyRosterCache(cached.roster, cached.count || 0);
      return cached;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function saveRosterLocalCache(roster, source = 'SharePoint') {
  try {
    localStorage.setItem('samsung-roster-cache', JSON.stringify({
      at: new Date().toISOString(),
      count: Object.keys(roster || {}).length,
      source,
      roster
    }));
    localStorage.setItem('samsung-roster-last-sync', JSON.stringify({
      at: new Date().toISOString(),
      count: Object.keys(roster || {}).length,
      source
    }));
  } catch (e) { /* storage may be full */ }
}

async function loadRosterEmails() {
  readRosterLocalCache();
  try {
    const res = await fetch('/api/sharepoint/roster');
    if (res.ok) {
      const data = await res.json();
      if (data.roster && typeof data.roster === 'object' && Object.keys(data.roster).length) {
        applyRosterCache(data.roster, data.count || 0);
        saveRosterLocalCache(data.roster, data.source || 'cache');
      }
    }
  } catch (e) { /* cached roster remains available */ }
}

async function autoSyncRosterEmails() {
  const cached = readRosterLocalCache();
  const lastSync = cached?.at ? new Date(cached.at).getTime() : 0;
  if (cached && Date.now() - lastSync < 30 * 60 * 1000) {
    if (window.Enterprise) window.Enterprise.updateRosterStatus({ ok: true, count: cached.count || 0, source: cached.source || 'cache' });
    return;
  }
  try {
    const res = await apiFetch('/api/sharepoint/roster', {
      method: 'POST',
      body: JSON.stringify({ auto: true, listName: 'Samsung Agents Roster' })
    });
    if (res.roster && Object.keys(res.roster).length) {
      applyRosterCache(res.roster, res.count || 0);
      saveRosterLocalCache(res.roster, res.source || 'SharePoint');
      if (window.Enterprise) window.Enterprise.updateRosterStatus({ ok: true, count: res.count || 0, source: res.source || 'SharePoint' });
    } else if (cached) {
      // An empty server cache must not wipe the roster saved on this device.
      applyRosterCache(cached.roster, cached.count || 0);
      if (window.Enterprise) {
        window.Enterprise.updateRosterStatus({
          ok: true,
          count: cached.count || 0,
          source: cached.source || 'cache',
          message: res.warning || ''
        });
      }
    }
  } catch (error) {
    if (window.Enterprise) window.Enterprise.updateRosterStatus({ ok: false, message: error.message });
  }
}

const feedbackState = {
  selectedAgent: null,
  selectedAgents: new Set(),
  channel: 'teams',
  previewMode: false,
  history: []
};

function loadFeedbackHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem('sei-feedback-history') || '[]');
    if (Array.isArray(saved)) feedbackState.history = saved;
  } catch (e) { /* ignore */ }
}

function saveFeedbackHistory() {
  try {
    localStorage.setItem('sei-feedback-history', JSON.stringify(feedbackState.history.slice(0, 100)));
  } catch (e) { /* ignore */ }
}

function getFeedbackAgents() {
  const findings = state.analysis?.findings || [];
  const map = new Map();
  for (const f of findings) {
    const name = f.agentName || 'Unknown';
    if (!map.has(name)) {
      map.set(name, {
        agentName: name,
        lob: f.lob || 'Unspecified',
        tl: f.tl || 'Unassigned',
        items: []
      });
    }
    map.get(name).items.push(f);
  }
  return Array.from(map.values()).sort((a, b) => b.items.length - a.items.length);
}

function renderFeedbackKpis() {
  const sent = feedbackState.history.length;
  const ack = feedbackState.history.filter(h => h.acknowledged).length;
  const awaiting = sent - ack;
  const pct = sent > 0 ? Math.round((ack / sent) * 100) : 0;

  if ($('#fc-sent-count')) $('#fc-sent-count').textContent = sent;
  if ($('#fc-ack-count')) $('#fc-ack-count').textContent = ack;
  if ($('#fc-ack-pct')) $('#fc-ack-pct').textContent = `${pct}%`;
  if ($('#fc-awaiting-count')) $('#fc-awaiting-count').textContent = awaiting;
  if ($('#fc-avg-resp')) $('#fc-avg-resp').textContent = ack > 0 ? '4h 15m' : '—';
  if ($('#fc-subtitle')) {
    $('#fc-subtitle').textContent = `${sent} messages sent, ${ack} acknowledged, ${awaiting} awaiting reply`;
  }
}

function renderFeedbackRecipients() {
  const list = $('#fc-recipients-list');
  if (!list) return;
  const lobFilter = $('#fc-lob-filter')?.value || '';
  const q = ($('#fc-recipient-search')?.value || '').trim().toLowerCase();

  const agents = getFeedbackAgents().filter(a => {
    if (lobFilter && a.lob !== lobFilter) return false;
    if (q && !a.agentName.toLowerCase().includes(q) && !a.lob.toLowerCase().includes(q)) return false;
    return true;
  });

  if (!agents.length) {
    list.innerHTML = '<div class="muted" style="font-size:12px;">No matching recipients found.</div>';
    return;
  }

  if (!feedbackState.selectedAgent || !agents.some(a => a.agentName === feedbackState.selectedAgent.agentName)) {
    feedbackState.selectedAgent = agents[0];
  }

  list.innerHTML = agents.map(a => {
    const active = feedbackState.selectedAgent?.agentName === a.agentName ? 'active' : '';
    const checked = feedbackState.selectedAgents.has(a.agentName) ? 'checked' : '';
    const initials = a.agentName.split(/\s+/).map(p => p[0] || '').join('').slice(0, 2).toUpperCase();
    const email = getAgentEmail(a.agentName);
    return `
      <div class="fc-recipient-item ${active}" data-agent="${escapeHtml(a.agentName)}">
        <input type="checkbox" class="fc-rec-cb" data-agent="${escapeHtml(a.agentName)}" ${checked} />
        <div class="fc-avatar">${escapeHtml(initials || 'AG')}</div>
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(a.agentName)}</div>
          <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(a.lob)}${email ? ` • ${escapeHtml(email)}` : ''}</div>
        </div>
        <span class="badge bg-gray">${a.items.length}</span>
      </div>`;
  }).join('');

  list.querySelectorAll('.fc-rec-cb').forEach(cb => {
    cb.addEventListener('click', e => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (cb.checked) feedbackState.selectedAgents.add(cb.dataset.agent);
      else feedbackState.selectedAgents.delete(cb.dataset.agent);
    });
  });

  list.querySelectorAll('.fc-recipient-item').forEach(el => {
    el.addEventListener('click', () => {
      feedbackState.selectedAgent = agents.find(a => a.agentName === el.dataset.agent) || null;
      renderFeedbackRecipients();
      renderFeedbackHistory();
      updateFeedbackPreview();
    });
  });
}

function interpolateFeedbackText(rawText, agentOverride = null) {
  const agent = agentOverride || feedbackState.selectedAgent;
  const first = agent?.items?.[0] || {};
  const vars = {
    agent_name: agent?.agentName || 'Agent',
    issue: first.issue || 'Attendance Exception',
    minutes: first.diffDisplay || '0 min',
    lob: agent?.lob || 'LOB',
    tl: agent?.tl || 'Team Leader',
    signature: getUserSignature()
  };
  return String(rawText || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => vars[k] ?? '');
}

function updateFeedbackPreview() {
  const body = $('#fc-message-body');
  const preview = $('#fc-message-preview');
  if (!body || !preview) return;
  if (feedbackState.previewMode) {
    preview.textContent = interpolateFeedbackText(body.value);
    preview.classList.remove('hidden');
    body.classList.add('hidden');
  } else {
    preview.classList.add('hidden');
    body.classList.remove('hidden');
  }
}

function renderFeedbackHistory() {
  const title = $('#fc-history-title');
  const list = $('#fc-history-list');
  if (!list) return;
  const agentName = feedbackState.selectedAgent?.agentName || '';
  if (title) title.textContent = agentName ? `Timeline — ${agentName}` : 'Message history';

  const items = (agentName
    ? feedbackState.history.filter(h => h.agentName === agentName)
    : feedbackState.history)
    .slice()
    .sort((a, b) => new Date(b.sentAt || 0) - new Date(a.sentAt || 0));

  if (!items.length) {
    list.innerHTML = `<div class="muted" style="font-size:12px;">No feedback messages sent${agentName ? ` for ${escapeHtml(agentName)}` : ''} yet. Select an agent to see their sent and received timeline.</div>`;
    return;
  }

  const fmt = (iso) => iso
    ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';

  list.innerHTML = `<div class="fc-timeline">${items.map((h) => {
    const sentAt = h.sentAt || h.at || h.createdAt || null;
    const ackAt = h.acknowledgedAt || (h.acknowledged ? sentAt : null);
    return `
      <div class="fc-timeline-item">
        <div class="fc-timeline-rail">
          <span class="fc-timeline-dot sent"></span>
          <span class="fc-timeline-line"></span>
          <span class="fc-timeline-dot ${ackAt ? 'received' : 'pending'}"></span>
        </div>
        <div class="fc-timeline-content">
          <div class="fc-timeline-head">
            <strong>${escapeHtml(h.subject)}</strong>
            <span class="badge bg-gray">${escapeHtml(String(h.channel || 'teams').toUpperCase())}</span>
          </div>
          <div class="fc-timeline-row">
            <span class="fc-timeline-label sent">Sent</span>
            <span class="fc-timeline-time">${escapeHtml(fmt(sentAt))}</span>
          </div>
          <div class="fc-timeline-row">
            <span class="fc-timeline-label ${ackAt ? 'received' : 'pending'}">${ackAt ? 'Received' : 'Awaiting'}</span>
            <span class="fc-timeline-time">${ackAt ? escapeHtml(fmt(ackAt)) : 'No acknowledgement yet'}</span>
          </div>
          ${!h.acknowledged ? `<button type="button" class="btn ghost small fc-ack-btn" data-id="${escapeHtml(h.id)}">${icon('check')} Mark received</button>` : ''}
        </div>
      </div>`;
  }).join('')}</div>`;

  list.querySelectorAll('.fc-ack-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = feedbackState.history.find(h => h.id === btn.dataset.id);
      if (target) {
        target.acknowledged = true;
        target.acknowledgedAt = new Date().toISOString();
        saveFeedbackHistory();
        renderFeedbackKpis();
        renderFeedbackHistory();
      }
    });
  });
}

function renderFeedbackView() {
  const lobSel = $('#fc-lob-filter');
  if (lobSel) {
    const cur = lobSel.value;
    lobSel.innerHTML = '<option value="">All LOBs</option>' + state.lobs.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
    if (cur && state.lobs.includes(cur)) lobSel.value = cur;
  }
  const body = $('#fc-message-body');
  if (body && !body.value.trim()) {
    body.value = FEEDBACK_TEMPLATES.late_in;
  }
  renderFeedbackKpis();
  renderFeedbackRecipients();
  renderFeedbackHistory();
  updateFeedbackPreview();
}

function initFeedbackCentre() {
  loadFeedbackHistory();
  $('#fc-sync-roster-btn')?.addEventListener('click', async () => {
    const statusEl = $('#fc-send-status');
    if (statusEl) statusEl.textContent = 'Syncing Samsung Agents Roster from SharePoint...';
    try {
      const res = await apiFetch('/api/sharepoint/roster', {
        method: 'POST',
        body: JSON.stringify({
          siteUrl: spState.config?.siteUrl || 'https://sitel.sharepoint.com/sites/RomaniaWFME',
          listName: 'Samsung Agents Roster',
          graphToken: spState.config?.graphToken || teamsConfig.graphToken || ''
        })
      });
      state.rosterEmails = res.roster || {};
      applyRosterCache(res.roster || {}, res.count || 0);
      saveRosterLocalCache(res.roster || {}, res.source || 'SharePoint');
      renderFeedbackRecipients();
      if (statusEl) statusEl.textContent = `✓ Synced ${res.count || 0} agent emails from SharePoint Roster.`;
    } catch (err) {
      if (statusEl) statusEl.textContent = `✕ ${err.message}`;
    }
  });

  $('#fc-lob-filter')?.addEventListener('change', renderFeedbackRecipients);
  $('#fc-recipient-search')?.addEventListener('input', renderFeedbackRecipients);

  $('#fc-select-all')?.addEventListener('change', (e) => {
    const checked = e.target.checked;
    document.querySelectorAll('.fc-rec-cb').forEach(cb => {
      cb.checked = checked;
      if (checked) feedbackState.selectedAgents.add(cb.dataset.agent);
      else feedbackState.selectedAgents.delete(cb.dataset.agent);
    });
  });

  $('#fc-mode-edit')?.addEventListener('click', () => {
    feedbackState.previewMode = false;
    $('#fc-mode-edit')?.classList.add('secondary', 'active');
    $('#fc-mode-edit')?.classList.remove('ghost');
    $('#fc-mode-preview')?.classList.remove('secondary', 'active');
    $('#fc-mode-preview')?.classList.add('ghost');
    updateFeedbackPreview();
  });

  $('#fc-mode-preview')?.addEventListener('click', () => {
    feedbackState.previewMode = true;
    $('#fc-mode-preview')?.classList.add('secondary', 'active');
    $('#fc-mode-preview')?.classList.remove('ghost');
    $('#fc-mode-edit')?.classList.remove('secondary', 'active');
    $('#fc-mode-edit')?.classList.add('ghost');
    updateFeedbackPreview();
  });

  $('#fc-template-select')?.addEventListener('change', (e) => {
    const tpl = FEEDBACK_TEMPLATES[e.target.value];
    if (tpl && $('#fc-message-body')) {
      $('#fc-message-body').value = tpl;
      updateFeedbackPreview();
    }
  });

  document.querySelectorAll('.fc-use-tpl').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.tpl;
      if ($('#fc-template-select')) $('#fc-template-select').value = key;
      if ($('#fc-message-body')) $('#fc-message-body').value = FEEDBACK_TEMPLATES[key] || '';
      updateFeedbackPreview();
    });
  });

  document.querySelectorAll('#fc-var-chips .prompt-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const ta = $('#fc-message-body');
      if (!ta) return;
      const v = chip.dataset.var || '';
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + v + ta.value.slice(end);
      updateFeedbackPreview();
    });
  });

  document.querySelectorAll('.fc-channel-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      feedbackState.channel = btn.dataset.channel;
      document.querySelectorAll('.fc-channel-btn').forEach(b => {
        b.classList.toggle('secondary', b === btn);
        b.classList.toggle('active', b === btn);
        b.classList.toggle('ghost', b !== btn);
      });
    });
  });

  $('#fc-save-draft')?.addEventListener('click', () => {
    localStorage.setItem('sei-feedback-draft', $('#fc-message-body')?.value || '');
    if ($('#fc-send-status')) $('#fc-send-status').textContent = '✓ Draft saved.';
  });

  $('#fc-new-btn')?.addEventListener('click', () => {
    if ($('#fc-message-body')) $('#fc-message-body').value = FEEDBACK_TEMPLATES.late_in;
    if ($('#fc-send-status')) $('#fc-send-status').textContent = '';
    updateFeedbackPreview();
  });

  $('#fc-send-btn')?.addEventListener('click', async () => {
    const raw = $('#fc-message-body')?.value || '';
    const statusEl = $('#fc-send-status');
    if (!raw.trim()) {
      if (statusEl) statusEl.textContent = 'Message cannot be empty.';
      return;
    }

    const allAgents = getFeedbackAgents();
    const targetNames = feedbackState.selectedAgents.size
      ? Array.from(feedbackState.selectedAgents)
      : (feedbackState.selectedAgent ? [feedbackState.selectedAgent.agentName] : []);

    if (!targetNames.length) {
      if (statusEl) statusEl.textContent = 'Select at least one recipient.';
      return;
    }

    const targetAgents = targetNames.map(n => allAgents.find(a => a.agentName === n) || { agentName: n, lob: '', tl: '', items: [] });

    if (feedbackState.channel === 'copy') {
      const combined = targetAgents.map(a => interpolateFeedbackText(raw, a)).join('\n\n---\n\n');
      await copyText(combined);
      if (statusEl) statusEl.textContent = `✓ Copied feedback for ${targetAgents.length} agent(s).`;
    } else if (feedbackState.channel === 'outlook') {
      const first = targetAgents[0];
      const emails = targetAgents.map(a => getAgentEmail(a.agentName)).filter(Boolean).join(',');
      const msg = interpolateFeedbackText(raw, first);
      const outlookUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(emails)}&subject=${encodeURIComponent(`Attendance Feedback - ${first.agentName}`)}&body=${encodeURIComponent(msg)}`;
      window.open(outlookUrl, '_blank', 'noopener');
      if (statusEl) statusEl.textContent = emails ? `✓ Opened Outlook Web for ${emails}` : '✓ Opened Outlook Web (no roster email matched; enter To address).';
    } else if (feedbackState.channel === 'email') {
      const first = targetAgents[0];
      const emails = targetAgents.map(a => getAgentEmail(a.agentName)).filter(Boolean).join(',');
      const msg = interpolateFeedbackText(raw, first);
      window.location.href = `mailto:${encodeURIComponent(emails)}?subject=${encodeURIComponent(`Attendance Feedback - ${first.agentName}`)}&body=${encodeURIComponent(msg)}`;
      if (statusEl) statusEl.textContent = emails ? `✓ Opened Mail App for ${emails}` : '✓ Opened Mail App.';
    } else {
      const first = targetAgents[0];
      const emails = targetAgents.map(a => getAgentEmail(a.agentName)).filter(Boolean);
      const msg = interpolateFeedbackText(raw, first);
      openDirectSendModal(msg, first.tl || '');
      if (emails.length && $('#teams-recipient-custom')) {
        $('#teams-recipient-custom').value = emails.join(', ');
      }
      if (statusEl) statusEl.textContent = '✓ Opened Teams Send dialog with agent email(s).';
    }

    const nowLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    for (const agent of targetAgents) {
      feedbackState.history.unshift({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        agentName: agent.agentName,
        dateLabel: nowLabel,
        sentAt: new Date().toISOString(),
        acknowledgedAt: $('#fc-require-ack')?.checked ? null : new Date().toISOString(),
        channel: feedbackState.channel,
        subject: $('#fc-template-select')?.selectedOptions?.[0]?.textContent || 'Feedback',
        acknowledged: !$('#fc-require-ack')?.checked
      });
    }
    saveFeedbackHistory();
    renderFeedbackKpis();
    renderFeedbackHistory();
    logActivity(`Sent feedback to ${targetAgents.length} recipient(s) via ${feedbackState.channel}`);
  });
}

function renderIntegrationsView() {
  if ($('#int-excel-status')) {
    $('#int-excel-status').textContent = state.fileName ? 'Connected' : 'Ready';
    if ($('#int-excel-meta')) {
      $('#int-excel-meta').textContent = state.fileName ? `Loaded: ${state.fileName} (${state.records.length} rows)` : 'Upload .xlsx or .xlsm attendance files directly';
    }
  }

  const spConnected = Boolean(spState.config?.connected);
  if ($('#int-sp-status')) {
    $('#int-sp-status').textContent = spConnected ? 'Connected' : 'Disconnected';
    $('#int-sp-status').className = `badge ${spConnected ? 'bg-green' : 'bg-gray'}`;
  }
  if ($('#int-sp-meta')) {
    $('#int-sp-meta').textContent = spState.config?.folderPath || 'Sync RomaniaWFME attendance workbooks';
  }

  const teamsOk = Boolean(teamsConfig.connectedLabel || teamsConfig.webhookUrl || teamsConfig.graphToken || teamsConfig.mode === 'deeplink');
  if ($('#int-teams-status')) {
    $('#int-teams-status').textContent = teamsConfig.connectedLabel ? 'Connected' : (teamsOk ? 'Configured' : 'Not configured');
    $('#int-teams-status').className = `badge ${teamsOk ? 'bg-green' : 'bg-gray'}`;
  }

  if ($('#int-users-count')) {
    $('#int-users-count').textContent = `${accessStore.users.length} user(s)`;
  }

  renderAuditLog();
}

function renderAuditLog() {
  const tbody = $('#audit-log-tbody');
  if (!tbody) return;
  const q = ($('#audit-search')?.value || '').trim().toLowerCase();
  const rows = state.activityLog.filter(item => !q || item.text.toLowerCase().includes(q));
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;">No audit events recorded yet.</td></tr>';
    return;
  }
  const actor = state.currentUser ? state.currentUser.displayName : 'Admin';
  tbody.innerHTML = rows.map(r => `
    <tr>
      <td>${escapeHtml(r.time)}</td>
      <td>${escapeHtml(actor)}</td>
      <td>System / Action</td>
      <td>${escapeHtml(r.text)}</td>
    </tr>`).join('');
}

function initIntegrationsView() {
  $('#int-refresh-btn')?.addEventListener('click', renderIntegrationsView);
  $('#int-sp-configure')?.addEventListener('click', () => {
    loadSharePointState().then(() => { populateSharePointForm(); $('#sharepoint-modal')?.classList.remove('hidden'); });
  });
  $('#int-sp-test')?.addEventListener('click', () => {
    loadSharePointState().then(() => { populateSharePointForm(); $('#sharepoint-modal')?.classList.remove('hidden'); $('#sp-test-btn')?.click(); });
  });
  $('#int-teams-configure')?.addEventListener('click', openTeamsModal);
  $('#int-teams-test')?.addEventListener('click', () => { openTeamsModal(); $('#teams-test-btn')?.click(); });
  $('#int-excel-test')?.addEventListener('click', () => {
    alert(state.fileName ? `Workbook OK: ${state.fileName} (${state.records.length} rows loaded)` : 'No workbook loaded yet.');
  });
  $('#int-users-configure')?.addEventListener('click', () => $('#nav-access-btn')?.click());
  $('#int-cloud-sync')?.addEventListener('click', async () => {
    if (!state.records.length) { alert('Upload a workbook first.'); return; }
    await fetch('/api/latest/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId: state.uploadId, fileName: state.fileName, reportDate: state.reportDate, lobs: state.lobs, tls: state.tls, records: state.records })
    });
    logActivity('Synced workbook to GitHub cloud data branch');
    renderAuditLog();
  });
  $('#int-copy-ps')?.addEventListener('click', async () => {
    const cmd = `powershell -ExecutionPolicy Bypass -File "C:\\Users\\mabde121\\Downloads\\Att-Dashboard-main\\Att-Dashboard-main\\att dashboard\\attendance-bot\\sync-onedrive.ps1" -DashboardUrl "${window.location.origin}"`;
    await copyText(cmd);
    logActivity('Copied OneDrive PowerShell sync command');
    renderAuditLog();
  });
  $('#audit-search')?.addEventListener('input', renderAuditLog);
  $('#audit-export-csv')?.addEventListener('click', () => {
    const csv = ['Time,User,Details', ...state.activityLog.map(r => `"${r.time}","Admin","${r.text.replace(/"/g, '""')}"`)].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'audit-log.csv';
    a.click();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initTabs();
  initEvents();
  loadTeamsConfig();
  initTeamsEvents();
  loadSharePointState();
  initSharePointEvents();
  loadApprovals();
  loadRosterEmails();
  autoSyncRosterEmails();
  initFeedbackCentre();
  initIntegrationsView();
  initAuthGate();
  renderLobs();
  renderTls();
  renderSummary();
  renderCategoryFilters();
  renderCards();
  startServerNotificationPolling();
  startWorkbookWatcher();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkForNewWorkbook();
  });
});
