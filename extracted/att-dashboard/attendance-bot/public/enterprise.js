/* Samsung Attendance — workspace features: search, breakdown charts, messages, reports, trends, roster. */
(function () {
  const E = (window.Enterprise = window.Enterprise || {});
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const esc = (value) => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

  const USER = () => (state.currentUser?.displayName || state.currentUser?.username || 'Mohamed Abdelkhaleq');
  const ROLE = () => String(state.currentUser?.role || 'WFM').toUpperCase();

  /* ---------- Shared UI ---------- */
  E.toast = function toast(message, type = 'info') {
    const stack = $('#app-toast-stack');
    if (!stack) return;
    const node = document.createElement('div');
    node.className = `app-toast ${type}`;
    node.innerHTML = `<span class="app-toast-dot"></span><span>${esc(message)}</span>`;
    stack.appendChild(node);
    setTimeout(() => node.classList.add('out'), 3200);
    setTimeout(() => node.remove(), 3700);
  };

  function openModal({ title, subtitle = '', body = '', width = 560 }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop enterprise-modal';
    backdrop.innerHTML = `
      <div class="modal-card" style="max-width:${width}px;">
        <div class="modal-header">
          <div>
            ${subtitle ? `<div class="breadcrumb" style="margin-bottom:2px;">${esc(subtitle)}</div>` : ''}
            <h2>${esc(title)}</h2>
          </div>
          <button type="button" class="btn ghost small icon-only-btn" aria-label="Close">
            <svg class="ico" aria-hidden="true"><use href="#i-x"></use></svg>
          </button>
        </div>
        <div class="modal-body">${body}</div>
      </div>`;
    document.body.appendChild(backdrop);
    const close = () => backdrop.remove();
    backdrop.querySelector('button[aria-label="Close"]').addEventListener('click', close);
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
    return { backdrop, close };
  }

  /* ---------- Clock & weather ---------- */
  const WEATHER_CODES = {
    0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy showers', 95: 'Thunderstorm',
    96: 'Thunderstorm', 99: 'Thunderstorm'
  };

  function renderClock() {
    const now = new Date();
    if ($('#ctx-date')) $('#ctx-date').textContent = now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    if ($('#ctx-time')) $('#ctx-time').textContent = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  async function loadWeather() {
    try {
      const res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=44.4268&longitude=26.1025&current=temperature_2m,weather_code&timezone=Europe%2FBucharest');
      if (!res.ok) throw new Error('weather unavailable');
      const data = await res.json();
      const temp = Math.round(data?.current?.temperature_2m);
      const label = WEATHER_CODES[data?.current?.weather_code] || 'Weather';
      const text = Number.isFinite(temp) ? `${temp}°C · ${label} · Bucharest` : `${label} · Bucharest`;
      if ($('#ctx-weather-text')) $('#ctx-weather-text').textContent = text;
    } catch (error) {
      if ($('#ctx-weather-text')) $('#ctx-weather-text').textContent = 'Weather unavailable · Bucharest';
    }
  }

  function initClock() {
    renderClock();
    setInterval(renderClock, 1000);
    loadWeather();
    setInterval(loadWeather, 20 * 60 * 1000);
  }

  /* ---------- Agent Search ---------- */
  const searchState = { query: '', busy: false, lastCards: [] };

  function agentRows() {
    const findings = state.analysis?.findings || [];
    const map = new Map();
    for (const finding of findings) {
      const key = finding.agentName || 'Unknown';
      if (!map.has(key)) {
        map.set(key, {
          agentName: key, lob: finding.lob, tl: finding.tl, agentId: finding.agentId,
          hrId: finding.hrId, findings: []
        });
      }
      map.get(key).findings.push(finding);
    }
    for (const record of state.records || []) {
      const key = record.agentName || 'Unknown';
      if (!map.has(key)) {
        map.set(key, {
          agentName: key, lob: record.lob, tl: record.tl, agentId: record.agentId,
          hrId: record.hrId, findings: []
        });
      }
    }
    return [...map.values()].sort((a, b) => a.agentName.localeCompare(b.agentName));
  }

  function renderBrowseAgents() {
    const list = $('#search-browse-list');
    if (!list) return;
    const q = ($('#search-browse-filter')?.value || '').trim().toLowerCase();
    const rows = agentRows().filter((agent) =>
      !q || agent.agentName.toLowerCase().includes(q) || String(agent.lob || '').toLowerCase().includes(q)
    );
    if (!rows.length) {
      list.innerHTML = '<div class="muted" style="font-size:12px;">No agents loaded. Upload a workbook to search the roster.</div>';
      return;
    }
    list.innerHTML = rows.slice(0, 60).map((agent) => `
      <button type="button" class="search-browse-item" data-agent="${esc(agent.agentName)}">
        <span class="search-browse-avatar">${esc(agent.agentName.split(/\s+/).map((p) => p[0] || '').join('').slice(0, 2).toUpperCase() || 'AG')}</span>
        <span class="search-browse-copy">
          <strong>${esc(agent.agentName)}</strong>
          <small>${esc(agent.lob || 'Unassigned')}${agent.tl ? ` · ${esc(agent.tl)}` : ''}</small>
        </span>
        <span class="badge bg-${agent.findings.length ? 'orange' : 'gray'}">${agent.findings.length}</span>
      </button>`).join('');

    list.querySelectorAll('.search-browse-item').forEach((button) => {
      button.addEventListener('click', () => openAgentDetail(button.dataset.agent));
    });
  }

  function openAgentDetail(agentName) {
    const agent = agentRows().find((item) => item.agentName === agentName);
    if (!agent) return;
    const rows = agent.findings.map((f) => `
      <div class="agent-detail-row">
        <div>
          <span class="badge bg-${esc(f.color || 'gray')}">${esc(f.issue)}</span>
          <span class="badge bg-gray">${esc(f.approvalStatus || 'N/A')}</span>
        </div>
        <div class="muted" style="font-size:12px;">Scheduled ${esc(f.scheduled || '—')} · Actual ${esc(f.actual || '—')} · ${esc(f.diffDisplay || '')}</div>
      </div>`).join('') || '<div class="muted">No exceptions recorded for this agent.</div>';
    openModal({
      title: agent.agentName,
      subtitle: 'Agent detail',
      body: `
        <div class="agent-detail-meta">
          <div><span class="field-label">LOB</span><div>${esc(agent.lob || '—')}</div></div>
          <div><span class="field-label">Team Leader</span><div>${esc(agent.tl || '—')}</div></div>
          <div><span class="field-label">Agent ID</span><div>${esc(agent.agentId || agent.hrId || '—')}</div></div>
          <div><span class="field-label">Findings</span><div>${agent.findings.length}</div></div>
        </div>
        <div class="agent-detail-list">${rows}</div>
        <div class="card-actions-row" style="margin-top:12px;">
          <button type="button" class="btn secondary small" data-msg-agent="${esc(agent.agentName)}">
            <svg class="ico" aria-hidden="true"><use href="#i-message"></use></svg> Message TL
          </button>
          <button type="button" class="btn ghost small" data-feedback-agent="${esc(agent.agentName)}">Open in Feedback Centre</button>
        </div>`
    });
    $$('.enterprise-modal [data-msg-agent]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('.enterprise-modal').forEach((m) => m.remove());
        switchMainView('messages');
        const tl = agent.tl || 'WFM Desk';
        E.openThreadFor(tl);
      });
    });
    $$('.enterprise-modal [data-feedback-agent]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('.enterprise-modal').forEach((m) => m.remove());
        switchMainView('feedback');
      });
    });
  }

  function renderSearchResults(answer, query) {
    const container = $('#search-results');
    const meta = $('#search-result-meta');
    if (!container) return;
    searchState.lastCards = answer.cards || [];
    if (meta) {
      meta.textContent = answer.cards?.length
        ? `${answer.cards.length} finding(s) across ${new Set(answer.cards.map((c) => c.agentName)).size} agent(s)`
        : query ? `Results for “${query}”` : 'Search to see agents and findings.';
    }

    if (!answer.cards?.length && !answer.text) {
      container.innerHTML = '<div class="empty">No matches. Try an agent name, employee ID, LOB, TL, or an issue such as “late” or “overtime”.</div>';
      return;
    }

    if (answer.candidates?.length) {
      container.innerHTML = `
        <div class="search-answer">${esc(answer.text || 'Multiple agents matched. Pick one:')}</div>
        <div class="search-candidates">${answer.candidates.map((name) => `<button type="button" class="chip search-candidate" data-name="${esc(name)}">${esc(name)}</button>`).join('')}</div>`;
      container.querySelectorAll('.search-candidate').forEach((button) => {
        button.addEventListener('click', () => runSearch(`Show all attendance exceptions for ${button.dataset.name}`));
      });
      return;
    }

    const text = answer.text ? `<div class="search-answer">${esc(answer.text)}</div>` : '';
    if (!answer.cards?.length) {
      container.innerHTML = text;
      return;
    }

    const grouped = new Map();
    for (const card of answer.cards) {
      if (!grouped.has(card.agentName)) grouped.set(card.agentName, []);
      grouped.get(card.agentName).push(card);
    }

    container.innerHTML = text + [...grouped.entries()].map(([name, cards]) => {
      const first = cards[0];
      const issues = [...new Set(cards.map((card) => card.issue))];
      return `
        <div class="search-result-card">
          <div class="search-result-head">
            <div>
              <div class="search-result-name">${esc(name)}</div>
              <div class="muted" style="font-size:11.5px;">${esc(first.lob || '—')}${first.tl ? ` · TL ${esc(first.tl)}` : ''}${first.agentId ? ` · ID ${esc(first.agentId)}` : ''}</div>
            </div>
            <span class="badge bg-orange">${cards.length} finding(s)</span>
          </div>
          <div class="search-result-badges">${issues.map((issue) => `<span class="badge bg-gray">${esc(issue)}</span>`).join('')}</div>
          <div class="search-result-rows">
            ${cards.slice(0, 4).map((card) => `<div class="muted" style="font-size:11.5px;">${esc(card.actual || '—')} vs ${esc(card.scheduled || '—')} · ${esc(card.diffDisplay || '')}</div>`).join('')}
          </div>
          <button type="button" class="btn ghost small search-open-agent" data-agent="${esc(name)}">View agent</button>
        </div>`;
    }).join('');

    container.querySelectorAll('.search-open-agent').forEach((button) => {
      button.addEventListener('click', () => openAgentDetail(button.dataset.agent));
    });
  }

  async function runSearch(query) {
    const clean = String(query || '').trim();
    if (!clean) return;
    const container = $('#search-results');
    if (!state.uploadId) {
      if (container) container.innerHTML = '<div class="empty">Upload an attendance workbook first, then search by agent, LOB, TL, or issue.</div>';
      return;
    }
    searchState.busy = true;
    if (container) container.innerHTML = '<div class="search-loading"><span class="live-dot"></span> Searching the workbook…</div>';
    try {
      const answer = await apiFetch('/api/ask', {
        method: 'POST',
        body: JSON.stringify({
          uploadId: state.uploadId,
          records: state.records,
          question: clean,
          lobs: state.selectedLobs,
          tls: state.selectedTls,
          context: state.chatContext
        })
      });
      searchState.query = clean;
      renderSearchResults(answer, clean);
    } catch (error) {
      if (container) container.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    } finally {
      searchState.busy = false;
    }
  }

  E.renderSearchView = function renderSearchView() {
    renderBrowseAgents();
    if ($('#search-agent-count')) {
      const count = agentRows().length;
      $('#search-agent-count').textContent = `${count} agents`;
    }
  };

  /* ---------- Breakdown charts ---------- */
  const METRICS = {
    exceptions: { label: 'All exceptions', color: 'var(--primary)', key: 'exceptions' },
    lateIn: { label: 'Late IN', color: 'var(--red)', key: 'lateIn' },
    earlyOut: { label: 'Early OUT', color: 'var(--orange)', key: 'earlyOut' },
    overtime: { label: 'Overtime', color: 'var(--blue)', key: 'overtime' },
    lateBreaks: { label: 'Late breaks', color: 'var(--purple)', key: 'lateBreaks' },
    outage: { label: 'Outage', color: 'var(--gray)', key: 'outage' }
  };

  function groupRows() {
    const summary = state.analysis?.summary || {};
    const isTl = state.breakdownMode === 'tl';
    const rows = isTl ? (summary.byTl || []) : (summary.byLob || []);
    return rows
      .map((row) => ({ ...row, name: isTl ? (row.tl || 'Unassigned') : (row.lob || 'Unspecified') }))
      .filter((row) => row.name);
  }

  E.renderBreakdownView = function renderBreakdownView() {
    const rows = groupRows();
    const metric = METRICS[$('#breakdown-metric')?.value || 'exceptions'] || METRICS.exceptions;
    const container = $('#breakdown-charts');
    if (!container) return;

    if (!rows.length) {
      if ($('#breakdown-kpis')) $('#breakdown-kpis').innerHTML = '<div class="muted" style="padding:14px;">Upload a workbook to compare LOBs and Team Leaders.</div>';
      container.innerHTML = '<div class="muted">No breakdown data available yet.</div>';
      if ($('#team-mix-chart')) $('#team-mix-chart').innerHTML = '<div class="muted" style="font-size:12px;">No issue-mix data yet.</div>';
      if ($('#team-risk-list')) $('#team-risk-list').innerHTML = '<div class="muted" style="font-size:12px;">No agents to rank yet.</div>';
      return;
    }

    const valueOf = (row) => Number(row[metric.key] || 0);
    const values = rows.map(valueOf);
    const max = Math.max(1, ...values);
    const avg = values.reduce((sum, value) => sum + value, 0) / values.length;

    if ($('#breakdown-kpis')) {
      const totalExceptions = rows.reduce((sum, row) => sum + Number(row.exceptions || 0), 0);
      const top = [...rows].sort((a, b) => valueOf(b) - valueOf(a))[0];
      const agents = rows.reduce((sum, row) => sum + Number(row.agents || 0), 0);
      $('#breakdown-kpis').innerHTML = `
        <div class="bd-kpi"><span class="field-label">Total exceptions</span><strong>${totalExceptions}</strong><span class="muted">${agents} agents</span></div>
        <div class="bd-kpi"><span class="field-label">Highest ${esc(metric.label.toLowerCase())}</span><strong>${esc(top.name)}</strong><span class="muted">${valueOf(top)} incidents</span></div>
        <div class="bd-kpi"><span class="field-label">Average per group</span><strong>${avg.toFixed(1)}</strong><span class="muted">across ${rows.length} groups</span></div>`;
    }

    const sorted = [...rows].sort((a, b) => valueOf(b) - valueOf(a));
    container.innerHTML = sorted.map((row) => {
      const value = valueOf(row);
      const width = Math.max(2, Math.round((value / max) * 100));
      const delta = value - avg;
      const deltaLabel = delta === 0 ? 'on average' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} vs avg`;
      const deltaClass = delta > 0.5 ? 'warn' : delta < -0.5 ? 'ok' : 'flat';
      const mix = [
        { key: 'lateIn', color: 'var(--red)' },
        { key: 'earlyOut', color: 'var(--orange)' },
        { key: 'overtime', color: 'var(--blue)' },
        { key: 'lateBreaks', color: 'var(--purple)' },
        { key: 'outage', color: 'var(--gray)' }
      ];
      const mixTotal = mix.reduce((sum, item) => sum + Number(row[item.key] || 0), 0) || 1;
      return `
        <button type="button" class="bd-row clickable-row" data-group="${esc(row.name)}">
          <div class="bd-row-head">
            <span class="bd-row-name">${esc(row.name)}</span>
            <span class="bd-row-meta">${row.agents} agents · ${row.exceptions} exceptions</span>
            <span class="bd-delta ${deltaClass}">${deltaLabel}</span>
            <span class="bd-row-value">${value}</span>
          </div>
          <div class="bd-bar-track">
            <div class="bd-bar-fill" style="width:${width}%;background:${metric.color};"></div>
            <div class="bd-avg-line" style="left:${Math.round((avg / max) * 100)}%;" title="Average ${avg.toFixed(1)}"></div>
          </div>
          <div class="bd-mix" title="Issue mix">
            ${mix.map((item) => `<span style="width:${(Number(row[item.key] || 0) / mixTotal) * 100}%;background:${item.color};" title="${esc(item.key)}: ${Number(row[item.key] || 0)}"></span>`).join('')}
          </div>
        </button>`;
    }).join('');

    container.querySelectorAll('.bd-row').forEach((button) => {
      button.addEventListener('click', () => {
        const name = button.dataset.group;
        if (state.breakdownMode === 'tl') {
          state.selectedTls = state.selectedTls.includes(name) ? [] : [name];
          renderTls();
        } else {
          state.selectedLobs = state.selectedLobs.includes(name) ? [] : [name];
          renderLobs();
        }
        analyzeWorkbook();
      });
    });

    if ($('#breakdown-legend')) {
      $('#breakdown-legend').innerHTML = [['lateIn', 'Late IN'], ['earlyOut', 'Early OUT'], ['overtime', 'Overtime'], ['lateBreaks', 'Breaks'], ['outage', 'Outage']]
        .map(([key, label], index) => `<span class="legend-item"><span class="legend-dot" style="background:${['var(--red)', 'var(--orange)', 'var(--blue)', 'var(--purple)', 'var(--gray)'][index]}"></span> ${label}</span>`)
        .join('');
    }

    renderTeamInsights(rows);
  };

  function agentRisk() {
    const findings = state.analysis?.findings || [];
    const map = new Map();
    for (const finding of findings) {
      const key = finding.agentName || 'Unknown';
      if (!map.has(key)) {
        map.set(key, { name: key, lob: finding.lob, tl: finding.tl, lateIn: 0, earlyOut: 0, overtime: 0, breaks: 0, outage: 0, total: 0 });
      }
      const row = map.get(key);
      row.total += 1;
      if (['late_in', 'early_in'].includes(finding.category)) row.lateIn += 1;
      else if (['early_out', 'early_out_extra'].includes(finding.category)) row.earlyOut += 1;
      else if (finding.category === 'overtime') row.overtime += 1;
      else if (finding.category === 'late_breaks') row.breaks += 1;
      else if (String(finding.category).startsWith('outage')) row.outage += 1;
    }
    return [...map.values()]
      .map((row) => ({ ...row, score: row.lateIn * 3 + row.earlyOut * 2 + row.outage * 3 + row.breaks * 1.5 + row.overtime * 0.5 }))
      .sort((a, b) => b.score - a.score);
  }

  function renderAgentComparison(risks) {
    const container = $('#team-agent-chart');
    if (!container) return;
    if (!risks.length) {
      container.innerHTML = '<div class="muted" style="font-size:12px;">No agent-level findings to compare yet.</div>';
      return;
    }
    const top = risks.slice(0, 8);
    const max = Math.max(1, ...top.map((row) => Math.max(row.lateIn, row.earlyOut, row.breaks)));
    container.innerHTML = top.map((row) => {
      const scoreTone = row.score >= 8 ? 'var(--red)' : row.score >= 4 ? 'var(--orange)' : 'var(--text-main)';
      return `
        <button type="button" class="agent-cmp-row" data-agent="${esc(row.name)}">
          <span class="agent-cmp-name">
            <strong>${esc(row.name)}</strong>
            <small>${esc(row.tl ? `TL ${row.tl}` : row.lob || 'Unassigned')} · ${row.total} findings</small>
          </span>
          <span class="agent-cmp-bars">
            <span class="agent-cmp-metric" title="Late IN: ${row.lateIn}">
              <span class="agent-cmp-track"><span class="agent-cmp-fill" style="width:${Math.round((row.lateIn / max) * 100)}%;background:var(--red);"></span></span>
              <em>${row.lateIn}</em>
            </span>
            <span class="agent-cmp-metric" title="Early OUT: ${row.earlyOut}">
              <span class="agent-cmp-track"><span class="agent-cmp-fill" style="width:${Math.round((row.earlyOut / max) * 100)}%;background:var(--orange);"></span></span>
              <em>${row.earlyOut}</em>
            </span>
            <span class="agent-cmp-metric" title="Late breaks: ${row.breaks}">
              <span class="agent-cmp-track"><span class="agent-cmp-fill" style="width:${Math.round((row.breaks / max) * 100)}%;background:var(--purple);"></span></span>
              <em>${row.breaks}</em>
            </span>
          </span>
          <span class="agent-cmp-score" style="color:${scoreTone};">${Math.round(row.score)}<small>risk</small></span>
        </button>`;
    }).join('');
    container.querySelectorAll('.agent-cmp-row').forEach((button) => {
      button.addEventListener('click', () => openAgentDetail(button.dataset.agent));
    });
  }

  function renderTeamInsights(rows) {
    const mix = $('#team-mix-chart');
    if (mix) {
      const top = [...rows].sort((a, b) => Number(b.exceptions || 0) - Number(a.exceptions || 0)).slice(0, 6);
      const max = Math.max(1, ...top.map((row) => Number(row.exceptions || 0)));
      mix.innerHTML = top.map((row) => {
        const total = Number(row.exceptions || 0) || 1;
        const parts = [
          ['lateIn', 'var(--red)'], ['earlyOut', 'var(--orange)'], ['overtime', 'var(--blue)'],
          ['lateBreaks', 'var(--purple)'], ['outage', 'var(--gray)']
        ];
        return `
          <div class="bd-mix-row">
            <span class="bd-mix-name">${esc(row.name)}</span>
            <div class="bd-mix-stack" style="width:${Math.max(8, Math.round((Number(row.exceptions || 0) / max) * 100))}%">
              ${parts.map(([key, color]) => Number(row[key] || 0) > 0
                ? `<span style="flex:${Number(row[key] || 0)};background:${color};" title="${key}: ${Number(row[key] || 0)}"></span>`
                : '').join('')}
            </div>
            <span class="bd-mix-value">${Number(row.exceptions || 0)}</span>
          </div>`;
      }).join('');
    }

    const risks = agentRisk();
    renderAgentComparison(risks);

    const list = $('#team-risk-list');
    if (!list) return;
    if (!risks.length) {
      list.innerHTML = '<div class="muted" style="font-size:12px;">No agent-level findings to rank.</div>';
      return;
    }
    list.innerHTML = risks.slice(0, 6).map((row, index) => `
      <button type="button" class="risk-item" data-agent="${esc(row.name)}">
        <span class="risk-rank">${index + 1}</span>
        <span class="risk-copy">
          <strong>${esc(row.name)}</strong>
          <small>${row.lateIn} late · ${row.earlyOut} early · ${row.breaks} breaks · score ${Math.round(row.score)}</small>
        </span>
        <svg class="ico ico-sm" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
      </button>`).join('');
    list.querySelectorAll('.risk-item').forEach((button) => {
      button.addEventListener('click', () => openAgentDetail(button.dataset.agent));
    });
  }

  E.showRiskModal = function showRiskModal() {
    const risks = agentRisk();
    if (!risks.length) return E.toast('No agent risk data yet. Upload a workbook first.', 'warn');
    const body = `
      <div class="risk-modal-list">
        ${risks.slice(0, 25).map((row, index) => `
          <div class="risk-modal-row">
            <span class="risk-rank">${index + 1}</span>
            <div style="flex:1;min-width:0;">
              <strong>${esc(row.name)}</strong>
              <div class="muted" style="font-size:11.5px;">${esc(row.lob || '')}${row.tl ? ` · TL ${esc(row.tl)}` : ''}</div>
              <div class="muted" style="font-size:11px;">${row.lateIn} late · ${row.earlyOut} early out · ${row.outage} outage · score ${Math.round(row.score)}</div>
            </div>
            <button type="button" class="btn ghost small risk-msg" data-agent="${esc(row.name)}">Message</button>
          </div>`).join('')}
      </div>`;
    const modal = openModal({ title: 'Agents who need a conversation', subtitle: 'Team health', body, width: 640 });
    modal.backdrop.querySelectorAll('.risk-msg').forEach((button) => {
      button.addEventListener('click', () => {
        modal.close();
        switchMainView('feedback');
        E.toast(`Open Feedback Centre for ${button.dataset.agent}.`, 'info');
      });
    });
  };

  E.maybeNotifyAtRiskAgents = function maybeNotifyAtRiskAgents() {
    if (ROLE() !== 'TL') return;
    const risks = agentRisk();
    const flagged = risks.filter((row) => row.lateIn >= 2 || row.score >= 6).slice(0, 3);
    if (!flagged.length) return;
    const key = 'samsung-risk-popup-seen';
    const stamp = state.uploadId || state.fileName || 'workbook';
    if (localStorage.getItem(key) === stamp) return;
    localStorage.setItem(key, stamp);

    const stack = $('#msg-popup-stack');
    if (!stack) return;
    const node = document.createElement('div');
    node.className = 'msg-popup at-risk-popup';
    node.innerHTML = `
      <div class="msg-popup-head">
        <span class="msg-avatar" style="background:var(--red-bg);color:var(--red);">!</span>
        <div class="msg-popup-copy">
          <strong>Agents to check</strong>
          <small>Team health · ${flagged.length} flagged for lateness or issues</small>
        </div>
        <button type="button" class="btn ghost small icon-only-btn popup-close" aria-label="Close">
          <svg class="ico" aria-hidden="true"><use href="#i-x"></use></svg>
        </button>
      </div>
      <div class="msg-popup-body">
        ${flagged.map((row) => `<div class="at-risk-line"><strong>${esc(row.name)}</strong> <span class="muted">${row.lateIn} late · ${row.earlyOut} early out · score ${Math.round(row.score)}</span></div>`).join('')}
      </div>
      <button type="button" class="btn secondary small risk-popup-review">Review all at-risk agents</button>`;
    stack.appendChild(node);
    const close = () => node.remove();
    node.querySelector('.popup-close').addEventListener('click', close);
    node.querySelector('.risk-popup-review').addEventListener('click', () => {
      close();
      E.showRiskModal();
    });
    setTimeout(close, 15000);
  };

  /* ---------- Messages ---------- */
  const chat = {
    threads: [],
    directory: [],
    activeId: '',
    messages: [],
    user: '',
    role: 'WFM',
    lastPoll: new Date().toISOString(),
    sound: localStorage.getItem('samsung-msg-sound') !== 'off',
    audio: null,
    pollTimer: null
  };

  function beep() {
    if (!chat.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      chat.audio = chat.audio || new Ctx();
      if (chat.audio.state === 'suspended') chat.audio.resume();
      const now = chat.audio.currentTime;
      const gain = chat.audio.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
      gain.connect(chat.audio.destination);
      [880, 660].forEach((frequency, index) => {
        const osc = chat.audio.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = frequency;
        osc.connect(gain);
        osc.start(now + index * 0.22);
        osc.stop(now + index * 0.22 + 0.32);
      });
    } catch (error) { /* audio may be blocked before a gesture */ }
  }

  function popupMessage(message, thread) {
    const stack = $('#msg-popup-stack');
    if (!stack) return;
    const node = document.createElement('div');
    node.className = 'msg-popup';
    node.innerHTML = `
      <div class="msg-popup-head">
        <span class="msg-popup-avatar">${esc((thread?.name || 'TL').split(/\s+/).map((p) => p[0] || '').join('').slice(0, 2).toUpperCase())}</span>
        <div style="flex:1;min-width:0;">
          <strong>${esc(thread?.name || message.fromName || 'New message')}</strong>
          <div class="muted" style="font-size:11px;">${esc(thread?.subtitle || 'Message')}</div>
        </div>
        <button type="button" class="btn ghost small icon-only-btn popup-close" aria-label="Close">
          <svg class="ico" aria-hidden="true"><use href="#i-x"></use></svg>
        </button>
      </div>
      <div class="msg-popup-body">${esc(message.text)}</div>
      <button type="button" class="btn secondary small msg-popup-open">Open conversation</button>`;
    stack.appendChild(node);
    beep();
    const close = () => node.remove();
    node.querySelector('.popup-close').addEventListener('click', close);
    node.querySelector('.msg-popup-open').addEventListener('click', () => {
      switchMainView('messages');
      E.openThreadFor(thread?.id || message.threadId);
      close();
    });
    setTimeout(close, 10000);
  }

  function decorateThreads(threads) {
    const admin = !state.currentUser;
    const out = [];
    for (const thread of threads || []) {
      if (thread.id !== 'wfm-desk') {
        out.push(thread);
        continue;
      }
      if (chat.role === 'TL') {
        out.push({ ...thread, name: 'WFM Desk', subtitle: 'Workforce operations support' });
      } else if (admin) {
        out.push({ ...thread, name: 'WFM Desk', subtitle: 'Shared WFM and Team Leader conversation' });
        out.push({ ...thread, id: 'team-leaders', name: 'Team Leaders', subtitle: 'Team Leader group conversation', unread: 0 });
      } else {
        out.push({ ...thread, name: 'Team Leaders', subtitle: 'Team Leader group conversation' });
      }
    }
    return out;
  }

  async function loadThreads() {
    try {
      const data = await apiFetch(`/api/chat/threads?user=${encodeURIComponent(chat.user)}&role=${encodeURIComponent(chat.role)}`);
      chat.threads = decorateThreads(data.threads || []);
      updateUnreadBadge(chat.threads.reduce((sum, thread) => sum + (thread.unread || 0), 0));
      renderContacts();
    } catch (error) { /* offline */ }
  }

  async function loadDirectory() {
    const admin = state.currentUser ? '0' : '1';
    const data = await apiFetch(`/api/chat/directory?user=${encodeURIComponent(chat.user)}&role=${encodeURIComponent(chat.role)}&admin=${admin}`);
    chat.directory = Array.isArray(data.contacts) ? data.contacts : [];
    return chat.directory;
  }

  function updateUnreadBadge(count) {
    const badge = $('#nav-messages-badge');
    if (!badge) return;
    badge.textContent = String(count || 0);
    badge.classList.toggle('hidden', !count);
  }

  function renderContacts() {
    const list = $('#msg-contacts-list');
    if (!list) return;
    const q = ($('#msg-contact-search')?.value || '').trim().toLowerCase();
    const threads = chat.threads.filter((thread) =>
      !q || thread.name.toLowerCase().includes(q) || String(thread.subtitle || '').toLowerCase().includes(q)
    );
    if (!threads.length) {
      list.innerHTML = '<div class="muted" style="font-size:12px;">No conversations yet.</div>';
      return;
    }
    list.innerHTML = threads.map((thread) => `
      <button type="button" class="msg-contact ${thread.id === chat.activeId ? 'active' : ''}" data-id="${esc(thread.id)}">
        <span class="msg-avatar ${thread.role === 'WFM' ? 'msg-avatar-wfm' : ''}">${esc(thread.name.split(/\s+/).map((p) => p[0] || '').join('').slice(0, 2).toUpperCase())}<span class="msg-presence"></span></span>
        <span class="msg-contact-copy">
          <strong>${esc(thread.name)}</strong>
          <small>${esc(thread.lastMessage?.text || thread.subtitle || 'Start a conversation')}</small>
        </span>
        ${thread.unread ? `<span class="msg-unread">${thread.unread}</span>` : ''}
      </button>`).join('');

    list.querySelectorAll('.msg-contact').forEach((button) => {
      button.addEventListener('click', () => E.openThreadFor(button.dataset.id));
    });
  }

  async function openThread(threadId) {
    const thread = chat.threads.find((item) => item.id === threadId);
    chat.activeId = threadId;
    if ($('#msg-thread-name')) $('#msg-thread-name').textContent = thread?.name || 'Conversation';
    if ($('#msg-thread-status')) $('#msg-thread-status').textContent = thread?.subtitle || '';
    if ($('#msg-thread-avatar')) $('#msg-thread-avatar').textContent = (thread?.name || 'TL').split(/\s+/).map((p) => p[0] || '').join('').slice(0, 2).toUpperCase();
    renderContacts();
    try {
      const data = await apiFetch(`/api/chat/messages?threadId=${encodeURIComponent(threadId)}&user=${encodeURIComponent(chat.user)}&role=${encodeURIComponent(chat.role)}`);
      chat.messages = data.messages || [];
      renderMessages();
      if (thread) thread.unread = 0;
      updateUnreadBadge(chat.threads.reduce((sum, item) => sum + (item.unread || 0), 0));
    } catch (error) {
      chat.messages = [];
      renderMessages();
    }
  }

  function renderMessages() {
    const list = $('#msg-messages');
    if (!list) return;
    if (!chat.messages.length) {
      list.innerHTML = '<div class="msg-empty">No messages yet. Say hello.</div>';
      return;
    }
    let previousDay = '';
    list.innerHTML = chat.messages.map((message) => {
      const when = new Date(message.at);
      const day = when.toDateString();
      const dayLabel = day === new Date().toDateString()
        ? 'Today'
        : when.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
      const separator = day !== previousDay ? `<div class="msg-day-sep"><span>${esc(dayLabel)}</span></div>` : '';
      previousDay = day;
      return `${separator}
      <div class="msg-bubble-row ${message.mine ? 'mine' : 'theirs'}">
        ${message.mine ? '' : `<span class="msg-bubble-avatar">${esc(String(message.fromName || message.from || '?').split(/\s+/).map((p) => p[0] || '').join('').slice(0, 2).toUpperCase())}</span>`}
        <div class="msg-bubble">
          ${message.mine ? '' : `<div class="msg-bubble-author">${esc(message.fromName || message.from || 'Teammate')}</div>`}
          <div class="msg-bubble-text">${esc(message.text)}</div>
          <div class="msg-bubble-time">${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${message.mine ? ' · Sent' : ''}</div>
        </div>
      </div>`;
    }).join('');
    list.scrollTop = list.scrollHeight;
  }

  async function sendMessage() {
    const input = $('#msg-input');
    const text = (input?.value || '').trim();
    if (!text || !chat.activeId) return;
    input.value = '';
    const threadName = chat.threads.find((thread) => thread.id === chat.activeId)?.name || 'Me';
    try {
      const data = await apiFetch('/api/chat/message', {
        method: 'POST',
        body: JSON.stringify({ threadId: chat.activeId, from: chat.user, fromName: chat.user, role: chat.role, text })
      });
      chat.messages.push({ ...data.message, mine: true });
      renderMessages();
      loadThreads();
      if ($('#msg-delivery-hint')) $('#msg-delivery-hint').textContent = `Delivered to ${threadName} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
    } catch (error) {
      E.toast(error.message, 'warn');
    }
  }

  function startPolling() {
    if (chat.pollTimer) clearInterval(chat.pollTimer);
    chat.pollTimer = setInterval(async () => {
      try {
        const data = await apiFetch(`/api/chat/updates?user=${encodeURIComponent(chat.user)}&role=${encodeURIComponent(chat.role)}&since=${encodeURIComponent(chat.lastPoll)}`);
        chat.lastPoll = new Date().toISOString();
        chat.threads = data.threads ? decorateThreads(data.threads) : chat.threads;
        updateUnreadBadge(data.unread || 0);
        renderContacts();
        for (const message of data.messages || []) {
          const thread = chat.threads.find((item) => item.id === message.threadId);
          popupMessage(message, thread);
          if (thread) thread.unread = (thread.unread || 0) + 1;
          if (chat.activeId === message.threadId) {
            chat.messages.push({ ...message, mine: false });
            renderMessages();
          }
        }
      } catch (error) { /* keep polling quietly */ }
    }, 5000);
  }

  E.renderMessagesView = async function renderMessagesView() {
    chat.user = USER();
    chat.role = ROLE();
    // Signing in or out changes which shared conversation names are visible.
    if (chat.loadedUser !== chat.user || chat.loadedRole !== chat.role) {
      chat.loadedUser = chat.user;
      chat.loadedRole = chat.role;
      chat.threads = [];
      chat.activeId = null;
      chat.messages = [];
    }
    if (!chat.threads.length) await loadThreads();
    renderContacts();
    if (chat.threads.length && !chat.activeId) {
      await openThread(chat.threads[0].id);
    } else if (chat.activeId) {
      await openThread(chat.activeId);
    }
    if (!chat.pollTimer) startPolling();
  };

  E.openThreadFor = async function openThreadFor(target) {
    const contact = typeof target === 'object' && target
      ? target
      : { id: String(target || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: String(target || ''), role: 'TL' };
    const key = String(contact.id || contact.name || '').toLowerCase();
    let thread = chat.threads.find((item) => item.id === key || item.name.toLowerCase() === String(contact.name).toLowerCase());
    if (!thread) {
      try {
        const data = await apiFetch('/api/chat/thread', {
          method: 'POST',
          body: JSON.stringify({
            id: key,
            name: contact.name,
            subtitle: contact.subtitle || (contact.role === 'WFM' ? 'WFM team member' : 'Team Leader'),
            targetRole: contact.role || 'TL',
            createdBy: chat.user,
            createdByRole: chat.role
          })
        });
        thread = data.thread;
        await loadThreads();
      } catch (error) {
        E.toast(error.message, 'warn');
        return;
      }
    }
    if (!chat.threads.length) await loadThreads();
    await openThread(thread.id);
  };

  E.simulateIncoming = async function simulateIncoming() {
    const thread = chat.threads.find((item) => item.id === chat.activeId) || chat.threads[0];
    if (!thread) return;
    try {
      const data = await apiFetch('/api/chat/message', {
        method: 'POST',
        body: JSON.stringify({
          threadId: thread.id,
          from: thread.name,
          fromName: thread.name,
          role: thread.role || 'TL',
          text: 'Incoming test: can you review the latest exceptions before the 3pm call?'
        })
      });
      const message = { ...data.message, mine: false };
      if (chat.activeId === thread.id) {
        chat.messages.push(message);
        renderMessages();
      }
      popupMessage(message, thread);
      loadThreads();
    } catch (error) {
      E.toast(error.message, 'warn');
    }
  };

  function initMessages() {
    chat.user = USER();
    chat.lastPoll = new Date().toISOString();
    loadThreads();
    startPolling();
    $('#msg-contact-search')?.addEventListener('input', renderContacts);
    $('#msg-send-btn')?.addEventListener('click', sendMessage);
    $('#msg-input')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    });
    $('#msg-sound-toggle')?.addEventListener('click', () => {
      chat.sound = !chat.sound;
      localStorage.setItem('samsung-msg-sound', chat.sound ? 'on' : 'off');
      if ($('#msg-sound-label')) $('#msg-sound-label').textContent = chat.sound ? 'Sound on' : 'Sound off';
      if (chat.sound) beep();
    });
    if ($('#msg-sound-label')) $('#msg-sound-label').textContent = chat.sound ? 'Sound on' : 'Sound off';

    $('#msg-new-btn')?.addEventListener('click', async () => {
      let contacts = [];
      try {
        contacts = await loadDirectory();
      } catch (error) {
        E.toast(error.message, 'warn');
        return;
      }
      const visibleContacts = chat.role === 'TL'
        ? contacts.filter((contact) => contact.id === 'wfm-desk')
        : contacts;
      const body = `
        <div class="new-chat-intro">
          ${chat.role === 'TL'
            ? 'Team Leaders can raise questions with the shared WFM Desk. The WFM team sees the same conversation.'
            : 'Choose a Team Leader or WFM user created in TL Users & Permissions. Every conversation is saved.'}
        </div>
        <div class="msg-contact-search-wrap" style="margin:12px 0;">
          <svg class="ico ico-sm" aria-hidden="true"><use href="#i-search"></use></svg>
          <input id="new-chat-search" class="quick-search-input" type="text" placeholder="Search dashboard users..." />
        </div>
        <div class="new-chat-list" id="new-chat-list">
          ${visibleContacts.map((contact, index) => `
            <button type="button" class="new-chat-person" data-index="${index}">
              <span class="msg-avatar ${contact.role === 'WFM' ? 'msg-avatar-wfm' : ''}">${esc(String(contact.name || '?').split(/\s+/).map((part) => part[0] || '').join('').slice(0, 2).toUpperCase())}</span>
              <span class="msg-contact-copy">
                <strong>${esc(contact.name)}</strong>
                <small>${esc(contact.subtitle || contact.role)}</small>
              </span>
              <span class="badge ${contact.role === 'WFM' ? 'bg-blue' : 'bg-gray'}">${esc(contact.role)}</span>
            </button>`).join('') || '<div class="muted">No dashboard users found yet. Create users in TL Users &amp; Permissions.</div>'}
        </div>`;
      const modal = openModal({ title: 'New conversation', subtitle: 'Team Messages', body });
      const search = modal.backdrop.querySelector('#new-chat-search');
      const list = modal.backdrop.querySelector('#new-chat-list');
      search?.addEventListener('input', () => {
        const query = search.value.trim().toLowerCase();
        list.querySelectorAll('.new-chat-person').forEach((button) => {
          const contact = visibleContacts[Number(button.dataset.index)];
          button.classList.toggle('hidden', Boolean(query) && !`${contact.name} ${contact.subtitle}`.toLowerCase().includes(query));
        });
      });
      modal.backdrop.querySelectorAll('.new-chat-person').forEach((button) => {
        button.addEventListener('click', () => {
          const contact = visibleContacts[Number(button.dataset.index)];
          modal.close();
          E.openThreadFor(contact);
        });
      });
    });

    if (!state.currentUser) {
      const testButton = document.createElement('button');
      testButton.type = 'button';
      testButton.className = 'btn ghost small';
      testButton.id = 'msg-test-alert';
      testButton.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-bell"></use></svg> Test alert';
      testButton.title = 'Simulate an incoming message (admin only)';
      testButton.addEventListener('click', E.simulateIncoming);
      $('#msg-admin-tools')?.appendChild(testButton);
    }
  }

  /* ---------- Reports ---------- */
  E.renderReportsView = function renderReportsView() {
    if ($('#reports-report-date')) $('#reports-report-date').textContent = state.reportDate || '—';
    $$('.report-download').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', async () => {
        const reportType = button.dataset.report;
        const format = button.dataset.format || 'xlsx';
        const status = $('#report-status');
        if (status) status.textContent = `Generating ${reportType} ${format.toUpperCase()}…`;
        try {
          const response = await fetch('/api/reports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              reportType, format,
              uploadId: state.uploadId,
              records: state.records,
              fileName: state.fileName,
              reportDate: state.reportDate
            })
          });
          if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || 'Report failed.');
          }
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `samsung-${reportType}-${(state.reportDate || 'report').replace(/[^0-9A-Za-z-]+/g, '-')}.${format}`;
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          URL.revokeObjectURL(url);
          if (status) status.textContent = `Downloaded ${reportType} (${format.toUpperCase()}).`;
          E.toast(`${reportType} report downloaded`, 'success');
        } catch (error) {
          if (status) status.textContent = error.message;
          E.toast(error.message, 'warn');
        }
      });
    });
  };

  /* ---------- Trends ---------- */
  let trendsBound = false;

  function monthAbbr(month) {
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1];
  }

  function renderTrendChart(months) {
    const container = $('#trend-chart');
    if (!container) return;
    if (!months.length) {
      container.innerHTML = '<div class="muted">No months to chart.</div>';
      return;
    }
    const width = 900;
    const height = 260;
    const pad = { top: 18, right: 18, bottom: 34, left: 44 };
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const series = [
      { key: 'lateIn', color: 'var(--red)', label: 'Late IN' },
      { key: 'earlyOut', color: 'var(--orange)', label: 'Early OUT' },
      { key: 'overtime', color: 'var(--blue)', label: 'Overtime' }
    ];
    const max = Math.max(1, ...months.flatMap((month) => series.map((item) => Number(month[item.key] || 0))));
    const x = (index) => pad.left + (months.length === 1 ? innerW / 2 : (index / (months.length - 1)) * innerW);
    const y = (value) => pad.top + innerH - (Number(value || 0) / max) * innerH;

    const tickValues = [...new Set([0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(max * fraction)))];
    const gridLines = tickValues.map((value) => {
      const yPos = y(value);
      return `<line x1="${pad.left}" y1="${yPos}" x2="${width - pad.right}" y2="${yPos}" stroke="var(--border)" stroke-width="1" stroke-dasharray="3 4"/>
        <text x="${pad.left - 8}" y="${yPos + 4}" text-anchor="end" fill="var(--text-light)" font-size="10">${value}</text>`;
    }).join('');

    const paths = series.map((item) => {
      const points = months.map((month, index) => `${x(index)},${y(month[item.key])}`).join(' ');
      const dots = months.map((month, index) => `<circle cx="${x(index)}" cy="${y(month[item.key])}" r="3.5" fill="${item.color}"><title>${month.label}: ${Number(month[item.key] || 0)}</title></circle>`).join('');
      return `<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    }).join('');

    const labels = months.map((month, index) =>
      `<text x="${x(index)}" y="${height - 12}" text-anchor="middle" fill="var(--text-muted)" font-size="11">${esc(month.label)}</text>`).join('');

    container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" class="trend-svg" role="img" aria-label="Exception trend by month">
      ${gridLines}${paths}${labels}
    </svg>`;
  }

  function renderTrendsResult(data) {
    const months = data.months || [];
    const badge = $('#trend-source-badge');
    const text = $('#trend-source-text');
    if (badge) {
      badge.textContent = data.source === 'sharepoint' ? 'SharePoint' : 'Current workbook';
      badge.className = `badge ${data.source === 'sharepoint' ? 'bg-green' : 'bg-orange'}`;
    }
    if (text) text.textContent = data.warning || (data.source === 'sharepoint' ? `Loaded ${months.length} month(s) from SharePoint.` : 'Using the workbook loaded in the dashboard.');
    if ($('#trend-kpis')) {
      const total = months.reduce((sum, month) => sum + Number(month.exceptions || 0), 0);
      const avg = months.length ? (total / months.length).toFixed(1) : '0';
      const peak = [...months].sort((a, b) => Number(b.exceptions || 0) - Number(a.exceptions || 0))[0];
      const last = months[months.length - 1];
      const prev = months[months.length - 2];
      const delta = prev ? Number(last?.exceptions || 0) - Number(prev?.exceptions || 0) : 0;
      $('#trend-kpis').innerHTML = `
        <div class="kpi-card"><div class="kpi-top">Total exceptions</div><div class="kpi-val-row"><span class="kpi-value">${total}</span></div></div>
        <div class="kpi-card"><div class="kpi-top">Monthly average</div><div class="kpi-val-row"><span class="kpi-value">${avg}</span></div></div>
        <div class="kpi-card"><div class="kpi-top">Peak month</div><div class="kpi-val-row"><span class="kpi-value" style="font-size:20px;">${esc(peak?.label || '—')}</span></div></div>
        <div class="kpi-card"><div class="kpi-top">Month over month</div><div class="kpi-val-row"><span class="kpi-value" style="font-size:20px;">${delta > 0 ? '+' : ''}${delta}</span><span class="kpi-trend ${delta > 0 ? 'red' : 'green'}">${prev ? 'vs previous' : 'single month'}</span></div></div>`;
    }
    renderTrendChart(months);
    const table = $('#trend-table');
    if (table) {
      table.innerHTML = `
        <table class="trend-table">
          <thead><tr><th>Month</th><th>Files</th><th>Exceptions</th><th>Late IN</th><th>Early OUT</th><th>Overtime</th><th>Breaks</th><th>Outage</th><th>Agents</th></tr></thead>
          <tbody>${months.map((month) => `<tr class="${month.missing ? 'trend-missing-row' : ''}">
            <td>${esc(month.label)}${month.cached ? ' <span class="badge bg-gray">cached</span>' : ''}</td>
            <td>${Number(month.files || 0)}</td>
            <td>${Number(month.exceptions || 0)}</td><td>${Number(month.lateIn || 0)}</td>
            <td>${Number(month.earlyOut || 0)}</td><td>${Number(month.overtime || 0)}</td>
            <td>${Number(month.lateBreaks || 0)}</td><td>${Number(month.outage || 0)}</td><td>${Number(month.agents || 0)}</td>
          </tr>`).join('')}</tbody>
        </table>`;
    }
  }

  async function loadTrends() {
    const lob = $('#trend-lob')?.value || '';
    const year = $('#trend-year')?.value || '';
    const month = $('#trend-month')?.value || `${year || new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const range = $('#trend-range')?.value || '6';
    const status = $('#trend-source-text');
    if (status) status.textContent = `Loading ${range} month(s) of attendance files…`;
    try {
      const data = await apiFetch('/api/trends', {
        method: 'POST',
        body: JSON.stringify({ lob, month, range, year, uploadId: state.uploadId, records: state.records })
      });
      renderTrendsResult(data);
    } catch (error) {
      const badge = $('#trend-source-badge');
      if (badge) { badge.textContent = 'No data'; badge.className = 'badge bg-gray'; }
      if (status) status.textContent = error.message;
      renderTrendChart([]);
      if ($('#trend-table')) $('#trend-table').innerHTML = '';
      E.toast(error.message, 'warn');
    }
  }

  E.renderTrendsView = function renderTrendsView() {
    const select = $('#trend-lob');
    if (select) {
      const current = select.value;
      select.innerHTML = '<option value="">All LOBs</option>' + (state.lobs || []).map((lob) => `<option value="${esc(lob)}">${esc(lob)}</option>`).join('');
      if (current && (state.lobs || []).includes(current)) select.value = current;
    }
    const monthInput = $('#trend-month');
    if (monthInput && !monthInput.value) {
      monthInput.value = new Date().toISOString().slice(0, 7);
    }
    const yearSelect = $('#trend-year');
    if (yearSelect) {
      const selectedMonth = monthInput?.value || new Date().toISOString().slice(0, 7);
      const selectedYear = selectedMonth.slice(0, 4);
      const thisYear = new Date().getFullYear();
      yearSelect.innerHTML = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2, thisYear - 3]
        .map((year) => `<option value="${year}">${year}</option>`).join('');
      yearSelect.value = yearSelect.querySelector(`option[value="${selectedYear}"]`) ? selectedYear : String(thisYear);
    }
    if (!trendsBound) {
      trendsBound = true;
      $('#trend-load-btn')?.addEventListener('click', loadTrends);
      $('#trend-lob')?.addEventListener('change', loadTrends);
      $('#trend-range')?.addEventListener('change', loadTrends);
      $('#trend-month')?.addEventListener('change', loadTrends);
      $('#trend-year')?.addEventListener('change', () => {
        const year = $('#trend-year')?.value;
        const currentMonth = ($('#trend-month')?.value || '').slice(5, 7) || String(new Date().getMonth() + 1).padStart(2, '0');
        if ($('#trend-month')) $('#trend-month').value = `${year}-${currentMonth}`;
        loadTrends();
      });
    }
  };

  /* ---------- Roster sync panel ---------- */
  E.updateRosterStatus = function updateRosterStatus({ ok, count = 0, source = '', message = '' }) {
    const badge = $('#int-roster-status');
    const meta = $('#int-roster-meta');
    const countEl = $('#int-roster-count');
    const last = $('#int-roster-last');
    if (badge) {
      const cached = String(source || '').toLowerCase() === 'cache';
      badge.textContent = ok ? (cached ? 'Cached' : 'Synced') : 'Needs token';
      badge.className = `badge ${ok ? (cached ? 'bg-gray' : 'bg-green') : 'bg-orange'}`;
    }
    if (countEl) countEl.textContent = `${count} emails`;
    if (meta && message) meta.textContent = message;
    if (last) {
      last.textContent = ok
        ? `Last sync: ${new Date().toLocaleString('en-GB')} · ${source || 'SharePoint'} · ${count} emails`
        : message || 'Add a Microsoft Graph token to sync live from SharePoint.';
    }
    if ($('#fc-roster-badge')) $('#fc-roster-badge').textContent = `Roster: ${count} emails`;
  };

  function initRosterPanel() {
    const sync = $('#int-roster-sync');
    if (!sync) return;
    const saved = (() => {
      try { return JSON.parse(localStorage.getItem('samsung-roster-last-sync') || 'null'); } catch (e) { return null; }
    })();
    if (saved) E.updateRosterStatus({ ok: true, count: saved.count || 0, source: saved.source || 'SharePoint' });

    const autoButton = $('#int-roster-auto');
    let auto = localStorage.getItem('samsung-roster-auto') !== 'off';
    if (autoButton) autoButton.textContent = `Auto-sync: ${auto ? 'On' : 'Off'}`;
    autoButton?.addEventListener('click', () => {
      auto = !auto;
      localStorage.setItem('samsung-roster-auto', auto ? 'on' : 'off');
      autoButton.textContent = `Auto-sync: ${auto ? 'On' : 'Off'}`;
      if (auto) autoSyncRosterEmails();
    });

    sync.addEventListener('click', async () => {
      const button = sync;
      button.disabled = true;
      button.textContent = 'Syncing…';
      try {
        const data = await apiFetch('/api/sharepoint/roster', {
          method: 'POST',
          body: JSON.stringify({
            siteUrl: $('#int-roster-site')?.value || '',
            listName: $('#int-roster-list')?.value || 'Samsung Agents Roster',
            graphToken: $('#int-roster-token')?.value || ''
          })
        });
        state.rosterEmails = data.roster || {};
        if (window.applyRosterCache) window.applyRosterCache(data.roster || {}, data.count || 0);
        if (window.saveRosterLocalCache) window.saveRosterLocalCache(data.roster || {}, data.source || 'SharePoint');
        E.updateRosterStatus({ ok: true, count: data.count || 0, source: data.source || 'SharePoint' });
        localStorage.setItem('samsung-roster-last-sync', JSON.stringify({ at: new Date().toISOString(), count: data.count || 0, source: data.source || 'SharePoint' }));
        const cached = String(data.source || '').toLowerCase() === 'cache';
        E.toast(cached ? (data.warning || 'Using the cached roster; add a Graph token for live emails.') : `Roster synced: ${data.count || 0} emails`, cached ? 'warn' : 'success');
        renderFeedbackRecipients();
      } catch (error) {
        E.updateRosterStatus({ ok: false, message: error.message });
        E.toast(error.message, 'warn');
      } finally {
        button.disabled = false;
        button.textContent = 'Sync roster now';
      }
    });
  }

  /* ---------- Init ---------- */
  function initSearch() {
    $('#agent-search-btn')?.addEventListener('click', () => runSearch($('#agent-query')?.value));
    $('#agent-query')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        runSearch($('#agent-query')?.value);
      }
    });
    $$('#search-suggestions .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if ($('#agent-query')) $('#agent-query').value = chip.dataset.query || '';
        runSearch(chip.dataset.query || '');
      });
    });
    $('#search-browse-filter')?.addEventListener('input', renderBrowseAgents);
  }

  E.setBreakdownMode = function setBreakdownMode(mode) {
    state.breakdownMode = mode;
    $$('.breakdown-toggle [data-breakdown]').forEach((item) => {
      const active = item.dataset.breakdown === mode;
      item.classList.toggle('secondary', active);
      item.classList.toggle('active', active);
      item.classList.toggle('ghost', !active);
    });
    E.renderBreakdownView();
  };

  function initBreakdown() {
    $$('.breakdown-toggle [data-breakdown]').forEach((button) => {
      button.addEventListener('click', () => {
        state.breakdownMode = button.dataset.breakdown;
        $$('.breakdown-toggle [data-breakdown]').forEach((item) => {
          item.classList.toggle('secondary', item === button);
          item.classList.toggle('active', item === button);
          item.classList.toggle('ghost', item !== button);
        });
        E.renderBreakdownView();
      });
    });
    $('#breakdown-metric')?.addEventListener('change', () => E.renderBreakdownView());
    $('#risk-agents-btn')?.addEventListener('click', () => E.showRiskModal());
  }

  document.addEventListener('DOMContentLoaded', () => {
    initClock();
    initSearch();
    initBreakdown();
    initMessages();
    initRosterPanel();
    if ($('#trend-month') && !$('#trend-month').value) {
      $('#trend-month').value = new Date().toISOString().slice(0, 7);
    }
    E.renderSearchView();
  });
})();
