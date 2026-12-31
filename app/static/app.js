const state = {
  currentUser: null, users: [], securityStatus: null,
  hosts: [], hostSshActions: [], repos: [], jobs: [], schedules: [], runs: [], managerMounts: [], archiveMountCapability: null, system: {}, settings: null, backups: [], borgCacheStatus: null, clientBorgCacheStatus: null, runStorage: null, notifications: null, notificationDeliveries: [],
  liveRunId: null, liveLogOffset: 0, liveLogSession: 0, liveLogRequestPending: false, liveTimer: null, refreshTimer: null,
  archiveData: null, archiveRequestId: 0, restoreArchiveRequest: null, archiveSelection: new Set(), activeBrowser: null, browserPath: '', browserSelection: new Set(),
  openJobActions: new Set(), backgroundRefresh: false,
  runFilter: 'all', runSearch: '', jobSearch: '', jobStatus: 'all', hostSearch: '', repositorySearch: '',
  runSelection: new Set(), runDeletePending: false,
  repositoryStatusDetails: '', dashboard: null,
  actionRuns: new Map(), activeRuns: [], refreshQueue: Promise.resolve(), syncResetTimer: null,
  syncDisplay: {message: 'Aktuell', kind: 'idle', persistent: false}, helpLanguage: '',
  sorts: {}, repositoryBrowserPath: '', diagnosticLogs: {}, activeDiagnosticLog: 'sshd',
  excludeTemplateDrafts: null, excludeTemplateSelection: -1, excludeTemplateSettingsSignature: '',
  managerBackupTask: null, managerBackupTimer: null,
  systemHealth: null, systemHealthTimer: null, systemHealthRequestPending: false,
  headerNetwork: null, headerNetworkTimer: null, headerNetworkRequestPending: false, headerNetworkInterfacesSignature: '',
  entityEditForm: null, entityEditPlaceholder: null, entityEditScrollY: 0,
};

const SORT_DEFAULTS = {
  dashboardJobs: 'name-asc', jobs: 'name-asc', repositories: 'name-asc', hosts: 'name-asc',
};

const SYSTEM_VIEWS = new Set(['notifications', 'users', 'backups', 'settings', 'diagnostics']);

function sortPreferenceStorageKey() {
  const user = state.currentUser?.id || state.currentUser?.username || 'anonymous';
  return `bbm-sort-preferences-${user}`;
}

function loadSortPreferences() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(sortPreferenceStorageKey()) || '{}'); } catch { stored = {}; }
  state.sorts = {...SORT_DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {})};
  const controls = {
    '#dashboard-job-sort': 'dashboardJobs', '#job-sort': 'jobs',
    '#repo-sort': 'repositories', '#host-sort': 'hosts',
  };
  for (const [selector, key] of Object.entries(controls)) {
    const control = $(selector);
    if (control && [...control.options].some((option) => option.value === state.sorts[key])) control.value = state.sorts[key];
  }
}

function saveSortPreference(key, value) {
  state.sorts[key] = value;
  try { localStorage.setItem(sortPreferenceStorageKey(), JSON.stringify(state.sorts)); } catch { /* optional browser storage */ }
}

function compareText(left, right) {
  return String(left ?? '').localeCompare(String(right ?? ''), currentLocale(), {numeric: true, sensitivity: 'base'});
}

function stableSort(items, compare) {
  return [...items].sort((left, right) => compare(left, right) || Number(left.id || 0) - Number(right.id || 0));
}

function sortedDashboardJobs(items) {
  const mode = state.sorts.dashboardJobs || SORT_DEFAULTS.dashboardJobs;
  const timestamp = (job) => serverDate(job.last_run?.created_at)?.getTime() || 0;
  const backupSize = (job) => Number((job.last_successful_backup || job.last_run)?.backup_deduplicated_size_bytes ?? -1);
  const comparators = {
    'name-asc': (a, b) => compareText(a.name, b.name), 'name-desc': (a, b) => compareText(b.name, a.name),
    'host-asc': (a, b) => compareText(a.host_name, b.host_name), 'repository-asc': (a, b) => compareText(a.repository_name, b.repository_name),
    'status-active': (a, b) => {
      const aHost = state.hosts.find((item) => item.id === a.host_id); const aRepo = state.repos.find((item) => item.id === a.repository_id);
      const bHost = state.hosts.find((item) => item.id === b.host_id); const bRepo = state.repos.find((item) => item.id === b.repository_id);
      const rank = (job, host, repo) => jobOperationalStatus(job, host, repo).label === 'aktiv' ? 2 : (job.enabled ? 1 : 0);
      return rank(b, bHost, bRepo) - rank(a, aHost, aRepo) || compareText(a.name, b.name);
    },
    'last-newest': (a, b) => timestamp(b) - timestamp(a), 'last-oldest': (a, b) => timestamp(a) - timestamp(b),
    'size-desc': (a, b) => backupSize(b) - backupSize(a) || compareText(a.name, b.name),
  };
  return stableSort(items, comparators[mode] || comparators['name-asc']);
}

function sortedJobs(items) {
  const mode = state.sorts.jobs || SORT_DEFAULTS.jobs;
  const hostName = (job) => state.hosts.find((item) => item.id === job.host_id)?.name || '';
  const repoName = (job) => state.repos.find((item) => item.id === job.repository_id)?.name || '';
  const comparators = {
    'name-asc': (a, b) => compareText(a.name, b.name), 'name-desc': (a, b) => compareText(b.name, a.name),
    'host-asc': (a, b) => compareText(hostName(a), hostName(b)), 'repository-asc': (a, b) => compareText(repoName(a), repoName(b)),
    'status-active': (a, b) => Number(b.enabled) - Number(a.enabled) || compareText(a.name, b.name),
    'schedule-asc': (a, b) => compareText((a.schedule_names || []).join(', '), (b.schedule_names || []).join(', ')),
  };
  return stableSort(items, comparators[mode] || comparators['name-asc']);
}

function sortedRepositories(items) {
  const mode = state.sorts.repositories || SORT_DEFAULTS.repositories;
  const jobCount = (repo) => state.jobs.filter((job) => job.repository_id === repo.id).length;
  const ready = (repo) => Number(Boolean(repo.enabled && repo.initialized && (!repo.managed || repo.repository_present)));
  const size = (repo) => Number(repo.deduplicated_size_bytes ?? repo.size_bytes ?? -1);
  const comparators = {
    'name-asc': (a, b) => compareText(a.name, b.name), 'name-desc': (a, b) => compareText(b.name, a.name),
    'status-ready': (a, b) => ready(b) - ready(a) || compareText(a.name, b.name),
    'type-managed': (a, b) => Number(b.managed) - Number(a.managed) || compareText(a.name, b.name),
    'jobs-desc': (a, b) => jobCount(b) - jobCount(a) || compareText(a.name, b.name),
    'size-desc': (a, b) => size(b) - size(a) || compareText(a.name, b.name),
  };
  return stableSort(items, comparators[mode] || comparators['name-asc']);
}

function sortedHosts(items) {
  const mode = state.sorts.hosts || SORT_DEFAULTS.hosts;
  const comparators = {
    'name-asc': (a, b) => compareText(a.name, b.name), 'name-desc': (a, b) => compareText(b.name, a.name),
    'status-active': (a, b) => Number(b.enabled) - Number(a.enabled) || compareText(a.name, b.name),
    'address-asc': (a, b) => compareText(`${a.address}:${a.port}`, `${b.address}:${b.port}`),
    'borg-desc': (a, b) => compareText(b.borg_version || '', a.borg_version || ''),
  };
  return stableSort(items, comparators[mode] || comparators['name-asc']);
}

const RELOAD_SESSION_KEY = 'bbm-session-reload-v1';
function reloadSessionToken() {
  try { return sessionStorage.getItem(RELOAD_SESSION_KEY) || ''; } catch { return ''; }
}
function storeReloadSessionToken(value) {
  try {
    if (value) sessionStorage.setItem(RELOAD_SESSION_KEY, String(value));
    else sessionStorage.removeItem(RELOAD_SESSION_KEY);
  } catch { /* sessionStorage kann durch Browserrichtlinien gesperrt sein. */ }
}
function reloadAuthorizationHeaders() {
  const token = reloadSessionToken();
  return token ? {'Authorization': `BBM-Reload ${token}`} : {};
}

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[char]));
const lines = (value) => value.split('\n').map((item) => item.trim()).filter(Boolean);

function bbmAction(name, ...args) {
  return `data-bbm-action="${esc(name)}" data-bbm-args="${esc(JSON.stringify(args))}"`;
}

const DISPLAY_TIME_ZONE = 'Europe/Berlin';
let dateFormatter = createDateFormatter();
function currentLanguage() { return window.BBMI18n?.language?.() || 'de'; }
function currentLocale() { return currentLanguage() === 'en' ? 'en-GB' : 'de-DE'; }
function createDateFormatter() {
  return new Intl.DateTimeFormat(currentLocale(), {
    timeZone: DISPLAY_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}
function translateMessage(value) { return window.BBMI18n?.translateMessage?.(value) || value; }

function serverDate(value) {
  if (!value) return null;
  const text = String(value);
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : text + 'Z';
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = serverDate(value);
  return date ? dateFormatter.format(date) : '–';
}


function runActionLabel(action) {
  const labels = currentLanguage() === 'en' ? {
    backup: 'Backup', 'diff-archives': 'Compare archives', restore: 'Restore',
    prune: 'Archive cleanup', compact: 'Compact', check: 'Repository check',
    verify: 'Full verification', info: 'Job info', probe: 'Connection test',
    'source-stats': 'Source statistics', 'delete-archive': 'Delete archive', 'archive-refresh': 'Read archive list',
    'rename-archive': 'Rename archive', version: 'Borg version', 'ssh-command': 'SSH action',
  } : {
    backup: 'Backup', 'diff-archives': 'Archive vergleichen', restore: 'Wiederherstellung',
    prune: 'Archivbereinigung', compact: 'Compact', check: 'Repository-Prüfung',
    verify: 'Vollprüfung', info: 'Job-Info', probe: 'Verbindungstest',
    'source-stats': 'Quellenstatistik', 'delete-archive': 'Archiv löschen', 'archive-refresh': 'Archivliste einlesen',
    'rename-archive': 'Archiv umbenennen', version: 'Borg-Version', 'ssh-command': 'SSH-Aktion',
  };
  return labels[action] || action || (currentLanguage() === 'en' ? 'Run' : 'Ausführung');
}

function formatReleaseDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return currentLanguage() === 'en' ? `${match[1]}-${match[2]}-${match[3]}` : `${match[3]}.${match[2]}.${match[1]}`;
}

function archiveTimestampFromName(name) {
  const base = String(name || '').replace(/\.checkpoint(?:\.\d+)?$/i, '');
  const match = base.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?|\d{4}-\d{2}-\d{2}[T_ -]\d{2}[-:]\d{2}(?:[-:]\d{2}(?:\.\d+)?)?)$/);
  if (!match) return null;
  let value = match[1];
  if (!value.includes('T')) value = value.slice(0, 10) + 'T' + value.slice(11);
  const timezone = value.match(/(Z|[+-]\d{2}:?\d{2})$/)?.[1] || '';
  let body = timezone ? value.slice(0, -timezone.length) : value;
  const [datePart, timePart = ''] = body.split('T');
  body = `${datePart}T${timePart.replace(/-/g, ':')}${timezone}`;
  const parsed = serverDate(body);
  return parsed ? parsed.getTime() : null;
}

function archiveDeviceFromName(name) {
  const base = String(name || '').replace(/\.checkpoint(?:\.\d+)?$/i, '');
  const timestamp = base.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?|\d{4}-\d{2}-\d{2}[T_ -]\d{2}[-:]\d{2}(?:[-:]\d{2}(?:\.\d+)?)?)$/);
  if (!timestamp) return '';
  let device = base.slice(0, timestamp.index).replace(/[-_. ]+$/, '');
  device = device
    .replace(/^bbm-job-\d+-[0-9a-f]{8,64}-/i, '')
    .replace(/^bbm-job-\d+-/i, '')
    .replace(/^bbm-\d+-/i, '')
    .replace(/^[-_. ]+|[-_. ]+$/g, '');
  return device;
}

function archiveDevice(archive) {
  return String(archive?.device_name || archive?.archive_device || archiveDeviceFromName(archive?.name) || '');
}

function sortArchivesNewestFirst(archives) {
  return [...archives].sort((left, right) => {
    const leftDate = serverDate(left.start)?.getTime() ?? archiveTimestampFromName(left.name) ?? Number.NEGATIVE_INFINITY;
    const rightDate = serverDate(right.start)?.getTime() ?? archiveTimestampFromName(right.name) ?? Number.NEGATIVE_INFINITY;
    if (leftDate !== rightDate) return rightDate - leftDate;
    return String(right.name || '').localeCompare(String(left.name || ''), currentLocale(), {numeric: true, sensitivity: 'base'});
  });
}

const WEEKDAY_LABELS = {mon: 'Mo', tue: 'Di', wed: 'Mi', thu: 'Do', fri: 'Fr', sat: 'Sa', sun: 'So'};

function splitSchedules(value) {
  return String(value || '').split(/[;\n]+/).map((item) => item.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

function scheduleSummary(value) {
  const expressions = splitSchedules(value);
  if (!expressions.length) return 'manuell';
  const parsed = expressions.map((expression) => expression.split(' '));
  if (parsed.some((parts) => parts.length !== 5)) return expressions.join(' · ');
  const times = parsed.map(([minute, hour]) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`).join(', ');
  const [, , day, month, weekday] = parsed[0];
  if (!parsed.every((parts) => parts[2] === day && parts[3] === month && parts[4] === weekday)) return expressions.join(' · ');
  if (day === '*' && month === '*' && weekday === '*') return `täglich · ${times}`;
  if (day === '*' && month === '*' && ['1-5', 'mon-fri'].includes(weekday)) return `Mo–Fr · ${times}`;
  if (day === '*' && month === '*' && ['0,6', '6,0', 'sat,sun', 'sun,sat'].includes(weekday)) return `Wochenende · ${times}`;
  if (day === '*' && month === '*' && weekday !== '*') return `${weekday.split(',').map((item) => WEEKDAY_LABELS[item] || item).join(', ')} · ${times}`;
  if (month === '*' && weekday === '*' && /^\d+$/.test(day)) return `monatlich am ${day}. · ${times}`;
  return expressions.join(' · ');
}

function addScheduleTime(value = '02:00') {
  const container = $('#schedule-times');
  const row = document.createElement('div');
  row.className = 'schedule-time-row';
  row.innerHTML = `<input type="time" value="${esc(value)}" step="60" required><button type="button" class="danger ghost">Entfernen</button>`;
  row.querySelector('input').oninput = updateSchedulePreview;
  row.querySelector('button').onclick = () => {
    row.remove();
    if (!container.children.length) addScheduleTime('02:00');
    updateSchedulePreview();
  };
  container.append(row);
}

function scheduleTimes() {
  return $$('#schedule-times input[type=time]').map((input) => input.value).filter(Boolean);
}

function selectedScheduleWeekdays() {
  return $$('#schedule-weekdays input:checked').map((input) => input.value);
}

function buildScheduleExpressions() {
  const mode = $('#schedule-mode').value;
  if (mode === 'custom') return splitSchedules($('#schedule-custom').value);
  const times = scheduleTimes();
  if (!times.length) throw new Error('Mindestens eine Uhrzeit auswählen');
  let day = '*'; let weekday = '*';
  if (mode === 'weekdays') weekday = 'mon-fri';
  else if (mode === 'weekends') weekday = 'sat,sun';
  else if (mode === 'selected') {
    const selected = selectedScheduleWeekdays();
    if (!selected.length) throw new Error('Mindestens einen Wochentag auswählen');
    weekday = selected.join(',');
  } else if (mode === 'monthly') day = String(Math.max(1, Math.min(28, +$('#schedule-day').value || 1)));
  return times.map((value) => {
    const [hour, minute] = value.split(':').map(Number);
    return `${minute} ${hour} ${day} * ${weekday}`;
  });
}

function updateSchedulePreview() {
  const mode = $('#schedule-mode').value;
  $('#schedule-times').classList.toggle('hidden', mode === 'custom');
  $('#add-schedule-time').classList.toggle('hidden', mode === 'custom');
  $('#schedule-weekdays').classList.toggle('hidden', mode !== 'selected');
  $('#schedule-month-day').classList.toggle('hidden', mode !== 'monthly');
  $('#schedule-custom-field').classList.toggle('hidden', mode !== 'custom');
  $$('#schedule-times input').forEach((input) => { input.disabled = mode === 'custom'; input.required = mode !== 'custom'; });
  $('#schedule-custom').disabled = mode !== 'custom'; $('#schedule-custom').required = mode === 'custom';
  try {
    const expressions = buildScheduleExpressions();
    $('#schedule-form').elements.expressions.value = expressions.join(';');
    $('#schedule-preview').textContent = `${scheduleSummary(expressions.join(';'))} · Europe/Berlin · ${expressions.length} Ausführungszeit${expressions.length === 1 ? '' : 'en'}`;
    $('#schedule-preview').classList.remove('error');
  } catch (error) {
    $('#schedule-form').elements.expressions.value = '';
    $('#schedule-preview').textContent = error.message;
    $('#schedule-preview').classList.add('error');
  }
}

function setScheduleEditor(value) {
  const expressions = splitSchedules(value);
  const modeSelect = $('#schedule-mode');
  $('#schedule-times').innerHTML = '';
  $$('#schedule-weekdays input').forEach((input) => { input.checked = false; });
  $('#schedule-custom').value = '';
  $('#schedule-day').value = '1';
  if (!expressions.length) {
    modeSelect.value = 'daily';
    addScheduleTime('02:00');
    updateSchedulePreview();
    return;
  }
  const parsed = expressions.map((expression) => expression.split(' '));
  const simple = parsed.every((parts) => parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]));
  let mode = 'custom';
  if (simple) {
    const day = parsed[0][2], month = parsed[0][3], weekday = parsed[0][4];
    const sameRule = parsed.every((parts) => parts[2] === day && parts[3] === month && parts[4] === weekday);
    if (sameRule && month === '*') {
      if (day === '*' && weekday === '*') mode = 'daily';
      else if (day === '*' && ['1-5', 'mon-fri'].includes(weekday)) mode = 'weekdays';
      else if (day === '*' && ['0,6', '6,0', 'sat,sun', 'sun,sat'].includes(weekday)) mode = 'weekends';
      else if (day === '*' && weekday !== '*') mode = 'selected';
      else if (/^\d+$/.test(day) && weekday === '*') mode = 'monthly';
    }
  }
  modeSelect.value = mode;
  if (mode === 'custom') {
    $('#schedule-custom').value = expressions.join('\n');
    addScheduleTime('02:00');
  } else {
    parsed.forEach(([minute, hour]) => addScheduleTime(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`));
    if (mode === 'selected') parsed[0][4].split(',').forEach((day) => {
      const input = $(`#schedule-weekdays input[value="${day}"]`); if (input) input.checked = true;
    });
    if (mode === 'monthly') $('#schedule-day').value = parsed[0][2];
  }
  updateSchedulePreview();
}

function applyUserPermissions() {
  const admin = state.currentUser?.role === 'admin';
  $$('[data-admin-only]').forEach((element) => element.classList.toggle('hidden', !admin));
  $$('[data-admin-only-block]').forEach((element) => element.classList.toggle('hidden', !admin));
  $('#current-user').textContent = state.currentUser ? `${state.currentUser.username} · ${admin ? 'Administrator' : 'Benutzer'}` : '';
  if (!admin && ['hosts', 'repositories', 'archives', 'restore', 'notifications', 'users', 'backups', 'settings', 'diagnostics'].includes(hashView())) {
    history.replaceState(null, '', '#dashboard');
    goToView('dashboard', false);
    return;
  }
  // Die Ansicht wird vor der Sitzungswiederherstellung bereits aus dem Hash
  // gesetzt. Sobald Benutzer und Rolle bekannt sind, müssen Sichtbarkeit und
  // aktiver Zustand der System-Reiter deshalb erneut synchronisiert werden.
  syncSystemWorkspaceNavigation(hashView());
}

function parseHashState() {
  const raw = location.hash.replace(/^#/, '') || 'dashboard';
  const [viewPart, query = ''] = raw.split('?', 2);
  const view = validView(viewPart) ? viewPart : 'dashboard';
  const params = new URLSearchParams(query);
  const allowed = new Set(['all', 'active', 'failed', 'success', 'warning', 'cancelled', 'queued', 'running']);
  const status = allowed.has(params.get('status')) ? params.get('status') : 'all';
  const requestedSection = params.get('section') || '';
  const section = view === 'help' && /^help-[a-z0-9-]+$/.test(requestedSection) ? requestedSection : '';
  return {view, status, section};
}

class ApiError extends Error {
  constructor(status, message, path, sessionState = '') {
    super(message || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = Number(status) || 0;
    this.path = path;
    this.sessionState = sessionState;
  }
}

function browserSafeErrorMessage(value) {
  const text = String(value || '').trim();
  const technical = text.includes('Traceback (most recent call last)')
    || text.includes('During handling of the above exception')
    || /(?:^|\n)\s*File ["']/.test(text);
  return technical
    ? 'Unerwarteter interner Fehler. Details wurden im Debug-Log gespeichert.'
    : text;
}

async function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const securityHeaders = ['GET', 'HEAD', 'OPTIONS'].includes(method) ? {} : {'X-BBM-Request': '1'};
  const headers = {'Content-Type': 'application/json', ...reloadAuthorizationHeaders(), ...securityHeaders, ...options.headers};
  const response = await fetch('/api' + path, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
  });
  if (!response.ok) {
    let detail;
    try { detail = (await response.json()).detail; } catch { detail = response.statusText; }
    const rawMessage = Array.isArray(detail) ? detail.map((item) => item.msg).join(', ') : detail;
    const message = translateMessage(browserSafeErrorMessage(rawMessage));
    const error = new ApiError(response.status, message, path);
    // Nur ein echter HTTP-401 beendet die lokale Anmeldung. Fehlermeldungen aus
    // Borg, SSH oder Diagnose dürfen auch dann nicht abmelden, wenn sie Wörter
    // wie „Session“ oder „Token“ enthalten.
    if (response.status === 401 && path !== '/auth/login') setTimeout(() => logout(false), 0);
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

// Only trusted interaction signals activity. View refreshes, focus changes
// and background timers never send an independent keepalive.
let lastActivitySent = -Infinity;
let activityTimer = null;
function reportActivity() {
  activityTimer = null;
  if (!state.currentUser) return;
  lastActivitySent = performance.now();
  // Normal 401 handling signs out an expired session. A transient network
  // failure can be retried on the next interaction.
  api('/auth/activity', {method: 'POST'}).catch(() => { lastActivitySent = -Infinity; });
}

function onUserActivity(event) {
  if (!event.isTrusted || !state.currentUser || document.hidden) return;
  const wait = 3000 - (performance.now() - lastActivitySent);
  if (activityTimer !== null) clearTimeout(activityTimer);
  if (wait <= 0) reportActivity();
  else {
    const due = performance.now() + wait;
    activityTimer = setTimeout(() => {
      activityTimer = null;
      // Do not count an old interaction after suspension of this tab.
      if (performance.now() - due < 1000) reportActivity();
    }, wait);
  }
}
for (const type of ['pointerdown', 'click', 'keydown', 'input', 'change', 'wheel', 'touchstart']) {
  document.addEventListener(type, onUserActivity, {capture: true, passive: true});
}

let loginInProgress = false;

async function verifyBrowserSession() {
  const response = await fetch('/api/auth/status', {credentials: 'same-origin', cache: 'no-store', headers: reloadAuthorizationHeaders()});
  let body = {};
  try { body = await response.json(); } catch { /* textlose Antwort */ }
  if (!response.ok) {
    throw new ApiError(
      response.status, body.detail || 'Der Browser hat die Sitzung nicht übernommen.',
      '/auth/status', response.headers.get('X-BBM-Session-State') || '',
    );
  }
  return body;
}

function showLoginScreen(message = '') {
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  if (message) $('#login-error').textContent = message;
}

async function submitLogin(event) {
  event.preventDefault();
  if (loginInProgress) return;
  loginInProgress = true;
  const errorBox = $('#login-error');
  const usernameInput = $('#login-username');
  const passwordInput = $('#login-password');
  errorBox.textContent = '';
  try {
    const secondFactorField = $('#login-second-factor-field');
    const secondFactorInput = $('#login-second-factor');
    const response = await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json', 'X-BBM-Request': '1'},
      body: JSON.stringify({
        username: usernameInput.value.trim(),
        password: passwordInput.value,
        second_factor: secondFactorField?.classList.contains('hidden') ? null : (secondFactorInput?.value || null),
      }),
    });
    let body = {};
    try { body = await response.json(); } catch { /* textlose Antwort */ }
    if (response.status === 202 && body.status === 'two-factor-required') {
      secondFactorField.classList.remove('hidden');
      secondFactorInput.required = true;
      errorBox.textContent = 'Passwort korrekt. Jetzt den 2FA-Code oder einen Wiederherstellungscode eingeben.';
      secondFactorInput.focus();
      return;
    }
    if (!response.ok) throw new Error(body.detail || 'Anmeldung abgelehnt');
    storeReloadSessionToken(body.reload_token || '');
    // Erst nachweisen, dass der Browser den HttpOnly-Cookie wirklich gespeichert
    // und bei einer zweiten Anfrage zurückgesendet hat. Dadurch kann die WebUI
    // nicht mehr scheinbar erfolgreich anmelden und erst beim Reload scheitern.
    const verifiedUser = await verifyBrowserSession();
    state.currentUser = verifiedUser;
    applyUserPreferences(false);
    passwordInput.value = '';
    if ($('#login-second-factor')) $('#login-second-factor').value = '';
    $('#login-second-factor-field')?.classList.add('hidden');
    if ($('#login-second-factor')) $('#login-second-factor').required = false;
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    applyUserPermissions();
    goToView(hashView(), false);
    if (verifiedUser.must_change_password) { openPasswordDialog(true); return; }
    await loadAll();
    scheduleSystemHealthPoll(0);
    scheduleHeaderNetworkPoll(0);
  } catch (error) {
    state.currentUser = null;
    storeReloadSessionToken('');
    showLoginScreen();
    errorBox.textContent = `Anmeldung fehlgeschlagen: ${error.message}`;
    passwordInput.value = '';
    passwordInput.focus();
  } finally {
    loginInProgress = false;
  }
}

const loginForm = $('#login-form');
if (loginForm) loginForm.addEventListener('submit', submitLogin);

async function loadPublicVersion() {
  try {
    const response = await fetch('/api/ready', {credentials: 'same-origin', cache: 'no-store'});
    const body = await response.json();
    if (body.version) $('#login-version').textContent = `v${body.version}`;
  } catch { /* Statische Fallback-Version bleibt sichtbar. */ }
}
loadPublicVersion();

let toastTimer = null;

function hideToast() {
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  $('#toast').classList.remove('show');
}

function toast(message, bad = false, autoHideMs = null) {
  const element = $('#toast');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  element.replaceChildren();
  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = message;
  element.append(text);
  if (bad) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Schließen');
    close.textContent = '×';
    close.onclick = hideToast;
    element.append(close);
  }
  element.style.background = bad ? '#a83d36' : '';
  element.classList.toggle('error', bad);
  element.classList.add('show');
  if (!bad) toastTimer = setTimeout(hideToast, 3200);
  else if (Number(autoHideMs) > 0) toastTimer = setTimeout(hideToast, Number(autoHideMs));
}

async function copyText(value, successMessage, fallbackTitle = 'Text kopieren') {
  const text = String(value || '').trim();
  if (!text) throw new Error('Kein kopierbarer Inhalt vorhanden');
  try {
    await navigator.clipboard.writeText(text);
  } catch (_clipboardError) {
    const field = document.createElement('textarea');
    field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0';
    document.body.append(field); field.select();
    const copied = document.execCommand && document.execCommand('copy');
    field.remove();
    if (!copied) { showTextDialog(fallbackTitle, text); return false; }
  }
  toast(successMessage);
  return true;
}


function activeRunSubject(run) {
  return run.job_name || (!run.job_id ? 'Repository-Verwaltung' : `Job ${run.job_id}`);
}

function currentActiveRun() {
  const active = [...(state.activeRuns || [])];
  const running = active.filter((run) => run.status === 'running').sort((left, right) => {
    const leftTime = serverDate(left.started_at || left.created_at)?.getTime() || Number(left.id);
    const rightTime = serverDate(right.started_at || right.created_at)?.getTime() || Number(right.id);
    return rightTime - leftTime;
  });
  if (running.length) return running[0];
  return active.filter((run) => run.status === 'queued').sort((left, right) => Number(left.id) - Number(right.id))[0] || null;
}

function renderHeaderStatus() {
  const element = $('#sync-state');
  if (!element) return;
  const run = currentActiveRun();
  if (run) {
    const extra = Math.max(0, (state.activeRuns || []).length - 1);
    const status = run.status === 'running' ? 'läuft' : 'wartet';
    const subject = `#${run.id} · ${activeRunSubject(run)}`;
    const detail = `${run.action || 'Ausführung'} · ${status}${extra ? ` · +${extra}` : ''}`;
    element.className = 'sync-state pending has-tasks';
    element.innerHTML = `<span class="sync-indicator" aria-hidden="true"></span><span><b>${esc(subject)}</b><small>${esc(detail)}</small></span>`;
    element.disabled = false;
    element.title = `Live-Log von Ausführung #${run.id} öffnen`;
    element.dataset.runId = String(run.id);
    return;
  }
  delete element.dataset.runId;
  const display = state.syncDisplay || {message: 'Aktuell', kind: 'idle'};
  element.className = `sync-state ${display.kind || 'idle'}`;
  element.innerHTML = `<span class="sync-indicator" aria-hidden="true"></span><span>${esc(display.message || 'Aktuell')}</span>`;
  element.disabled = true;
  element.title = '';
}

function openCurrentActiveRun() {
  const run = currentActiveRun();
  if (run) showRun(run.id);
}

function openActiveRun(id) { showRun(id); }

function setActiveRuns(runs) {
  state.activeRuns = (runs || []).filter((run) => activeRunStatus(run.status));
  renderHeaderStatus();
}

function updateActiveRun(run) {
  const items = (state.activeRuns || []).filter((item) => Number(item.id) !== Number(run.id));
  if (activeRunStatus(run.status)) items.push(run);
  setActiveRuns(items);
}

function setSyncState(message, kind = 'idle', persistent = false) {
  clearTimeout(state.syncResetTimer);
  state.syncDisplay = {message, kind, persistent};
  renderHeaderStatus();
  if (!persistent && kind !== 'pending') {
    state.syncResetTimer = setTimeout(() => {
      state.syncDisplay = {message: 'Aktuell', kind: 'idle', persistent: false};
      renderHeaderStatus();
    }, kind === 'error' ? 8000 : 4200);
  }
}

function actionButton(explicit = null) {
  if (explicit instanceof HTMLButtonElement) return explicit;
  return document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
}

function markButtonBusy(button, label = 'Wird ausgeführt …') {
  if (!button) return () => {};
  const originalText = button.textContent;
  const originalDisabled = button.disabled;
  button.disabled = true;
  button.classList.add('action-busy');
  button.textContent = label;
  return () => {
    button.disabled = originalDisabled;
    button.classList.remove('action-busy');
    if (button.textContent === label || button.textContent === window.BBMI18n?.translateMessage(label)) button.textContent = originalText;
  };
}

function activeRunStatus(status) {
  return ['queued', 'running'].includes(status);
}

function runImpact(jobId, actionName) {
  const job = state.jobs.find((item) => item.id === Number(jobId)) || state.dashboard?.jobs?.find(item => item.id === Number(jobId));
  return {
    areas: ['dashboard', 'runs', 'repositories', 'jobs'],
    repositoryId: job?.repository_id || null,
    refreshArchives: ['backup', 'prune', 'compact'].includes(actionName),
  };
}

function setRepositoryStatus(message, bad = false, details = '', pending = false) {
  const box = $('#repo-operation-status');
  if (!box) return;
  box.classList.remove('hidden', 'error-state', 'success-state', 'pending-state');
  box.classList.add(pending ? 'pending-state' : (bad ? 'error-state' : 'success-state'));
  state.repositoryStatusDetails = details || '';
  const heading = pending ? 'Repository-Aktion läuft' : (bad ? 'Repository-Aktion fehlgeschlagen' : 'Repository-Aktion erfolgreich');
  const detailsButton = details
    ? `<button type="button" class="secondary" ${bbmAction('showRepositoryStatusDetails')}>Technische Details anzeigen</button>`
    : '';
  box.innerHTML = `<b>${heading}</b><span>${esc(message)}</span>${detailsButton}`;
}

function showRepositoryStatusDetails() {
  if (state.repositoryStatusDetails) showTextDialog('Technische Repository-Details', state.repositoryStatusDetails);
}

function clearRepositoryStatus() {
  const box = $('#repo-operation-status');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
  state.repositoryStatusDetails = '';
}

function validView(view) {
  return Boolean($(`#view-${view}`) && ($(`[data-view="${view}"]`) || SYSTEM_VIEWS.has(view)));
}

function isSystemView(view) {
  return SYSTEM_VIEWS.has(view);
}

function hashView() {
  return parseHashState().view;
}

function setMobileNavigation(open) {
  const sidebar = document.querySelector('aside');
  const toggle = $('#mobile-nav-toggle');
  if (!sidebar || !toggle) return;
  sidebar.classList.toggle('mobile-open', Boolean(open));
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  toggle.textContent = open ? 'Schließen' : 'Menü';
}

function syncSystemWorkspaceNavigation(view = hashView()) {
  const systemView = isSystemView(view);
  const admin = state.currentUser?.role === 'admin';
  const systemTabs = $('#system-workspace-tabs');
  if (systemTabs) systemTabs.classList.toggle('hidden', !(systemView && admin));
  $$('[data-system-view]').forEach((item) => {
    const active = Boolean(systemView && admin && item.dataset.systemView === view);
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
    item.tabIndex = active ? 0 : -1;
  });
}

// Only explicit navigation ends an edit. Polling, saving and internal actions
// (including a prepared archive selection) must not clear the current form.
let viewRevision = 0;
function resetDepartingView(nextView, reselect = false) {
  const previous = $('.view.active')?.id?.slice(5);
  if (!previous || (previous === nextView && !reselect)) return;
  viewRevision++;
  if (state.entityEditForm) closeEntityEditDialog({reset: false, restoreScroll: false});
  dirtyViews.delete(previous);
  hideToast();
  switch (previous) {
    case 'hosts':
      resetHostForm();
      resetHostSshActionForm();
      break;
    case 'repositories':
      resetRepositoryForm();
      $('#repository-folder-browser').classList.add('hidden');
      $('#repository-discovery-list').replaceChildren();
      $('#repository-browser-list').replaceChildren();
      break;
    case 'jobs':
      resetJobForm();
      state.openJobActions.clear();
      renderJobs();
      break;
    case 'schedules': resetScheduleForm(); break;
    case 'users': resetUserForm(); break;
    case 'runs':
      state.runSelection.clear();
      updateRunSelectionControls();
      break;
    case 'archives':
      resetArchiveExports();
      closeArchiveBrowser();
      $('#archive-diff-content-only').checked = $('#archive-diff-content-only').defaultChecked;
      markArchivesStale();
      break;
    case 'restore': {
      const form = $('#restore-form');
      state.restoreArchiveRequest = null;
      form.reset();
      form.elements.archive.replaceChildren();
      form.elements.target_host_id.value = '';
      delete form.dataset.destinationMode;
      $('#restore-status').classList.add('hidden');
      toggleRestoreDestination();
      renderRestoreTargets();
      break;
    }
    case 'settings':
      state.excludeTemplateDrafts = null;
      $('#settings-form').reset();
      renderSettings();
      break;
    case 'notifications':
      $('#notification-form').reset();
      $('#notification-form-status').classList.add('hidden');
      renderNotifications();
      break;
    case 'profile':
      $('#profile-password-form').reset();
      $('#profile-preferences-form').reset();
      break;
    case 'backups':
      $$('#view-backups form').forEach(form => form.reset());
      state.clientCacheInventory = null;
      $('#client-cache-restore-list').replaceChildren();
      $('#cache-backup-client-hosts').selectedIndex = -1;
      for (const id of ['backup-restore-status', 'client-cache-restore-status', 'backup-upload-status']) {
        $('#' + id).classList.add('hidden');
      }
      toggleCacheBackupEncryption();
      renderCacheBackupHostOptions();
      updateCacheRestoreControls();
      break;
    case 'diagnostics': resetSystemDiagnostics(); break;
  }
}

function goToView(view, updateHash = true, preferredArchive = '', reselect = false) {
  if (!validView(view)) view = 'dashboard';
  resetDepartingView(view, reselect);
  if (view === 'runs' && updateHash) setRunFilter('all');
  const systemView = isSystemView(view);
  const sidebarView = systemView ? 'settings' : view;
  const button = $(`[data-view="${sidebarView}"]`);
  $$('nav button').forEach((item) => item.classList.toggle('active', item === button));
  $$('.view').forEach((item) => item.classList.toggle('active', item.id === 'view-' + view));
  syncSystemWorkspaceNavigation(view);
  $('#page-title').textContent = systemView ? 'System' : (button?.textContent || 'Übersicht');
  if (updateHash) {
    const targetHash = view === 'runs' && state.runFilter !== 'all' ? `#runs?status=${state.runFilter}` : '#' + view;
    if (location.hash !== targetHash) history.pushState(null, '', targetHash);
  }
  if (view !== 'runs') requestViewRefresh();
  else if (refreshInitialized) { stopViewRefresh(); scheduleRefresh(); }
  if (view === 'archives') refreshArchiveExports();
  if (view === 'releases') loadReleaseNotes();
  if (view === 'help') loadHelpLanguage(currentLanguage());
  if (view === 'profile') loadProfilePage().catch((error) => toast(error.message, true));
  if (view === 'restore') syncRestoreArchives(Boolean(preferredArchive), preferredArchive);
  if (view === 'runs') {
    syncRunFilterControls();
    if (updateHash && state.settings) loadRunsOnly();
  }
  if (window.matchMedia('(max-width: 760px)').matches) setMobileNavigation(false);
}

async function goToRuns(status = 'all') {
  setRunFilter(status);
  const targetHash = status === 'all' ? '#runs' : `#runs?status=${encodeURIComponent(status)}`;
  if (location.hash !== targetHash) history.pushState(null, '', targetHash);
  goToView('runs', false);
  await loadRunsOnly();
}

function bindHelpNavigation() {
  $$('.help-toc a').forEach((anchor) => {
    anchor.onclick = (event) => {
      event.preventDefault();
      const target = new URL(anchor.href).hash || '#help';
      if (location.hash !== target) history.pushState(null, '', target);
      const parsed = parseHashState();
      goToView('help', false);
      scrollToHelpSection(parsed.section, true);
    };
  });
}

async function loadHelpLanguage(language = currentLanguage()) {
  const normalized = language === 'en' ? 'en' : 'de';
  const container = $('#help-container');
  if (!container || state.helpLanguage === normalized) return;
  container.className = 'help-fragment-loading';
  container.textContent = normalized === 'en' ? 'Loading manual …' : 'Anleitung wird geladen …';
  try {
    const response = await fetch(`/static/help.${normalized}.html?v=1.5.8`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    container.innerHTML = await response.text();
    container.className = '';
    state.helpLanguage = normalized;
    bindHelpNavigation();
    const section = parseHashState().section;
    if (hashView() === 'help' && section) scrollToHelpSection(section);
  } catch (error) {
    container.className = 'empty error';
    container.textContent = normalized === 'en' ? `Manual could not be loaded: ${error.message}` : `Anleitung konnte nicht geladen werden: ${error.message}`;
  }
}

function scrollToHelpSection(section, smooth = false) {
  if (!section) return;
  const target = document.getElementById(section);
  if (!target || !target.closest('#view-help')) return;
  requestAnimationFrame(() => target.scrollIntoView({behavior: smooth ? 'smooth' : 'auto', block: 'start'}));
}

async function handleLocationChange() {
  const parsed = parseHashState();
  setRunFilter(parsed.status);
  goToView(parsed.view, false);
  if (parsed.view === 'help') scrollToHelpSection(parsed.section);
  if (parsed.view === 'runs' && state.settings) await loadRunsOnly();
}

window.addEventListener('hashchange', handleLocationChange);
window.addEventListener('popstate', handleLocationChange);

function runStatusLabel(status) {
  return ({all: 'alle', active: 'laufend/wartend', queued: 'wartet', running: 'läuft', success: 'erfolgreich', warning: 'Warnung', failed: 'fehlgeschlagen', cancelled: 'abgebrochen'})[status] || status;
}

function canSelectRun(run) {
  return !activeRunStatus(run.status) && !run.retention_protected;
}

function runRow(run, allowSelection) {
  const subject = run.job_name || (!run.job_id ? 'Repository-Verwaltung' : `Job ${run.job_id}`);
  const active = ['queued', 'running'].includes(run.status);
  const admin = state.currentUser?.role === 'admin';
  const runTitle = admin
    ? `<button class="entity-link" ${bbmAction('showRun', run.id)}>#${run.id} · ${esc(subject)}</button>`
    : `<b>#${run.id} · ${esc(subject)}</b>`;
  const protectedHint = run.retention_protected ? '<span class="muted retention-protected" title="Neuester erfolgreicher oder mit Warnung abgeschlossener Backup-Stand dieses vorhandenen Jobs; nur über Alle Protokolle löschen entfernbar.">Letzter Stand geschützt</span>' : '';
  const actions = admin
    ? `<div class="table-actions"><button class="secondary" ${bbmAction('showRun', run.id)}>${active ? 'Live-Log' : 'Details'}</button>${active ? `<button class="danger" ${bbmAction('cancelExecution', run.id)}>Stoppen</button>` : `${run.job_id ? `<button class="secondary" ${bbmAction('retryExecution', run.id)}>Wiederholen</button>` : ''}${run.retention_protected ? protectedHint : `<button class="danger ghost" ${bbmAction('deleteExecution', run.id)}>Löschen</button>`}`}</div>`
    : '<span class="muted">Nur Ansicht</span>';
  const selection = canSelectRun(run)
    ? `<input type="checkbox" data-run-select="${run.id}" aria-label="Protokoll #${run.id} auswählen"/>`
    : '–';
  return `<tr>${allowSelection ? `<td class="run-selection-cell" data-label="Auswahl">${selection}</td>` : ''}<td data-label="Status"><span class="badge ${esc(run.status)}">${esc(runStatusLabel(run.status))}</span></td><td data-label="Lauf">${runTitle}<small>${esc(run.action)}</small></td><td data-label="Zeit">${esc(formatDate(run.created_at))}</td><td data-label="Dauer">${esc(formatDuration(run.duration_seconds))}</td><td data-label="Hinweis">${run.diagnosis ? `<span class="table-note warning-text">${esc(run.diagnosis.title)}</span>` : '–'}</td><td data-label="Aktionen">${actions}</td></tr>`;
}

function runTable(runs, allowSelection = false) {
  if (!runs.length) return '<div class="empty">Keine passenden Ausführungen vorhanden.</div>';
  return `<div class="table-scroll"><table class="data-table runs-table"><thead><tr>${allowSelection ? '<th class="run-selection-cell">Auswahl</th>' : ''}<th>Status</th><th>Lauf</th><th>Zeit (${DISPLAY_TIME_ZONE})</th><th>Dauer</th><th>Hinweis</th><th>Aktionen</th></tr></thead><tbody>${runs.map((run) => runRow(run, allowSelection)).join('')}</tbody></table></div>`;
}


function repositoryAvailabilityChanged(previous, current) {
  const oldState = new Map((previous || []).map((repo) => [Number(repo.id), `${Boolean(repo.initialized)}:${Boolean(repo.repository_present)}:${repo.validation_error || ''}`]));
  return (current || []).some((repo) => oldState.get(Number(repo.id)) !== `${Boolean(repo.initialized)}:${Boolean(repo.repository_present)}:${repo.validation_error || ''}`)
    || oldState.size !== (current || []).length;
}


const viewResources = {
  dashboard: ['dashboard', 'hosts'],
  hosts: ['hosts', 'jobs', 'repos', 'hostSshActions'],
  repositories: ['repos', 'jobs', 'hosts'],
  jobs: ['jobs', 'hosts', 'repos'],
  schedules: ['schedules', 'jobs', 'hosts', 'repos'],
  archives: ['repos', 'hosts', 'jobs', 'managerMounts', 'archiveMountCapability'],
  restore: ['repos', 'hosts', 'jobs'],
  runs: ['runs'],
  backups: ['backups', 'managerBackupTask', 'hosts'],
  users: ['users', 'securityStatus'],
  notifications: ['notifications', 'notificationDeliveries'],
  settings: ['settings', 'system', 'hosts', 'repos', 'runStorage'],
  diagnostics: ['system', 'hosts', 'repos'],
  releases: ['system'],
};

let refreshGeneration = 0;
let refreshFailures = 0;
let refreshInitialized = false;
let refreshController = null;
const dirtyViews = new Set();

function refreshRequests(view, admin, background) {
  const paths = {
    dashboard: '/dashboard', hosts: '/hosts', repos: '/repositories', jobs: '/jobs',
    schedules: '/schedules', runs: '/runs?status=' + encodeURIComponent(state.runFilter),
    activeRuns: '/runs?status=active&limit=100', system: '/system', settings: '/settings',
  };
  if (admin) Object.assign(paths, {
    users: '/users', securityStatus: '/users/security-status', backups: '/backups',
    managerBackupTask: '/backups/tasks/current', managerMounts: '/archive-mounts',
    archiveMountCapability: '/archive-mounts/capability', hostSshActions: '/host-ssh-actions',
    notifications: '/notifications/settings', notificationDeliveries: '/notifications/deliveries?limit=100',
    runStorage: '/runs/storage',
  });
  const keys = new Set(['activeRuns', ...(viewResources[view] || [])]);
  if (!background || !state.settings) keys.add('settings');
  if (!background || !state.system?.app_version) keys.add('system');
  return [...keys].filter(key => paths[key]).map(key => [key, paths[key]]);
}

function renderRefreshedView(view, changed, background, previousRepos) {
  if (changed.has('activeRuns')) setActiveRuns(state.activeRuns);
  if (changed.has('system')) renderSystem();
  if (changed.has('settings')) applyPreferences();
  const editing = dirtyViews.has(view) || state.entityEditForm;
  if (['jobs', 'schedules', 'archives', 'restore'].includes(view) && !editing
      && ['hosts', 'jobs', 'repos'].some(key => changed.has(key))) fillSelects();
  switch (view) {
    case 'dashboard': if (state.dashboard) renderDashboard(state.dashboard); break;
    case 'hosts': if (!editing) renderHostEndpoints(); renderHosts(); break;
    case 'repositories':
      if (!background || !editing || repositoryAvailabilityChanged(previousRepos, state.repos)) renderRepos();
      break;
    case 'jobs': renderJobs(); break;
    case 'schedules': renderSchedules(); break;
    case 'runs': renderRuns(); break;
    case 'settings': if (!editing) renderSettings(); break;
    case 'notifications':
      if (editing) renderNotificationDeliveries();
      else renderNotifications();
      break;
    case 'users': renderUsers(); break;
    case 'archives': renderManagerArchiveMounts(); updateBrowserActions(); break;
    case 'backups':
      renderBackups();
      renderManagerBackupTask();
      if (['queued', 'running'].includes(state.managerBackupTask?.status)) scheduleManagerBackupTaskPoll();
      break;
  }
  applyUserPermissions();
}

async function loadAll(background = false) {
  const user = state.currentUser;
  if (!user || user.must_change_password || (background && document.hidden)) return;
  const view = hashView();
  const filter = state.runFilter;
  const generation = ++refreshGeneration;
  clearTimeout(state.refreshTimer);
  refreshController?.abort();
  const controller = new AbortController();
  refreshController = controller;
  const deadline = setTimeout(() => controller.abort(), 30000);
  if (!background) setSyncState('Ansicht wird aktualisiert …', 'pending', true);
  let failed = false;
  let expired = false;
  try {
    const requests = refreshRequests(view, user.role === 'admin', background);
    const results = await Promise.allSettled(requests.map(([, path]) => api(path, {signal: controller.signal})));
    if (generation !== refreshGeneration || user !== state.currentUser || view !== hashView()) return;
    expired = results.some(result => result.status === 'rejected' && result.reason?.status === 401);
    if (expired) return;
    const previousRepos = state.repos;
    const changed = new Set();
    results.forEach((result, index) => {
      const key = requests[index][0];
      if (result.status === 'rejected') { failed = true; return; }
      if (key === 'runs' && filter !== state.runFilter) return;
      state[key] = key === 'managerBackupTask' && result.value?.status === 'idle' ? null : result.value;
      changed.add(key);
    });
    renderRefreshedView(view, changed, background, previousRepos);
  } catch (error) {
    failed = true;
    if (!background) toast(error.message, true);
  } finally {
    clearTimeout(deadline);
    if (generation === refreshGeneration && state.currentUser && !expired) {
      refreshInitialized = true;
      refreshController = null;
      if (failed) {
        refreshFailures = Math.min(5, refreshFailures + 1);
        setSyncState(currentLanguage() === 'en' ? 'Some data is stale. Retrying…' : 'Daten teilweise veraltet. Neuer Versuch …', 'error', true);
      } else {
        if (!background || refreshFailures) setSyncState('Aktualisiert', 'success');
        refreshFailures = 0;
      }
      scheduleRefresh();
    }
  }
}

function stopViewRefresh() {
  refreshGeneration++;
  clearTimeout(state.refreshTimer);
  refreshController?.abort();
  refreshController = null;
}

function requestViewRefresh() {
  if ((!refreshInitialized && !refreshController) || !state.currentUser || document.hidden) return;
  stopViewRefresh();
  state.refreshTimer = setTimeout(() => loadAll(false), 0);
}

function clearDisplayedRestoreRate() {
  if (state.liveRunId == null) return;
  const value = $('#log-dialog [data-restore-rate]');
  if (value) value.textContent = '–';
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearDisplayedRestoreRate();
    stopViewRefresh();
    clearTimeout(state.systemHealthTimer);
    clearTimeout(state.headerNetworkTimer);
  } else if (state.currentUser && !state.currentUser.must_change_password) {
    loadAll(true);
    for (const [id, tracker] of state.actionRuns) {
      if (!tracker.timer) { tracker.timer = -1; pollRun(id); }
    }
    scheduleManagerBackupTaskPoll(0);
    scheduleSystemHealthPoll(0);
    scheduleHeaderNetworkPoll(0);
  }
});

for (const event of ['input', 'change']) {
  document.addEventListener(event, ({target}) => {
    if (target.closest?.('#settings-form, #notification-form, #job-form, #schedule-form, #restore-form')) dirtyViews.add(hashView());
  });
}

async function loadRunsOnly() {
  const revision = viewRevision;
  const filter = state.runFilter;
  try {
    const [runs, activeRuns] = await Promise.all([
      api(`/runs?status=${encodeURIComponent(filter)}`),
      api('/runs?status=active&limit=100'),
    ]);
    if (revision !== viewRevision || filter !== state.runFilter) return;
    state.runs = runs;
    setActiveRuns(activeRuns);
    renderRuns();
  } catch (error) { if (revision === viewRevision) toast(error.message, true); }
}


async function performAreaRefresh(areas, message = 'Änderungen werden übernommen …') {
  const requested = new Set(areas || []);
  if (!requested.size) return;
  setSyncState(message, 'pending', true);
  const active = hashView();
  const revision = viewRevision;
  const runFilter = state.runFilter;
  const requests = [];
  const add = (name, promise) => requests.push(promise.then((value) => [name, value]));
  if (requested.has('dashboard')) add('dashboard', api('/dashboard'));
  if (requested.has('hosts')) add('hosts', api('/hosts'));
  if (requested.has('repositories')) add('repositories', api('/repositories'));
  if (requested.has('jobs')) add('jobs', api('/jobs'));
  if (requested.has('schedules')) add('schedules', api('/schedules'));
  if (requested.has('runs')) add('runs', api(`/runs?status=${encodeURIComponent(runFilter)}`));
  if (['dashboard', 'runs', 'jobs', 'repositories'].some((area) => requested.has(area))) add('activeRuns', api('/runs?status=active&limit=100'));
  if (requested.has('backups') && state.currentUser?.role === 'admin') add('backups', api('/backups'));
  if (requested.has('users') && state.currentUser?.role === 'admin') add('users', api('/users'));
  if (requested.has('security') && state.currentUser?.role === 'admin') add('security', api('/users/security-status'));
  if (requested.has('runStorage') && state.currentUser?.role === 'admin') add('runStorage', api('/runs/storage'));
  if (requested.has('archiveMounts') && state.currentUser?.role === 'admin') { add('managerMounts', api('/archive-mounts')); add('archiveMountCapability', api('/archive-mounts/capability')); }
  if (requested.has('sshActions') && state.currentUser?.role === 'admin') add('sshActions', api('/host-ssh-actions'));
  if (requested.has('notifications') && state.currentUser?.role === 'admin') { add('notifications', api('/notifications/settings')); add('notificationDeliveries', api('/notifications/deliveries?limit=100')); }

  const values = Object.fromEntries(await Promise.all(requests));
  if (revision !== viewRevision) return;
  if (runFilter !== state.runFilter) delete values.runs;
  if ('dashboard' in values) state.dashboard = values.dashboard;
  if ('hosts' in values) state.hosts = values.hosts;
  if ('repositories' in values) state.repos = values.repositories;
  if ('jobs' in values) state.jobs = values.jobs;
  if ('schedules' in values) state.schedules = values.schedules;
  if ('runs' in values) state.runs = values.runs;
  if ('activeRuns' in values) setActiveRuns(values.activeRuns);
  if ('backups' in values) state.backups = values.backups;
  if ('users' in values) state.users = values.users;
  if ('security' in values) state.securityStatus = values.security;
  if ('runStorage' in values) state.runStorage = values.runStorage;
  if ('managerMounts' in values) state.managerMounts = values.managerMounts;
  if ('archiveMountCapability' in values) state.archiveMountCapability = values.archiveMountCapability;
  if ('sshActions' in values) state.hostSshActions = values.sshActions;
  if ('notifications' in values) state.notifications = values.notifications;
  if ('notificationDeliveries' in values) state.notificationDeliveries = values.notificationDeliveries;

  if ('dashboard' in values) renderDashboard(state.dashboard);
  if ('hosts' in values || 'sshActions' in values) renderHosts();
  if ('repositories' in values) renderRepos();
  if ('jobs' in values) renderJobs();
  if ('schedules' in values) renderSchedules();
  if ('runs' in values) renderRuns();
  if ('backups' in values) renderBackups();
  if ('users' in values || 'security' in values) renderUsers();
  if ('runStorage' in values && active === 'settings' && !dirtyViews.has('settings')) renderSettings();
  if ('managerMounts' in values || 'archiveMountCapability' in values) { renderManagerArchiveMounts(); if (state.archiveData) renderArchives(); }
  if (('notifications' in values || 'notificationDeliveries' in values) && !dirtyViews.has('notifications')) renderNotifications();
  if (['hosts', 'repositories', 'jobs'].some((area) => requested.has(area))) fillSelects(active);
  setSyncState(`Aktualisiert · ${new Date().toLocaleTimeString(currentLocale())}`, 'success');
}

function refreshAreas(areas, message) {
  state.refreshQueue = state.refreshQueue.catch(() => {}).then(() => performAreaRefresh(areas, message));
  return state.refreshQueue.catch((error) => {
    setSyncState('Aktualisierung fehlgeschlagen', 'error');
    toast(error.message, true);
    throw error;
  });
}

function watchRunCompletion(runId, context = {}) {
  const id = Number(runId);
  const tracker = state.actionRuns.get(id) || {areas: [], repositoryId: null, refreshArchives: false, timer: null};
  tracker.areas = [...new Set([...(tracker.areas || []), ...(context.areas || ['dashboard', 'runs'])])];
  tracker.repositoryId = context.repositoryId || tracker.repositoryId;
  tracker.refreshArchives = Boolean(tracker.refreshArchives || context.refreshArchives);
  state.actionRuns.set(id, tracker);
  if (!tracker.timer) { tracker.timer = -1; pollRun(id); }
}

async function pollRun(runId) {
  const tracker = state.actionRuns.get(runId);
  if (!tracker || !state.currentUser) return;
  if (document.hidden) { tracker.timer = null; return; }
  let ownsLiveRequest = false;
  let requestedOffset = 0;
  let liveSession = state.liveLogSession;
  try {
    const liveDialogOpen = state.liveRunId === runId && $('#log-dialog').open;
    const requestLiveLog = liveDialogOpen && !state.liveLogRequestPending;
    requestedOffset = Number(state.liveLogOffset || 0);
    liveSession = state.liveLogSession;
    if (requestLiveLog) {
      state.liveLogRequestPending = true;
      ownsLiveRequest = true;
    }
    const measureRestore = requestLiveLog && $('#log-dialog').dataset.action === 'restore';
    const liveQuery = requestLiveLog
      ? `?live=true&log_offset=${requestedOffset}${measureRestore ? '&restore_rate=true' : ''}`
      : '?include_details=false';
    let run = await api('/runs/' + runId + liveQuery);
    updateActiveRun(run);
    if (!tracker.repositoryId && run.job_id) tracker.repositoryId = state.jobs.find((job) => job.id === run.job_id)?.repository_id || null;
    const sameLiveSession = state.liveRunId === runId && state.liveLogSession === liveSession && $('#log-dialog').open;
    if (requestLiveLog && sameLiveSession) {
      // Ignore a stale response when another request has already advanced the
      // file offset. This prevents the same header block from being appended
      // repeatedly when the dialog is opened while a status poll is in flight.
      const currentOffset = Number(state.liveLogOffset || 0);
      if (run.log_reset || currentOffset === requestedOffset) {
        renderRunDialog(run, {appendLog: true});
        if (run.log_offset != null) state.liveLogOffset = Number(run.log_offset);
      }
    }
    if (activeRunStatus(run.status)) {
      setSyncState(`Ausführung #${runId} ${run.status === 'queued' ? 'wartet' : 'läuft'} …`, 'pending', true);
      tracker.timer = setTimeout(() => pollRun(runId), liveDialogOpen ? 1800 : 1500);
      return;
    }
    if (sameLiveSession) {
      // Load the configured complete view exactly once after completion. During
      // the run a bounded head/tail view avoids repeatedly reading and encoding
      // several megabytes of file-list output.
      run = await api('/runs/' + runId);
      updateActiveRun(run);
      renderRunDialog(run);
    }
    await refreshAreas(tracker.areas, `Ausführung #${runId} abgeschlossen · Ansichten werden aktualisiert …`);
    state.actionRuns.delete(runId);
    if (tracker.refreshArchives && hashView() === 'archives' && Number($('#archive-repository').value) === Number(tracker.repositoryId)) {
      await loadArchives({silent: true});
    }
    const good = ['success', 'warning'].includes(run.status);
    const label = run.status === 'success' ? 'erfolgreich abgeschlossen' : run.status === 'warning' ? 'mit Warnung abgeschlossen' : run.status === 'cancelled' ? 'abgebrochen' : 'fehlgeschlagen';
    setSyncState(`Ausführung #${runId} ${label}`, good ? 'success' : 'error');
    toast(`Ausführung #${runId} ${label}`, !good, good ? null : 6000);
  } catch (error) {
    if (ownsLiveRequest && state.liveLogSession === liveSession) clearDisplayedRestoreRate();
    tracker.timer = setTimeout(() => pollRun(runId), 1500);
    setSyncState(`Status von Ausführung #${runId} wird erneut abgefragt …`, 'pending', true);
  } finally {
    if (ownsLiveRequest && state.liveLogSession === liveSession) state.liveLogRequestPending = false;
  }
}

function syncRunFilterControls() {
  const filter = $('#runs-filter');
  if (filter) filter.value = state.runFilter;
  const search = $('#runs-search');
  if (search && search.value !== state.runSearch) search.value = state.runSearch;
  const label = $('#runs-filter-label');
  if (label) label.textContent = state.runFilter === 'all' ? 'Alle Ausführungen' : `Filter: ${runStatusLabel(state.runFilter)}`;
}


function sourceStatsLimitationText(limitations) {
  if (!Array.isArray(limitations) || !limitations.length) return '';
  const english = currentLocale().toLowerCase().startsWith('en');
  const parts = limitations.map((item) => {
    const count = Number(item?.count || 0);
    switch (item?.code) {
      case 'fallback': return english ? 'Python 3 unavailable; fallback scan used' : 'Python 3 fehlt; Fallback-Scan verwendet';
      case 'unsupported-patterns': return english ? `${count} exclusion pattern${count === 1 ? '' : 's'} could not be mirrored safely` : `${count} Ausschlussmuster konnten nicht sicher berücksichtigt werden`;
      case 'nodump-unavailable': return english ? 'nodump could not be checked' : 'nodump konnte nicht geprüft werden';
      case 'read-warnings': return english ? `${count} path read warning${count === 1 ? '' : 's'}` : `${count} Lese-/Zugriffswarnung${count === 1 ? '' : 'en'}`;
      default: return english ? 'scan result is limited' : 'Scanergebnis ist eingeschränkt';
    }
  });
  return `${english ? 'Scan limited' : 'Scan eingeschränkt'}: ${parts.join('; ')}`;
}

function sourceStatsLine(job, refreshable = false) {
  const hasStats = job.source_size_bytes != null || job.source_file_count != null;
  const sourceLabel = job.source_stats_origin === 'scan' ? 'Ausschlussbereinigter Quellen-Scan' : 'Letztes Backup';
  const values = hasStats
    ? `${formatBytes(job.source_size_bytes)} · ${job.source_file_count == null ? '–' : Number(job.source_file_count).toLocaleString(currentLocale())} Dateien`
    : 'noch nicht ermittelt';
  const checked = job.source_stats_checked_at ? formatDate(job.source_stats_checked_at) : '–';
  const limitation = sourceStatsLimitationText(job.source_stats_limitations);
  const detail = [sourceLabel, checked, limitation].filter(Boolean).join(' · ');
  const refresh = refreshable && state.currentUser?.role === 'admin'
    ? `<button type="button" class="inline-action" ${bbmAction('action', job.id, 'source-stats')}>Aktualisieren</button>`
    : '';
  return `<span class="source-stat-line"><span class="source-stat-copy"><span><b>Quellenstatistik:</b> ${values}</span><small class="${limitation ? 'warning-text' : ''}">${hasStats ? esc(detail) : 'Noch keine Quellenstatistik gespeichert'}</small></span>${refresh}</span>`;
}

function entityId(id) {
  return Number.isInteger(id) ? `<small><code>#${id}</code></small>` : '';
}

function jobRepositoryOptions(repos) {
  return repos.map((repo) => `<option value="${repo.id}">#${repo.id} – ${esc(repo.name)}</option>`).join('');
}

function dashboardJobTable(jobs) {
  if (!jobs?.length) return '<div class="empty">Noch keine Backup-Jobs angelegt.</div>';
  const rows = sortedDashboardJobs(jobs).map((job) => {
    const last = job.last_run;
    const schedule = job.schedule_mode === 'scheduled' && job.schedule_names?.length
      ? job.schedule_names.join(', ') : 'Manuell';
    const admin = state.currentUser?.role === 'admin';
    const lastRun = last
      ? `<span class="dashboard-run-stack"><span>${admin ? `<button class="entity-link" ${bbmAction('showRun', last.id)}>#${last.id} · ${esc(formatDate(last.created_at))}</button>` : `<b>#${last.id} · ${esc(formatDate(last.created_at))}</b>`}</span><small class="dashboard-run-result"><span class="status-text ${esc(last.status)}">${esc(runStatusLabel(last.status))}</span> · <span>Dauer</span> ${esc(formatDuration(last.duration_seconds))}</small><small class="dashboard-run-trigger">${last.trigger_type === 'schedule' ? `Zeitplan: ${esc(last.schedule_name || schedule)}` : 'Manuell'}</small></span>`
      : '<span class="dashboard-run-stack"><span>noch kein Backup</span><small>–</small><small>–</small></span>';
    const sizeRun = job.last_successful_backup || last;
    const deduplicated = sizeRun?.backup_deduplicated_size_bytes;
    const original = sizeRun?.backup_original_size_bytes;
    const compressed = sizeRun?.backup_compressed_size_bytes;
    const sizeSource = sizeRun && last && sizeRun.id !== last.id ? ` · aus Lauf #${sizeRun.id}` : '';
    const size = [deduplicated, original, compressed].some((value) => value != null)
      ? `<span class="dashboard-size-stack"><span><span class="dashboard-size-label">Dedupliziert${sizeSource}</span><b>${formatBytes(deduplicated)}</b></span><span><span class="dashboard-size-label">Original</span><b>${formatBytes(original)}</b></span><span><span class="dashboard-size-label">Komprimiert</span><b>${formatBytes(compressed)}</b></span></span>`
      : '<span class="dashboard-size-stack"><span><span class="dashboard-size-label">Statistik</span><b>–</b></span><small>keine Statistik gespeichert</small></span>';
    const accessBlocked = job.repository_managed && !job.repository_access_ready;
    const startTitle = !job.enabled ? 'Backup-Job ist deaktiviert' : !job.host_enabled ? 'Gerät ist deaktiviert' : !job.repository_enabled ? 'Repository ist deaktiviert' : accessBlocked ? 'Repository-Zugang zuerst im Backup-Job einrichten' : 'Backup jetzt manuell starten';
    const startAction = admin
      ? `<button ${bbmAction('action', job.id, 'backup')} ${job.enabled && job.host_enabled && job.repository_enabled && !accessBlocked ? '' : 'disabled'} title="${esc(startTitle)}">Starten</button>`
      : '<span class="muted">Nur Ansicht</span>';
    const dashboardStatus = !job.enabled
      ? {label: 'inaktiv', badgeClass: 'inactive'}
      : (!job.host_enabled || !job.repository_enabled)
        ? {label: 'blockiert', badgeClass: 'warning'}
        : {label: 'aktiv', badgeClass: 'success'};
    return `<tr><td data-label="Status"><span class="badge ${dashboardStatus.badgeClass}">${dashboardStatus.label}</span></td><td data-label="Job"><button class="entity-link" ${bbmAction('goToView', 'jobs')}>${esc(job.name)}</button>${entityId(job.id)}</td><td data-label="Gerät">${esc(job.host_name)}</td><td data-label="Repository">${esc(job.repository_name)}${entityId(job.repository_id)}</td><td data-label="Quellen"><span class="path-list">${job.source_paths.map((path) => `<code>${esc(path)}</code>`).join('')}</span>${sourceStatsLine(job, false)}</td><td data-label="Zeitplan">${esc(schedule)}</td><td data-label="Letzter Job">${lastRun}</td><td data-label="Größe letzte Sicherung">${size}</td><td data-label="Aktion">${startAction}</td></tr>`;
  }).join('');
  return `<div class="table-scroll dashboard-jobs-scroll"><table class="data-table dashboard-jobs-table"><thead><tr><th>Status</th><th>Job</th><th>Gerät</th><th>Repository</th><th>Quellen</th><th>Zeitplan</th><th>Letzter Job</th><th>Größe letzte Sicherung</th><th>Aktion</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderDashboard(data) {
  const labels = {jobs: 'Backup-Jobs', running: 'Laufend', waiting: 'Wartend', failed: 'Fehlgeschlagen', repositories: 'Repositories'};
  const actions = {
    jobs: ['goToView', 'jobs'], running: ['goToRuns', 'running'], waiting: ['goToRuns', 'queued'],
    failed: ['goToRuns', 'failed'], repositories: ['goToView', 'repositories'],
  };
  const metrics = [
    {key: 'jobs', label: labels.jobs, value: data.counts.jobs, action: actions.jobs},
    {key: 'running', label: labels.running, value: data.counts.running, action: actions.running},
    {key: 'waiting', label: labels.waiting, value: data.counts.waiting, action: actions.waiting},
    {key: 'failed', label: labels.failed, value: data.counts.failed, action: actions.failed},
    {key: 'repositories', label: labels.repositories, value: data.counts.repositories, detail: `Gesamtgröße ${formatBytes(data.counts.repository_size_bytes)}`, action: actions.repositories},
  ];
  $('#metrics').innerHTML = metrics.map((metric) => {
    const [handler, ...args] = metric.action;
    return `<button type="button" class="metric" ${bbmAction(handler, ...args)}><strong>${metric.value}</strong><span>${metric.label}</span>${metric.detail ? `<small>${metric.detail}</small>` : ''}</button>`;
  }).join('');
  const warnings = state.hosts.filter((host) => ['critical', 'warning', 'unsupported', 'unknown'].includes(host.borg_version_status));
  const attention = $('#attention-panel');
  attention.classList.toggle('hidden', !warnings.length && !data.counts.failed);
  const warningRows = warnings.map((host) => `<tr><td data-label="Status"><span class="badge ${esc(host.borg_version_status)}">${esc(host.borg_version || 'unbekannt')}</span></td><td data-label="Bereich"><button class="entity-link" ${bbmAction('goToView', 'hosts')}>${esc(host.name)}</button></td><td data-label="Hinweis">${host.borg_version_status === 'critical' ? 'kritische Borg-Sicherheitswarnung' : host.borg_version_status === 'warning' ? 'veraltete Borg-Version' : 'Version prüfen'}</td></tr>`).join('');
  const failedRow = data.counts.failed ? `<tr><td data-label="Status"><span class="badge failed">${data.counts.failed}</span></td><td data-label="Bereich"><button class="entity-link" ${bbmAction('goToRuns', 'failed')}>Fehlgeschlagene Ausführungen</button></td><td data-label="Hinweis">Gefilterte Protokoll- und Diagnoseansicht öffnen</td></tr>` : '';
  attention.innerHTML = (!warnings.length && !data.counts.failed) ? '' : `<div class="panel-head"><div><p class="eyebrow">Aufmerksamkeit</p><h2>Offene Hinweise</h2></div></div><div class="table-scroll compact-table"><table class="data-table"><thead><tr><th>Status</th><th>Bereich</th><th>Hinweis</th></tr></thead><tbody>${warningRows}${failedRow}</tbody></table></div>`;
  $('#dashboard-jobs').innerHTML = dashboardJobTable(data.jobs || []);
  $('#recent-runs').innerHTML = data.runs.length ? runTable(data.runs) : '<div class="empty">Noch keine Aktivitäten.</div>';
}

function hostRepositoryAccess(hostId, jobs, repos) {
  const english = currentLanguage() === 'en';
  const managed = new Map();
  const external = new Set();
  for (const job of jobs) {
    if (job.host_id !== hostId) continue;
    const repo = repos.get(job.repository_id);
    if (!repo) continue;
    if (repo.managed) managed.set(repo.id, job.repository_access_ready);
    else external.add(repo.id);
  }
  const ids = (values) => [...values].sort((a, b) => a - b).map((id) => `<code>#${Number(id)}</code>`).join(', ');
  const lines = [];
  if (managed.size) {
    const ready = [...managed.values()].every(Boolean);
    const status = ready ? (english ? 'configured' : 'eingerichtet') : (english ? 'incomplete' : 'unvollständig');
    lines.push(`<div>${english ? 'Managed' : 'Verwaltet'} · ${ids(managed.keys())}<br><small>${status} · ${english ? 'Set up in backup job' : 'Einrichtung beim Backup-Job'}</small></div>`);
  }
  if (external.size) lines.push(`<div>${english ? 'External' : 'Extern'} · ${ids(external)}</div>`);
  return lines.join('') || (english ? 'No assignment' : 'keine Zuordnung');
}

function renderHosts() {
  const actionHostSelect = $('#host-ssh-action-form')?.elements.host_id;
  if (actionHostSelect) {
    const previous = actionHostSelect.value;
    actionHostSelect.innerHTML = state.hosts.length ? state.hosts.map((host) => `<option value="${host.id}">${esc(host.name)} · ${esc(host.username)}@${esc(host.address)}</option>`).join('') : '<option value="">Keine Geräte vorhanden</option>';
    if (previous && [...actionHostSelect.options].some((option) => option.value === previous)) actionHostSelect.value = previous;
  }
  if (!state.hosts.length) {
    $('#host-list').innerHTML = '<div class="empty">Noch keine Geräte angelegt.</div>';
    renderHostSshActions();
    return;
  }
  const hostQuery = String(state.hostSearch || '').trim().toLocaleLowerCase(currentLocale());
  const visibleHosts = state.hosts.filter((host) => {
    if (!hostQuery) return true;
    const searchable = [host.name, host.address, host.username, host.port, host.borg_version, host.borg_version_status]
      .map((value) => String(value ?? '')).join(' ').toLocaleLowerCase(currentLocale());
    return searchable.includes(hostQuery);
  });
  if (!visibleHosts.length) {
    $('#host-list').innerHTML = '<div class="empty">Keine verbundenen Geräte passen zur Suche.</div>';
    renderHostSshActions();
    return;
  }
  const reposById = new Map(state.repos.map((repo) => [repo.id, repo]));
  const rows = sortedHosts(visibleHosts).map((host) => {
    const versionText = host.borg_version ? `Borg ${esc(host.borg_version)}` : 'nicht geprüft';
    const versionClass = host.borg_version_status || 'unknown';
    return `<tr><td data-label="Status"><span class="badge ${host.enabled ? 'success' : 'inactive'}">${host.enabled ? 'aktiv' : 'inaktiv'}</span></td><td data-label="Gerät"><button class="entity-link" ${bbmAction('editHost', host.id)}>${esc(host.name)}</button></td><td data-label="SSH"><code>${esc(host.username)}@${esc(host.address)}:${host.port}</code></td><td data-label="Borg"><span class="badge ${esc(versionClass)}">${versionText}</span></td><td data-label="Repository-Zugänge">${hostRepositoryAccess(host.id, state.jobs, reposById)}</td><td data-label="Aktionen"><div class="table-actions"><button class="secondary" ${bbmAction('checkHostVersion', host.id)}>Borg prüfen</button><button class="${host.enabled ? 'danger ghost' : 'secondary'}" ${bbmAction('setHostEnabled', host.id, !host.enabled)}>${host.enabled ? 'Deaktivieren' : 'Aktivieren'}</button><button class="secondary" ${bbmAction('editHost', host.id)}>Bearbeiten</button><button class="danger ghost" ${bbmAction('removeEntity', 'hosts', host.id)}>Löschen</button></div></td></tr>`;
  }).join('');
  $('#host-list').innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Status</th><th>Gerät</th><th>SSH</th><th>Borg</th><th>Repository-Zugänge</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  renderHostSshActions();
}

function renderHostSshActions() {
  const target = $('#host-ssh-action-list');
  if (!target) return;
  const actions = [...(state.hostSshActions || [])].sort((a, b) => {
    const ah = state.hosts.find((host) => host.id === a.host_id)?.name || '';
    const bh = state.hosts.find((host) => host.id === b.host_id)?.name || '';
    return compareText(ah, bh) || compareText(a.name, b.name);
  });
  if (!actions.length) {
    target.innerHTML = '<div class="empty">Noch keine SSH-Aktionen gespeichert.</div>';
    return;
  }
  const rows = actions.map((item) => {
    const host = state.hosts.find((entry) => entry.id === item.host_id);
    const runnable = Boolean(item.enabled && host?.enabled && host?.host_key);
    const title = !item.enabled ? 'SSH-Aktion ist deaktiviert' : !host?.enabled ? 'Gerät ist deaktiviert' : !host?.host_key ? 'SSH-Fingerprint fehlt' : 'Gespeicherte SSH-Aktion ausführen';
    const commandPreview = item.command.length > 180 ? item.command.slice(0, 177) + '…' : item.command;
    return `<tr><td data-label="Status"><span class="badge ${item.enabled ? 'success' : 'inactive'}">${item.enabled ? 'aktiv' : 'inaktiv'}</span></td><td data-label="Gerät">${esc(host?.name || `#${item.host_id}`)}</td><td data-label="Aktion"><b>${esc(item.name)}</b><small><code class="ssh-action-command-preview" title="${esc(item.command)}">${esc(commandPreview)}</code></small></td><td data-label="Zeitlimit">${esc(item.timeout_seconds)} Sek.</td><td data-label="Aktionen"><div class="table-actions"><button ${bbmAction('runHostSshAction', item.id)} ${runnable ? '' : 'disabled'} title="${esc(title)}">Ausführen</button><button class="secondary" ${bbmAction('editHostSshAction', item.id)}>Bearbeiten</button><button class="danger ghost" ${bbmAction('deleteHostSshAction', item.id)}>Löschen</button></div></td></tr>`;
  }).join('');
  target.innerHTML = `<div class="table-scroll"><table class="data-table ssh-actions-table"><thead><tr><th>Status</th><th>Gerät</th><th>Aktion</th><th>Zeitlimit</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}


function renderRepos() {
  if (!state.repos.length) { $('#repo-list').innerHTML = '<div class="empty">Noch keine Repositories angelegt.</div>'; return; }
  const repositoryQuery = String(state.repositorySearch || '').trim().toLocaleLowerCase(currentLocale());
  const visibleRepositories = state.repos.filter((repo) => {
    if (!repositoryQuery) return true;
    const repositoryType = repo.managed ? 'verwaltet managed' : 'extern external ssh';
    const searchable = [repo.id, repo.name, repo.location, repo.backup_ssh_endpoint, ...(repo.external_ssh_addresses || []), repo.encryption_mode, repositoryType]
      .map((value) => String(value ?? '')).join(' ').toLocaleLowerCase(currentLocale());
    return searchable.includes(repositoryQuery);
  });
  if (!visibleRepositories.length) { $('#repo-list').innerHTML = '<div class="empty">Keine Repositories passen zur Suche.</div>'; return; }
  const rows = sortedRepositories(visibleRepositories).map((repo) => {
    const jobs = state.jobs.filter((job) => job.repository_id === repo.id);
    const hosts = new Set(jobs.map((job) => job.host_id)).size;
    const keyInfo = !repo.managed && repo.external_ssh_public_key
      ? `<small>Manager-SSH-Key · ${esc(repo.external_host_fingerprint || 'Hostkey gespeichert')}</small>` : '';
    const mountLimit = repo.mount_path ? Number(state.settings?.mount_parallel_limits?.[repo.mount_path] || 0) : 0;
    const guardSourceLabel = repo.storage_guard_source === 'repository' ? 'Repository' : repo.storage_guard_source === 'global' ? 'global' : 'externer Standard';
    const guardInfo = `<small>Parallel: Repository exklusiv${repo.mount_path ? ` · Mount ${esc(repo.mount_path)} ${mountLimit ? `max. ${mountLimit}` : 'unbegrenzt'}` : ''}</small>`;
    const storageKnown = repo.storage_usage_percent != null && repo.storage_usage_total_bytes != null;
    const storageGuardText = repo.storage_guard_effective_enabled
      ? `Sperre ab ${repo.storage_guard_effective_threshold_percent} % (${guardSourceLabel})`
      : 'Speicher-Sperre deaktiviert';
    const storageInfo = storageKnown
      ? `<div class="repository-storage-summary ${repo.storage_guard_blocked ? 'blocked' : ''}"><b>${Number(repo.storage_usage_percent).toFixed(1)} % belegt</b><small>${formatBytes(repo.storage_usage_used_bytes)} / ${formatBytes(repo.storage_usage_total_bytes)} · ${formatBytes(repo.storage_usage_free_bytes)} frei</small><small>${esc(storageGuardText)}</small><small>${repo.storage_usage_path ? `Dateisystem: ${esc(repo.storage_usage_path)} · ` : ''}${repo.storage_usage_checked_at ? `Letzter erfolgreicher Stand ${esc(formatDate(repo.storage_usage_checked_at))}` : 'noch nicht erfolgreich aktualisiert'}</small>${repo.storage_usage_error ? `<small class="repository-error-summary">Letzte Aktualisierung fehlgeschlagen: ${esc(repo.storage_usage_error)}</small>` : ''}</div>`
      : `<div class="repository-storage-summary unavailable"><b>${repo.storage_guard_effective_enabled ? 'Belegung nicht ermittelbar' : 'Noch keine Belegung'}</b><small>${esc(storageGuardText)}</small>${repo.storage_usage_error ? `<small class="repository-error-summary">${esc(repo.storage_usage_error)}</small>` : `<small>${repo.managed ? 'Lokale Dateisystemabfrage steht noch aus.' : 'Externe SSH-Dateisystemabfrage steht noch aus.'}</small>`}</div>`;
    const detailsButton = repo.validation_details
      ? `<button type="button" class="inline-action" ${bbmAction('showRepositoryDiagnostic', repo.id)}>Details</button>` : '';
    const errorInfo = repo.validation_error
      ? `<small class="repository-error-summary">${esc(repo.validation_error)} ${detailsButton}</small>` : '';
    const hasBorgStats = [repo.original_size_bytes, repo.compressed_size_bytes, repo.deduplicated_size_bytes].some((value) => value != null);
    const filesystemBytes = repo.managed ? repo.size_bytes : repo.filesystem_size_bytes;
    const unavailable = currentLanguage() === 'en' ? 'Unavailable' : 'nicht ermittelbar';
    const oldMeasurement = repo.filesystem_size_stale && repo.filesystem_checked_at
      ? `<small class="warning-text">${currentLanguage() === 'en' ? 'Outdated' : 'Veraltet'} · ${esc(formatDate(repo.filesystem_checked_at))}</small>`
      : '';
    const sizeRows = [
      `<span><small>Original</small><b>${formatBytes(repo.original_size_bytes)}</b></span>`,
      `<span><small>Dedupliziert</small><b>${formatBytes(repo.deduplicated_size_bytes)}</b></span>`,
      `<span><small>Komprimiert</small><b>${formatBytes(repo.compressed_size_bytes)}</b></span>`,
      `<span><small>${currentLanguage() === 'en' ? 'Filesystem' : 'Dateisystem'}</small><b>${filesystemBytes == null ? unavailable : formatBytes(filesystemBytes)}${oldMeasurement}</b></span>`,
    ].filter(Boolean).join('');
    const sizeInfo = hasBorgStats || filesystemBytes != null || !repo.managed
      ? `<div class="repository-size-grid">${sizeRows}</div><small>${repo.size_stale ? (currentLanguage() === 'en' ? 'Outdated · ' : 'Veraltet · ') : ''}${repo.size_checked_at ? `Stand ${esc(formatDate(repo.size_checked_at))}` : 'noch nicht aktualisiert'}</small>`
      : `<span>nicht berechnet</span><small>Borg-Statistik${repo.managed ? ' und Dateisystembelegung' : ''}</small>`;
    const repositoryMissing = Boolean(repo.managed && repo.initialized && !repo.repository_present);
    const repositoryReady = Boolean(repo.enabled && repo.initialized && (!repo.managed || repo.repository_present));
    const sizeButton = `<button class="secondary" ${bbmAction('refreshRepoSize', repo.id)} ${repositoryReady ? '' : 'disabled'}>Größe berechnen</button>`;
    const status = !repo.enabled
      ? {className: 'inactive', label: 'deaktiviert'}
      : repositoryMissing
      ? {className: 'warning', label: 'nicht verfügbar'}
      : repo.validation_error
        ? {className: 'warning', label: 'Prüfung fehlgeschlagen'}
        : repositoryReady
          ? {className: 'success', label: 'bereit'}
          : repo.repository_present
            ? {className: 'warning', label: 'Prüfung erforderlich'}
            : {className: 'warning', label: 'nicht initialisiert'};
    const initButton = repo.managed && !repo.repository_present
      ? repositoryMissing
        ? `<button class="danger ghost" title="Nur verwenden, wenn das Repository tatsächlich gelöscht wurde – nicht bei einem nur ausgehängten Mount." ${bbmAction('resetRepositoryState', repo.id)}>Zurücksetzen</button>`
        : `<button class="secondary" ${bbmAction('initRepository', repo.id)} ${repo.enabled ? '' : 'disabled'}>Initialisieren</button>`
      : !repo.managed && repo.enabled && !repo.initialized && !repo.validated_at && !repo.location_change
          && repo.location?.startsWith('ssh://') && state.currentUser?.role === 'admin'
        ? `<button type="button" class="secondary" ${bbmAction('initRepository', repo.id, true)}>SSH-Ziel initialisieren</button>`
        : '';
    const locationButton = repo.enabled && repo.location_change && state.currentUser?.role === 'admin'
      ? `<button type="button" class="secondary" ${bbmAction('testRepository', repo.id, true)}>Standort für Manager bestätigen</button>` : '';
    const cacheButton = state.currentUser?.role === 'admin'
      ? `<button class="secondary" ${bbmAction('clearRepositoryCache', repo.id)} ${repo.managed && !repositoryReady ? 'disabled' : ''}>Cache löschen</button>` : '';
    const compactButton = state.currentUser?.role === 'admin'
      ? `<button class="secondary" ${bbmAction('compactRepository', repo.id)} ${repositoryReady ? '' : 'disabled'}>Compact</button>` : '';
    return `<tr>
      <td data-label="Status / ID" class="repo-status-cell"><div class="repo-status-id"><span class="badge ${status.className}">${status.label}</span><code title="Manager-Repository-ID">#${repo.id}</code></div>${errorInfo}</td>
      <td data-label="Belegung" class="repo-storage-cell">${storageInfo}</td>
      <td data-label="Repository"><button class="entity-link" ${bbmAction('editRepository', repo.id)}>${esc(repo.name)}</button><small>${repo.managed ? 'verwaltet' : 'extern'} · ${esc(repo.encryption_mode)}</small>${keyInfo}${guardInfo}</td>
      <td data-label="Pfad/Zugriff"><code class="repo-location">${esc(repo.location)}</code>${repo.managed && repo.backup_ssh_endpoint ? `<small>Backup-SSH <code>${esc(repo.backup_ssh_endpoint)}</code></small>` : ''}<small>${repo.managed ? 'direkt im Manager-Container' : 'Managerzugriff per SSH'}</small></td>
      <td data-label="Nutzung">${jobs.length} Job(s)<small>${hosts} Gerät(e)</small></td>
      <td data-label="Größe" class="repo-size-cell">${sizeInfo}</td>
      <td data-label="Aktionen"><div class="table-actions repo-table-actions">${initButton}<button class="secondary" ${bbmAction('testRepository', repo.id)} ${repo.enabled ? '' : 'disabled'}>Verbindung prüfen</button>${locationButton}${cacheButton}${!repo.managed && repo.external_ssh_public_key ? `<button class="secondary" ${bbmAction('copyRepositoryPublicKey', repo.id)}>Public Key</button>` : ''}${sizeButton}${compactButton}<button class="secondary" ${bbmAction('openRepositoryArchives', repo.id)} ${repositoryReady ? '' : 'disabled'}>Archive</button><button class="secondary" ${bbmAction('editRepository', repo.id)}>Bearbeiten</button><button class="${repo.enabled ? 'danger ghost' : 'secondary'}" ${bbmAction('setRepositoryEnabled', repo.id, !repo.enabled)}>${repo.enabled ? 'Deaktivieren' : 'Aktivieren'}</button><button class="danger ghost" ${bbmAction('removeEntity', 'repositories', repo.id)}>Löschen</button></div></td>
    </tr>`;
  }).join('');
  $('#repo-list').innerHTML = `<div class="table-scroll repository-table-scroll"><table class="data-table repositories-table"><thead><tr><th>Status / ID</th><th>Belegung</th><th>Repository</th><th>Pfad/Zugriff</th><th>Nutzung</th><th>Größe</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function showRepositoryDiagnostic(id) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo) return;
  showTextDialog(`Repository-Diagnose · ${repo.name}`, repo.validation_details || repo.validation_error || 'Keine technischen Details gespeichert.');
}

async function setRepositoryEnabled(id, enabled) {
  const repo = state.repos.find((item) => item.id === Number(id));
  if (!repo) return;
  const prompt = currentLanguage() === 'en'
    ? `Really ${enabled ? 'enable' : 'disable'} repository “${repo.name}”? ${enabled ? 'Existing jobs remain unchanged.' : 'Jobs and schedules using it will no longer run until the repository is enabled again.'}`
    : `Repository „${repo.name}“ wirklich ${enabled ? 'aktivieren' : 'deaktivieren'}? ${enabled ? 'Vorhandene Jobs bleiben unverändert.' : 'Jobs und Zeitpläne mit diesem Repository werden bis zur erneuten Aktivierung nicht ausgeführt.'}`;
  if (!confirm(prompt)) return;
  const release = markButtonBusy(actionButton(), enabled ? 'Wird aktiviert …' : 'Wird deaktiviert …');
  try {
    await api(`/repositories/${id}/enabled`, {method: 'PUT', body: JSON.stringify({enabled: Boolean(enabled)})});
    toast(`Repository ${enabled ? 'aktiviert' : 'deaktiviert'}`);
    await refreshAreas(['repositories', 'jobs', 'schedules', 'dashboard']);
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}


async function copyRepositoryPublicKey(id) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo?.external_ssh_public_key) return;
  await copyText(repo.external_ssh_public_key, 'Öffentlicher Repository-Schlüssel kopiert', `Öffentlicher Schlüssel · ${repo.name}`);
}


async function setHostEnabled(id, enabled) {
  const host = state.hosts.find((item) => item.id === Number(id));
  const activeJobs = state.jobs.filter((item) => item.host_id === Number(id) && item.enabled);
  const prompt = currentLanguage() === 'en'
    ? enabled
      ? `Really enable device “${host?.name || ''}”? Its backup jobs remain disabled and must be enabled explicitly.`
      : `Really disable device “${host?.name || ''}”? ${activeJobs.length} active backup job(s) will also be disabled automatically.`
    : enabled
      ? `Gerät „${host?.name || ''}“ wirklich aktivieren? Die zugehörigen Backup-Jobs bleiben deaktiviert und müssen gezielt aktiviert werden.`
      : `Gerät „${host?.name || ''}“ wirklich deaktivieren? ${activeJobs.length} aktive Backup-Job(s) werden automatisch ebenfalls deaktiviert.`;
  if (!host || !confirm(prompt)) return;
  const release = markButtonBusy(actionButton(), enabled ? 'Wird aktiviert …' : 'Wird deaktiviert …');
  try {
    await api(`/hosts/${id}/enabled`, {method: 'POST', body: JSON.stringify({enabled: Boolean(enabled)})});
    const message = enabled
      ? 'Gerät aktiviert; Backup-Jobs bleiben deaktiviert'
      : activeJobs.length
        ? `Gerät und ${activeJobs.length} Backup-Job(s) deaktiviert`
        : 'Gerät deaktiviert';
    toast(message);
    await refreshAreas(['hosts', 'jobs', 'schedules', 'dashboard']);
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}

async function setJobEnabled(id, enabled) {
  const job = state.jobs.find((item) => item.id === Number(id));
  const verb = enabled ? 'aktivieren' : 'deaktivieren';
  const prompt = currentLanguage() === 'en'
    ? `Really ${enabled ? 'enable' : 'disable'} backup job “${job?.name || ''}”?`
    : `Backup-Job „${job?.name || ''}“ wirklich ${verb}?`;
  if (!job || !confirm(prompt)) return;
  const release = markButtonBusy(actionButton(), enabled ? 'Wird aktiviert …' : 'Wird deaktiviert …');
  try {
    await api(`/jobs/${id}/enabled`, {method: 'POST', body: JSON.stringify({enabled: Boolean(enabled)})});
    toast(`Backup-Job ${enabled ? 'aktiviert' : 'deaktiviert'}`);
    await refreshAreas(['jobs', 'schedules', 'dashboard']);
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}


function jobOperationalStatus(job, host, repo) {
  if (!job.enabled) return {label: 'inaktiv', badgeClass: 'inactive'};
  if (!repo?.enabled) return {label: 'blockiert', badgeClass: 'warning'};
  if (!host?.enabled) return {label: 'blockiert', badgeClass: 'warning'};
  return {label: 'aktiv', badgeClass: 'success'};
}

function renderJobs() {
  const list = $('#job-list');
  const query = state.jobSearch.trim().toLocaleLowerCase(currentLocale());
  const jobs = sortedJobs(state.jobs.filter((job) => {
    const host = state.hosts.find((item) => item.id === job.host_id);
    const repo = state.repos.find((item) => item.id === job.repository_id);
    const operational = jobOperationalStatus(job, host, repo);
    const matchesStatus = state.jobStatus === 'all'
      || (state.jobStatus === 'active' && operational.label === 'aktiv')
      || (state.jobStatus === 'blocked' && operational.label === 'blockiert')
      || (state.jobStatus === 'inactive' && operational.label === 'inaktiv');
    const haystack = `${job.name} ${host?.name || ''} ${repo?.name || ''} ${job.source_paths.join(' ')}`.toLocaleLowerCase(currentLocale());
    return matchesStatus && (!query || haystack.includes(query));
  }));
  $('#job-count').textContent = `${jobs.length} von ${state.jobs.length} Jobs`;
  if (!jobs.length) { list.innerHTML = '<div class="empty">Keine passenden Backup-Jobs vorhanden.</div>'; return; }
  const rows = jobs.map((job) => {
    const host = state.hosts.find((item) => item.id === job.host_id);
    const repo = state.repos.find((item) => item.id === job.repository_id);
    const open = state.openJobActions.has(job.id);
    const admin = state.currentUser?.role === 'admin';
    const jobLink = admin ? `<button class="entity-link" ${bbmAction('editJob', job.id)}>${esc(job.name)}</button>` : `<b>${esc(job.name)}</b>`;
    const manageSection = admin ? `<section class="job-action-group"><div class="job-action-heading"><h4>Verwalten</h4></div><div class="job-action-buttons"><button class="${job.enabled ? 'danger ghost' : 'secondary'}" ${bbmAction('setJobEnabled', job.id, !job.enabled)}>${job.enabled ? 'Deaktivieren' : 'Aktivieren'}</button><button class="danger" ${bbmAction('removeEntity', 'jobs', job.id)}>Job löschen</button></div></section>` : '';
    const relocationButton = admin ? `<button class="secondary" ${bbmAction('confirmRepositoryLocation', job.id)}>Geänderten Repository-Standort bestätigen</button>` : '';
    const accessRequired = Boolean(repo?.managed);
    const accessReady = !accessRequired || job.repository_access_ready;
    const repositoryReady = Boolean(repo?.enabled && repo?.initialized && (!repo.managed || repo.repository_present));
    const operationalStatus = jobOperationalStatus(job, host, repo);
    const accessSection = admin && accessRequired
      ? `<section class="job-action-group"><div class="job-action-heading"><h4>Repository-Zugang</h4><span class="badge ${accessReady ? 'success' : 'warning'}">${accessReady ? 'eingerichtet' : 'fehlt'}</span></div><p class="job-action-note">Nur für dieses Gerät und Repository.</p><div class="job-action-buttons"><button class="secondary" ${bbmAction('bootstrapJob', job.id)} ${repo?.enabled ? '' : 'disabled'}>${accessReady ? 'Zugang erneuern' : 'Zugang einrichten'}</button></div></section>`
      : '';
    const startDisabled = !job.enabled || !host?.enabled || !repo?.enabled || !accessReady || !repositoryReady;
    const startTitle = !job.enabled
      ? 'Backup-Job ist deaktiviert'
      : !host?.enabled
        ? 'Gerät ist deaktiviert'
      : !repo?.enabled
        ? 'Repository ist deaktiviert'
      : !repositoryReady
        ? 'Repository fehlt oder ist nicht initialisiert'
        : !accessReady
          ? 'Repository-Zugang zuerst einrichten'
          : 'Backup jetzt starten';
    if (!admin) {
      return `<tr><td data-label="Status"><span class="badge ${operationalStatus.badgeClass}">${operationalStatus.label}</span>${!repo?.enabled ? '<small class="warning-text">Repository ist deaktiviert</small>' : !repositoryReady ? '<small class="warning-text">Repository fehlt oder ist nicht initialisiert</small>' : accessRequired && !accessReady ? '<small class="warning-text">Repository-Zugang fehlt</small>' : ''}</td><td data-label="Job">${jobLink}${entityId(job.id)}<small><code>${esc(job.archive_prefix)}*</code></small></td><td data-label="Gerät">${esc(host?.name || '?')}</td><td data-label="Repository">${esc(repo?.name || '?')}${entityId(job.repository_id)}</td><td data-label="Quellen"><span class="path-list">${job.source_paths.map((path) => `<code>${esc(path)}</code>`).join('')}</span>${sourceStatsLine(job, true)}</td><td data-label="Zeitplan"><span>${esc(job.schedule_mode === 'scheduled' ? (job.schedule_names || []).join(', ') : 'Manuell')}</span><small>${esc(job.compression)}</small></td><td data-label="Aktionen"><span class="muted">Nur Ansicht</span></td></tr>`;
    }
    return `<tr><td data-label="Status"><span class="badge ${operationalStatus.badgeClass}">${operationalStatus.label}</span>${!repo?.enabled ? '<small class="warning-text">Repository ist deaktiviert</small>' : !repositoryReady ? '<small class="warning-text">Repository fehlt oder ist nicht initialisiert</small>' : accessRequired && !accessReady ? '<small class="warning-text">Repository-Zugang fehlt</small>' : ''}</td><td data-label="Job">${jobLink}${entityId(job.id)}<small><code>${esc(job.archive_prefix)}*</code></small></td><td data-label="Gerät">${esc(host?.name || '?')}</td><td data-label="Repository">${esc(repo?.name || '?')}${entityId(job.repository_id)}</td><td data-label="Quellen"><span class="path-list">${job.source_paths.map((path) => `<code>${esc(path)}</code>`).join('')}</span>${sourceStatsLine(job, true)}</td><td data-label="Zeitplan"><span>${esc(job.schedule_mode === 'scheduled' ? (job.schedule_names || []).join(', ') : 'Manuell')}</span><small>${esc(job.compression)}</small></td><td data-label="Aktionen"><div class="table-actions"><button ${bbmAction('action', job.id, 'backup')} ${startDisabled ? 'disabled' : ''} title="${esc(startTitle)}">Starten</button><button class="secondary" ${bbmAction('openRepositoryArchives', job.repository_id)} ${repositoryReady ? '' : 'disabled'}>Archive</button><button class="secondary" ${bbmAction('editJob', job.id)}>Bearbeiten</button><button class="secondary" data-job-toggle="${job.id}" ${bbmAction('toggleJobActions', job.id)}>${open ? 'Weniger' : 'Mehr'}</button></div></td></tr><tr class="job-detail-row ${open ? '' : 'hidden'}" data-job-detail="${job.id}"><td colspan="7"><div class="job-more-grid"><section class="job-action-group job-action-group-wide"><div class="job-action-heading"><h4>Prüfen</h4></div><div class="job-action-buttons"><button ${bbmAction('action', job.id, 'probe')} ${accessReady && repositoryReady ? '' : 'disabled'}>Verbindung</button><button ${bbmAction('action', job.id, 'info')} ${accessReady && repositoryReady ? '' : 'disabled'}>Job-Info</button><button ${bbmAction('action', job.id, 'version')} ${repo?.enabled ? '' : 'disabled'}>Borg-Version</button><button ${bbmAction('action', job.id, 'source-stats')} ${host?.enabled && repo?.enabled ? '' : 'disabled'}>Quellenstatistik</button><button ${bbmAction('action', job.id, 'check')} ${accessReady && repositoryReady ? '' : 'disabled'}>Repository</button><button ${bbmAction('action', job.id, 'verify')} ${accessReady && repositoryReady ? '' : 'disabled'}>Vollprüfung</button>${relocationButton}</div></section>${accessSection}<section class="job-action-group"><div class="job-action-heading"><h4>Speicherpflege</h4></div><div class="job-action-buttons"><button ${bbmAction('action', job.id, 'prune')} ${accessReady && repositoryReady ? '' : 'disabled'}>Archive bereinigen</button><button ${bbmAction('action', job.id, 'compact')} ${accessReady && repositoryReady ? '' : 'disabled'}>Compact</button><button ${bbmAction('openRepositoryArchives', job.repository_id)} ${repositoryReady ? '' : 'disabled'}>Archive</button></div></section>${manageSection}</div></td></tr>`;
  }).join('');
  list.innerHTML = `<div class="table-scroll"><table class="data-table jobs-table"><thead><tr><th>Status</th><th>Job</th><th>Gerät</th><th>Repository</th><th>Quellen</th><th>Zeitplan</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function toggleJobActions(id) {
  const open = !state.openJobActions.has(id);
  if (open) state.openJobActions.add(id); else state.openJobActions.delete(id);
  const detail = document.querySelector(`[data-job-detail="${id}"]`);
  const button = document.querySelector(`[data-job-toggle="${id}"]`);
  if (detail) detail.classList.toggle('hidden', !open);
  if (button) button.textContent = open ? 'Weniger' : 'Mehr';
}



function scheduleChoiceIds(list) {
  return [...list.querySelectorAll('input:checked')].map((box) => Number(box.value));
}

function updateScheduleCount(list) {
  const count = list.querySelectorAll('input:checked').length;
  list.closest('fieldset').querySelector('legend span').textContent = `${count} ausgewählt`;
}

function renderScheduleChoices(list, name, entries, emptyText, ids = scheduleChoiceIds(list)) {
  const selected = new Set(ids);
  const scroll = ids.length ? list.scrollTop : 0;
  const focused = list.contains(document.activeElement) ? document.activeElement.value : null;
  list.innerHTML = entries.map(({id, name: label, detail}) =>
    `<label class="check"><input type="checkbox" name="${name}" value="${id}"><span data-i18n-skip>${esc(label)}${detail ? ` <small>· ${esc(detail)}</small>` : ''}</span></label>`
  ).join('') || `<p class="hint">${esc(emptyText)}</p>`;
  for (const box of list.querySelectorAll('input')) {
    box.checked = selected.has(Number(box.value));
    if (box.value === focused) box.focus({preventScroll: true});
  }
  list.scrollTop = scroll;
  updateScheduleCount(list);
}

function fillScheduleChoices(schedule) {
  const hosts = state.hosts.map(({id, name, address}) => ({id, name, detail: address}));
  const jobs = state.jobs.map(({id, name, repository_id, host_id}) => ({
    id, name, detail: jobTargetLabel(repository_id, host_id),
  }));
  renderScheduleChoices($('#schedule-host-options'), 'target_host_ids', hosts, 'Noch keine Geräte angelegt.', schedule?.target_host_ids);
  renderScheduleChoices($('#schedule-job-options'), 'target_job_ids', jobs, 'Noch keine Backup-Jobs angelegt.', schedule?.target_job_ids);
}

function scheduleTargets(form) {
  const mode = form.elements.target_mode.value;
  const hosts = mode === 'hosts' ? scheduleChoiceIds(form.querySelector('#schedule-host-options')) : [];
  const jobs = mode === 'jobs' ? scheduleChoiceIds(form.querySelector('#schedule-job-options')) : [];
  if (mode === 'hosts' && !hosts.length) throw new Error('Mindestens ein Gerät auswählen');
  if (mode === 'jobs' && !jobs.length) throw new Error('Mindestens einen Backup-Job auswählen');
  return {
    target_mode: mode, target_host_ids: hosts, target_job_ids: jobs,
    target_repository_id: mode === 'repository' ? Number(form.elements.target_repository_id.value) || null : null,
  };
}

function toggleScheduleTarget() {
  const mode = $('#schedule-target-mode').value;
  $('#schedule-target-hosts').classList.toggle('hidden', mode !== 'hosts');
  $('#schedule-target-repository').classList.toggle('hidden', mode !== 'repository');
  $('#schedule-target-jobs').classList.toggle('hidden', mode !== 'jobs');
}

function scheduleTargetSummary(schedule) {
  if (schedule.target_mode === 'repository') {
    return `Alle Jobs in ${state.repos.find((item) => item.id === schedule.target_repository_id)?.name || 'Repository'}`;
  }
  if (schedule.target_mode === 'hosts') {
    const names = schedule.target_host_ids.map((id) => state.hosts.find((item) => item.id === id)?.name || `Gerät ${id}`);
    return names.join(', ');
  }
  const names = schedule.target_job_ids.map((id) => state.jobs.find((item) => item.id === id)?.name || `Job ${id}`);
  return names.join(', ');
}

function scheduleOperationalState(schedule) {
  if (!schedule.enabled) return {label: 'inaktiv', badgeClass: 'inactive', detail: ''};
  const assigned = Number(schedule.assigned_job_count || 0);
  const runnable = Number(schedule.runnable_job_count ?? assigned);
  const repoDisabled = Number(schedule.repository_disabled_job_count || 0);
  if (assigned > 0 && runnable === 0) {
    const reason = repoDisabled ? (repoDisabled === 1 ? '1 Job durch deaktiviertes Repository blockiert' : `${repoDisabled} Jobs durch deaktivierte Repositorys blockiert`) : 'Kein zugeordneter Job ist aktuell ausführbar';
    return {label: 'blockiert', badgeClass: 'warning', detail: reason};
  }
  if (assigned > 0 && runnable < assigned) {
    const reason = repoDisabled ? `${runnable} von ${assigned} Jobs ausführbar · ${repoDisabled} durch deaktivierte Repositorys blockiert` : `${runnable} von ${assigned} Jobs ausführbar`;
    return {label: 'teilweise blockiert', badgeClass: 'warning', detail: reason};
  }
  return {label: 'aktiv', badgeClass: 'success', detail: assigned ? `${runnable} von ${assigned} Jobs ausführbar` : ''};
}

function renderSchedules() {
  const list = $('#schedule-list');
  $('#schedule-count').textContent = `${state.schedules.length} Zeitplan${state.schedules.length === 1 ? '' : 'e'}`;
  if (!state.schedules.length) {
    list.innerHTML = '<div class="empty">Noch keine zentralen Zeitpläne angelegt. Alle Backup-Jobs werden manuell ausgeführt.</div>';
    return;
  }
  const admin = state.currentUser?.role === 'admin';
  const rows = state.schedules.map((schedule) => {
    const operational = scheduleOperationalState(schedule);
    return `<tr><td data-label="Status"><span class="badge ${operational.badgeClass}">${operational.label}</span>${operational.detail ? `<small class="${operational.badgeClass === 'warning' ? 'warning-text' : 'muted'}">${esc(operational.detail)}</small>` : ''}</td><td data-label="Zeitplan"><b>${esc(schedule.name)}</b><small>${esc(scheduleSummary(schedule.expressions))} · Europe/Berlin</small></td><td data-label="Zuordnung">${esc(scheduleTargetSummary(schedule))}</td><td data-label="Jobs"><span class="badge">${schedule.runnable_job_count ?? schedule.assigned_job_count} / ${schedule.assigned_job_count}</span><small>ausführbar / zugeordnet</small></td><td data-label="Parallelität">${schedule.parallel_limit ? `max. ${schedule.parallel_limit}` : 'globale Grenze'}</td><td data-label="Aktionen">${admin ? `<div class="table-actions"><button class="secondary" ${bbmAction('editSchedule', schedule.id)}>Bearbeiten</button><button class="danger ghost" ${bbmAction('deleteSchedule', schedule.id)}>Löschen</button></div>` : '–'}</td></tr>`;
  }).join('');
  list.innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Status</th><th>Zeitplan</th><th>Zielgruppe</th><th>Jobs</th><th>Parallelität</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function resetScheduleForm() {
  dirtyViews.delete('schedules');
  const form = $('#schedule-form');
  if (!form) return;
  form.reset();
  form.elements.id.value = '';
  form.elements.enabled.checked = true;
  form.elements.parallel_limit.value = '0';
  form.elements.target_mode.value = 'hosts';
  $('#schedule-form-title').textContent = 'Zentralen Zeitplan erstellen';
  $('#cancel-schedule-edit').classList.add('hidden');
  fillScheduleChoices({target_host_ids: [], target_job_ids: []});
  setScheduleEditor(null);
  toggleScheduleTarget();
}

function editSchedule(id) {
  const schedule = state.schedules.find((item) => item.id === id); if (!schedule) return;
  goToView('schedules');
  const form = $('#schedule-form');
  form.elements.id.value = schedule.id;
  form.elements.name.value = schedule.name;
  form.elements.target_mode.value = schedule.target_mode;
  form.elements.parallel_limit.value = String(schedule.parallel_limit || 0);
  form.elements.enabled.checked = schedule.enabled;
  fillScheduleChoices(schedule);
  form.elements.target_repository_id.value = schedule.target_repository_id || '';
  setScheduleEditor(schedule.expressions);
  toggleScheduleTarget();
  $('#schedule-form-title').textContent = 'Zeitplan bearbeiten';
  $('#cancel-schedule-edit').classList.remove('hidden');
  form.scrollIntoView({behavior: 'smooth', block: 'start'});
}

async function deleteSchedule(id) {
  const schedule = state.schedules.find((item) => item.id === id);
  if (!confirm(`Zeitplan „${schedule?.name || id}“ löschen? Die betroffenen Backup-Jobs werden danach manuell ausgeführt.`)) return;
  try { await api(`/schedules/${id}`, {method: 'DELETE'}); toast('Zeitplan gelöscht'); resetScheduleForm(); await refreshAreas(['dashboard', 'schedules', 'jobs']); }
  catch (error) { toast(error.message, true); }
}

function setRunFilter(status) {
  if (status === state.runFilter) return;
  state.runFilter = status;
  state.runs = [];
  renderRuns();
}

function renderRuns() {
  const admin = state.currentUser?.role === 'admin';
  const query = state.runSearch.trim().toLocaleLowerCase(currentLocale());
  const filtered = state.runs.filter((run) => {
    const haystack = `${run.id} ${run.job_name || ''} ${run.action} ${run.status} ${run.diagnosis?.title || ''}`.toLocaleLowerCase(currentLocale());
    return !query || haystack.includes(query);
  });
  const selectableIds = new Set(admin ? filtered.filter(canSelectRun).map((run) => run.id) : []);
  for (const id of state.runSelection) {
    if (!selectableIds.has(id)) state.runSelection.delete(id);
  }
  $('#run-list').innerHTML = runTable(filtered, admin);
  $('#run-selection-toolbar').classList.toggle('hidden', !admin);
  $('#runs-count').textContent = `${filtered.length} angezeigt`;
  syncRunFilterControls();
  updateRunSelectionControls();
}

function updateRunSelectionControls() {
  const inputs = $$('#run-list [data-run-select]');
  for (const input of inputs) {
    input.checked = state.runSelection.has(Number(input.dataset.runSelect));
    input.disabled = state.runDeletePending;
  }
  const count = state.runSelection.size;
  const selectVisible = $('#run-select-visible');
  selectVisible.checked = inputs.length > 0 && count === inputs.length;
  selectVisible.indeterminate = count > 0 && count < inputs.length;
  selectVisible.disabled = !inputs.length || state.runDeletePending;
  $('#delete-selected-runs').disabled = !count || state.runDeletePending;
  $('#run-selection-summary').textContent = currentLanguage() === 'en' ? `${count} selected` : `${count} ausgewählt`;
}


function replaceOptions(select, html) {
  if (!select) return;
  const selected = select.multiple ? new Set([...select.selectedOptions].map((option) => option.value)) : new Set([select.value]);
  select.innerHTML = html;
  if (select.multiple) [...select.options].forEach((option) => { option.selected = selected.has(option.value); });
  else if ([...select.options].some((option) => selected.has(option.value))) select.value = [...selected][0];
}

function jobTargetLabel(repositoryId, hostId) {
  const repo = state.repos.find((item) => item.id === repositoryId);
  const host = state.hosts.find((item) => item.id === hostId);
  return `${repo?.name || '?'} · ${host?.name || '?'}`;
}

function fillSelects(skipView = null) {
  const hosts = state.hosts.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  const repos = state.repos.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  const jobs = state.jobs.map((job) =>
    `<option value="${job.id}">${esc(job.name)} · ${esc(jobTargetLabel(job.repository_id, job.host_id))}</option>`
  ).join('');
  if (skipView !== 'hosts' && !dirtyViews.has('hosts') && !state.entityEditForm) renderHostEndpoints();
  if (skipView !== 'jobs' && !dirtyViews.has('jobs')) {
    $$('select[name=host_id]').forEach((select) => replaceOptions(select, hosts));
    $$('select[name=repository_id]').forEach((select) => replaceOptions(select, jobRepositoryOptions(state.repos)));
    renderJobEndpoint();
  }
  if (skipView !== 'schedules' && !dirtyViews.has('schedules')) {
    fillScheduleChoices();
    replaceOptions($('#schedule-form select[name=target_repository_id]'), repos);
  }
  if (skipView !== 'restore' && !dirtyViews.has('restore')) {
    const job = $('#restore-form').elements.job_id;
    const previous = job.value;
    replaceOptions(job, jobs);
    if (previous && previous !== job.value) job.value = '';
    if (hashView() === 'restore' && previous !== job.value) syncRestoreArchives();
  }
  renderRestoreTargets();
  if (skipView !== 'archives') {
    replaceOptions($('#archive-repository'), repos);
    const storedRepository = localStorage.getItem('bbm-archive-repository');
    if (storedRepository && [...$('#archive-repository').options].some((option) => option.value === storedRepository)) $('#archive-repository').value = storedRepository;
  }
}

function renderUpdateStatus(status = state.system?.update_status) {
  const link = $('#update-status-link');
  if (!link) return;
  link.classList.remove('update-available', 'update-current', 'update-error', 'update-disabled', 'update-pending');
  link.removeAttribute('href');
  link.removeAttribute('target');
  link.removeAttribute('rel');
  link.setAttribute('aria-disabled', 'true');
  const english = currentLanguage() === 'en';
  if (!status?.enabled) {
    link.textContent = english ? 'Update check disabled' : 'Updateprüfung deaktiviert';
    link.classList.add('update-disabled');
    link.title = '';
    return;
  }
  if (status.update_available && status.release_url) {
    link.textContent = english ? 'Update available' : 'Update verfügbar';
    link.classList.add('update-available');
    link.href = status.release_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-disabled', 'false');
    link.title = `${english ? 'Open GitHub release' : 'GitHub-Release öffnen'}${status.latest_version ? ` · v${status.latest_version}` : ''}`;
    return;
  }
  if (status.checked_at && !status.error) {
    link.textContent = english ? 'Version current' : 'Version aktuell';
    link.classList.add('update-current');
    link.title = `${english ? 'Last checked' : 'Zuletzt geprüft'}: ${formatDate(status.checked_at)}`;
    return;
  }
  if (status.error) {
    link.textContent = english ? 'Update check failed' : 'Updateprüfung fehlgeschlagen';
    link.classList.add('update-error');
    link.title = status.error;
    return;
  }
  link.textContent = english ? 'Checking for updates …' : 'Updateprüfung …';
  link.classList.add('update-pending');
  link.title = '';
}


function renderSystemHealthStatus() {
  const control = $('#service-status');
  if (!control) return;
  const label = control.querySelector('.service-status-label');
  const health = state.systemHealth || {kind: 'pending'};
  const english = currentLanguage() === 'en';
  const labels = {
    pending: english ? 'Checking system status …' : 'Systemstatus wird geprüft …',
    ok: english ? 'System status OK' : 'Systemstatus OK',
    degraded: english ? 'System status degraded' : 'Systemstatus eingeschränkt',
    offline: english ? 'System status unavailable' : 'Systemstatus nicht erreichbar',
  };
  control.classList.remove('status-pending', 'status-ok', 'status-degraded', 'status-offline');
  control.classList.add(`status-${health.kind || 'pending'}`);
  if (label) label.textContent = labels[health.kind] || labels.pending;
  control.title = health.detail || (english
    ? 'Live status of the BBM core components.'
    : 'Live-Status der BBM-Kernkomponenten.');
  control.setAttribute('aria-label', `${label?.textContent || labels.pending}${health.detail ? `. ${health.detail}` : ''}`);
}

function healthComponentSummary(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const english = currentLanguage() === 'en';
  const parts = [];
  const add = (nameDe, nameEn, value, optional = false) => {
    if (typeof value !== 'boolean') return;
    const name = english ? nameEn : nameDe;
    const stateText = value ? 'OK' : (optional ? (english ? 'optional / unavailable' : 'optional / nicht erreichbar') : (english ? 'ERROR' : 'FEHLER'));
    parts.push(`${name}: ${stateText}`);
  };
  add('Datenbank', 'Database', payload.database);
  add('Authentifizierung', 'Authentication', payload.authentication);
  add('Scheduler', 'Scheduler', payload.scheduler);
  add('Repository-SSH', 'Repository SSH', payload.repository_sshd);
  return parts.join(' · ');
}

async function loadSystemHealthStatus() {
  if (!state.currentUser || state.systemHealthRequestPending) return;
  state.systemHealthRequestPending = true;
  try {
    const admin = state.currentUser.role === 'admin';
    const path = admin ? '/api/system/health' : '/api/health/strict';
    const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', headers: reloadAuthorizationHeaders()});
    let payload = {};
    try { payload = await response.json(); } catch { /* status code is still useful */ }
    if (response.status === 401) {
      state.systemHealth = {kind: 'offline', detail: currentLanguage() === 'en' ? 'Session is no longer valid.' : 'Sitzung ist nicht mehr gültig.'};
      renderSystemHealthStatus();
      return;
    }
    const degraded = payload.status === 'degraded' || response.status === 503;
    const detail = admin ? healthComponentSummary(payload) : '';
    state.systemHealth = {kind: degraded ? 'degraded' : (response.ok ? 'ok' : 'offline'), detail};
  } catch (_error) {
    state.systemHealth = {
      kind: 'offline',
      detail: currentLanguage() === 'en' ? 'The BBM health endpoint could not be reached.' : 'Der BBM-Health-Endpunkt konnte nicht erreicht werden.',
    };
  } finally {
    state.systemHealthRequestPending = false;
    renderSystemHealthStatus();
  }
}

function scheduleSystemHealthPoll(delay = 0) {
  clearTimeout(state.systemHealthTimer);
  if (!state.currentUser || document.hidden) return;
  state.systemHealthTimer = setTimeout(async () => {
    await loadSystemHealthStatus();
    scheduleSystemHealthPoll(30000);
  }, Math.max(0, delay));
}

function renderHeaderNetwork() {
  const target = $('#header-network-monitor');
  if (!target) return;
  const enabled = Boolean(state.settings?.header_network_enabled);
  const payload = state.headerNetwork;
  if (!enabled) {
    target.classList.add('hidden');
    target.innerHTML = '';
    return;
  }
  target.classList.remove('hidden');
  const english = currentLanguage() === 'en';
  if (!payload) {
    target.innerHTML = `<div class="header-network-chip"><strong>${english ? 'Network' : 'Netzwerk'}</strong><span class="header-network-ip">${english ? 'Loading …' : 'Wird geladen …'}</span><span class="header-network-rates"><span>↓ –</span><span>↑ –</span></span></div>`;
    return;
  }
  if (payload.error) {
    target.innerHTML = `<div class="header-network-chip header-network-error"><strong>${english ? 'Network unavailable' : 'Netzwerk nicht verfügbar'}</strong><span class="header-network-ip">${esc(payload.error)}</span></div>`;
    target.title = payload.error;
    return;
  }
  const headerLimit = Math.max(1, Math.min(5, Number(state.settings?.header_network_max_interfaces) || 3));
  const interfaces = Array.isArray(payload.interfaces) ? payload.interfaces.slice(0, headerLimit) : [];
  if (!interfaces.length) {
    target.innerHTML = `<div class="header-network-chip header-network-error"><strong>${english ? 'No interface data' : 'Keine Interface-Daten'}</strong><span class="header-network-ip">${esc(payload.host_name || '')}</span></div>`;
    return;
  }
  const containerFallback = payload.source !== 'host' && interfaces.some((item) => item.scope === 'container');
  target.title = `${english ? 'Source' : 'Quelle'}: ${payload.host_name || (payload.source === 'host' ? '–' : 'BBM')}${containerFallback ? (english ? ' · container view (host metrics unavailable)' : ' · Container-Sicht (Host-Metriken nicht verfügbar)') : ''}`;
  target.innerHTML = interfaces.map((item) => {
    const ip = item.ip_address || '–';
    return `<div class="header-network-chip"><strong>${esc(item.interface || '–')}</strong><span class="header-network-ip">${esc(ip)}</span><span class="header-network-rates"><span>↓ ${esc(formatBitRate(item.download_bits_per_second))}</span><span>↑ ${esc(formatBitRate(item.upload_bits_per_second))}</span></span></div>`;
  }).join('');
}

async function loadHeaderNetwork() {
  if (!state.currentUser || !state.settings?.header_network_enabled || state.headerNetworkRequestPending) {
    renderHeaderNetwork();
    return;
  }
  state.headerNetworkRequestPending = true;
  try {
    state.headerNetwork = await api('/header-network');
  } catch (error) {
    state.headerNetwork = {enabled: true, interfaces: [], error: error.message || String(error)};
  } finally {
    state.headerNetworkRequestPending = false;
    renderHeaderNetwork();
  }
}

function scheduleHeaderNetworkPoll(delay = 0) {
  clearTimeout(state.headerNetworkTimer);
  renderHeaderNetwork();
  if (!state.currentUser || document.hidden || !state.settings?.header_network_enabled) return;
  const interval = Math.max(2, Math.min(60, Number(state.settings.header_network_interval_seconds) || 5));
  state.headerNetworkTimer = setTimeout(async () => {
    if (!document.hidden) await loadHeaderNetwork();
    scheduleHeaderNetworkPoll(interval * 1000);
  }, Math.max(0, delay));
}

function renderHeaderNetworkHostOptions() {
  const form = $('#settings-form');
  const select = form?.elements?.header_network_host_id;
  if (!select) return;
  const current = String(state.settings?.header_network_host_id || select.value || '');
  const hosts = sortedHosts((state.hosts || []).filter((host) => host.enabled));
  select.innerHTML = `<option value="">${currentLanguage() === 'en' ? 'Select device' : 'Gerät auswählen'}</option>` + hosts.map((host) => `<option value="${host.id}">${esc(host.name)} · ${esc(host.address)}</option>`).join('');
  if ([...select.options].some((option) => option.value === current)) select.value = current;
}

function renderHeaderNetworkInterfaceOptions(interfaces, selectedNames = []) {
  const target = $('#header-network-interface-list');
  if (!target) return;
  const selected = new Set((selectedNames || []).map(String));
  if (!interfaces?.length) {
    target.innerHTML = `<div class="empty">${currentLanguage() === 'en' ? 'No usable interfaces found.' : 'Keine nutzbaren Interfaces gefunden.'}</div>`;
    return;
  }
  target.innerHTML = interfaces.map((item) => {
    const name = String(item.interface || '');
    const checked = selected.has(name) ? ' checked' : '';
    return `<label class="header-network-interface-option"><input type="checkbox" data-header-network-interface="${esc(name)}"${checked}/><span><b>${esc(name)}</b><small>${esc(item.ip_address || (currentLanguage() === 'en' ? 'no IPv4 address' : 'keine IPv4-Adresse'))}</small></span></label>`;
  }).join('');
  syncHeaderNetworkSettingsUi();
}

function selectedHeaderNetworkInterfaces() {
  return $$('[data-header-network-interface]:checked').map((input) => input.dataset.headerNetworkInterface).filter(Boolean).slice(0, 5);
}

function syncHeaderNetworkSettingsUi() {
  const form = $('#settings-form');
  if (!form) return;
  const enabled = Boolean(form.elements.header_network_enabled?.checked);
  const source = form.elements.header_network_source?.value || 'manager';
  const automatic = Boolean($('#header-network-auto')?.checked);
  const hostLabel = $('#header-network-host-label');
  if (hostLabel) hostLabel.classList.toggle('hidden', source !== 'host');
  if (form.elements.header_network_host_id) form.elements.header_network_host_id.disabled = source !== 'host';
  $$('[data-header-network-interface]').forEach((input) => { input.disabled = automatic; });
  const refresh = $('#refresh-header-network-interfaces');
  if (refresh) refresh.disabled = source === 'host' && !form.elements.header_network_host_id?.value;
}

async function refreshHeaderNetworkInterfaceOptions(showToast = false) {
  const form = $('#settings-form');
  if (!form) return;
  const source = form.elements.header_network_source?.value || 'manager';
  const hostId = form.elements.header_network_host_id?.value || '';
  const target = $('#header-network-interface-list');
  if (source === 'host' && !hostId) {
    if (target) target.innerHTML = `<div class="empty">${currentLanguage() === 'en' ? 'Select a device first.' : 'Zuerst ein Gerät auswählen.'}</div>`;
    return;
  }
  const prior = selectedHeaderNetworkInterfaces().length ? selectedHeaderNetworkInterfaces() : (state.settings?.header_network_interfaces || []);
  if (target) target.innerHTML = `<div class="empty">${currentLanguage() === 'en' ? 'Reading interfaces …' : 'Interfaces werden gelesen …'}</div>`;
  try {
    const query = `source=${encodeURIComponent(source)}${source === 'host' ? '&host_id=' + encodeURIComponent(hostId) : ''}`;
    const payload = await api(`/header-network/interfaces?${query}`);
    renderHeaderNetworkInterfaceOptions(payload.interfaces || [], prior);
    if (showToast) toast(currentLanguage() === 'en' ? 'Interfaces refreshed' : 'Interfaces aktualisiert');
  } catch (error) {
    if (target) target.innerHTML = `<div class="empty error-text">${esc(error.message)}</div>`;
    if (showToast) toast(error.message, true);
  }
}

function renderUpdateCheckInfo() {
  const info = $('#update-check-info');
  if (!info || !state.settings) return;
  const status = state.system?.update_status || {};
  const english = currentLanguage() === 'en';
  if (!state.settings.update_check_enabled) {
    info.textContent = english
      ? 'Update checking is disabled. No GitHub request is made for version checks.'
      : 'Updateprüfung ist deaktiviert. Für die Versionsprüfung wird keine Verbindung zu GitHub aufgebaut.';
    return;
  }
  const interval = Number(state.settings.update_check_interval_hours || 24);
  let text = english ? `Automatic check every ${interval} hour(s).` : `Automatische Prüfung alle ${interval} Stunde(n).`;
  if (status.checked_at) text += ` ${english ? 'Last successful check' : 'Letzte erfolgreiche Prüfung'}: ${formatDate(status.checked_at)}.`;
  if (status.error) text += ` ${english ? 'Last attempt failed' : 'Letzter Versuch fehlgeschlagen'}: ${status.error}`;
  info.textContent = text;
}

function renderSystem() {
  const controllerKey = state.system.controller_public_key || 'Controller-Schlüssel fehlt – Installer erneut ausführen.';
  $('#controller-key').textContent = controllerKey;
  const settingsKey = $('#settings-controller-key');
  if (settingsKey) settingsKey.textContent = controllerKey;
  const releaseDate = formatReleaseDate(state.system.release_date);
  renderUpdateStatus(state.system.update_status);
  $('#version-link').textContent = 'v' + (state.system.app_version || '?') + (releaseDate ? ` · ${releaseDate}` : '');
  $('#backup-path').textContent = state.system.backup_directory || '';
}

function effectiveTheme(value) {
  return value === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value;
}

function applyPreferences() {
  if (!state.settings) return;
  document.body.classList.toggle('compact', state.settings.density === 'compact');
  document.documentElement.style.setProperty('--list-max-height', state.settings.list_max_height + 'px');
  applyTheme(state.currentUser?.appearance || 'auto', false);
  $('#runs-limit').value = String(state.settings.runs_list_limit);
}

function renderExcludeTemplateSelect() {
  const select = $('#job-exclude-template');
  if (!select) return;
  const current = select.value;
  const templates = state.settings?.exclude_templates || [];
  select.innerHTML = '<option value="">Keine Vorlage ausgewählt</option>' + templates.map((template, index) => `<option value="${index}">${esc(template.name)} · ${template.patterns.length} Muster</option>`).join('');
  if ([...select.options].some((option) => option.value === current)) select.value = current;
}

function excludeTemplateSignature(templates) {
  return JSON.stringify((templates || []).map((template) => ({
    name: String(template?.name || ''), patterns: Array.isArray(template?.patterns) ? [...template.patterns] : [],
  })));
}

function ensureExcludeTemplateDrafts() {
  const templates = state.settings?.exclude_templates || [];
  const signature = excludeTemplateSignature(templates);
  if (!Array.isArray(state.excludeTemplateDrafts) || state.excludeTemplateSettingsSignature !== signature) {
    state.excludeTemplateDrafts = templates.map((template) => ({name: String(template.name || ''), patterns: [...(template.patterns || [])]}));
    state.excludeTemplateSettingsSignature = signature;
    state.excludeTemplateSelection = state.excludeTemplateDrafts.length ? 0 : -1;
  }
}

function commitExcludeTemplateEditor() {
  ensureExcludeTemplateDrafts();
  const index = state.excludeTemplateSelection;
  const editor = $('#exclude-template-editor');
  if (index < 0 || index >= state.excludeTemplateDrafts.length || !editor || editor.classList.contains('hidden')) return;
  state.excludeTemplateDrafts[index] = {
    name: ($('#exclude-template-name')?.value || '').trim(),
    patterns: lines($('#exclude-template-patterns')?.value || ''),
  };
}

function renderExcludeTemplateEditor() {
  ensureExcludeTemplateDrafts();
  const templates = state.excludeTemplateDrafts;
  const select = $('#exclude-template-select');
  const editor = $('#exclude-template-editor');
  const empty = $('#exclude-template-empty');
  if (!select || !editor || !empty) return;
  if (!templates.length) {
    state.excludeTemplateSelection = -1;
    select.innerHTML = '<option value="">Keine Vorlage vorhanden</option>';
    select.value = '';
    editor.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  if (state.excludeTemplateSelection < 0 || state.excludeTemplateSelection >= templates.length) state.excludeTemplateSelection = 0;
  select.innerHTML = templates.map((template, index) => `<option value="${index}">${esc(template.name || `Neue Vorlage ${index + 1}`)} · ${(template.patterns || []).length} Muster</option>`).join('');
  select.value = String(state.excludeTemplateSelection);
  const template = templates[state.excludeTemplateSelection];
  $('#exclude-template-name').value = template.name || '';
  $('#exclude-template-patterns').value = (template.patterns || []).join('\n');
  editor.classList.remove('hidden');
  empty.classList.add('hidden');
}

function collectExcludeTemplates() {
  commitExcludeTemplateEditor();
  const templates = (state.excludeTemplateDrafts || []).map((template) => ({
    name: String(template.name || '').trim(), patterns: [...(template.patterns || [])],
  })).filter((template) => template.name || template.patterns.length);
  for (const template of templates) {
    if (!template.name) throw new Error('Jede Ausschlussvorlage benötigt einen Namen');
    if (!template.patterns.length) throw new Error(`Die Ausschlussvorlage „${template.name}“ enthält keine Muster`);
  }
  const names = templates.map((template) => template.name.toLocaleLowerCase(currentLocale()));
  if (new Set(names).size !== names.length) throw new Error('Namen von Ausschlussvorlagen müssen eindeutig sein');
  return templates;
}

function managedMountParallelCandidates() {
  const paths = new Set(Object.keys(state.settings?.mount_parallel_limits || {}));
  (state.repos || []).filter((repo) => repo.managed && repo.mount_path).forEach((repo) => paths.add(repo.mount_path));
  return [...paths].sort((a, b) => a.localeCompare(b, currentLocale()));
}

function externalFilesystemParallelCandidates() {
  const groups = new Map();
  Object.keys(state.settings?.external_storage_parallel_limits || {}).forEach((key) => {
    groups.set(key, {key, label: key.replace(/^external:/, ''), repositories: []});
  });
  (state.repos || []).filter((repo) => !repo.managed && repo.external_parallel_key).forEach((repo) => {
    const current = groups.get(repo.external_parallel_key) || {
      key: repo.external_parallel_key,
      label: repo.external_parallel_label || repo.external_parallel_key.replace(/^external:/, ''),
      repositories: [],
    };
    current.repositories.push(repo.name);
    groups.set(repo.external_parallel_key, current);
  });
  (state.externalFilesystemParallelGroups || []).forEach((group) => {
    if (!group?.key) return;
    const current = groups.get(group.key) || {key: group.key, label: group.label, repositories: []};
    current.repositories = [...new Set([...(current.repositories || []), ...(group.repositories || [])])];
    groups.set(group.key, current);
  });
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, currentLocale()));
}

function renderMountParallelLimits() {
  const target = $('#mount-parallel-editor');
  if (!target) return;
  const managedPaths = managedMountParallelCandidates();
  const externalGroups = externalFilesystemParallelCandidates();
  const managedLimits = state.settings?.mount_parallel_limits || {};
  const externalLimits = state.settings?.external_storage_parallel_limits || {};
  const managedRows = managedPaths.map((path) => {
    const repos = (state.repos || []).filter((repo) => repo.mount_path === path).map((repo) => repo.name);
    return `<div class="mount-parallel-row"><div><strong>${esc(path)}</strong><small>${repos.length ? esc(repos.join(', ')) : 'derzeit kein Repository zugeordnet'}</small></div><label>Max. parallel<input type="number" min="0" max="64" value="${esc(managedLimits[path] ?? 0)}" data-mount-parallel-path="${esc(path)}"></label></div>`;
  }).join('');
  const externalRows = externalGroups.map((group) => `<div class="mount-parallel-row"><div><strong>${esc(group.label)}</strong><small>${group.repositories.length ? esc(group.repositories.join(', ')) : 'derzeit kein Repository zugeordnet'}</small></div><label>Max. parallel<input type="number" min="0" max="64" value="${esc(externalLimits[group.key] ?? 0)}" data-external-parallel-key="${esc(group.key)}"></label></div>`).join('');
  target.innerHTML = `
    <div class="parallel-limit-group"><h3>Verwaltete Repository-Mounts</h3>${managedRows || '<div class="empty">Keine verwalteten Repository-Mounts erkannt.</div>'}</div>
    <div class="parallel-limit-group"><h3>Externe Repository-Dateisysteme</h3>${externalRows || '<div class="empty">Noch kein gemeinsames externes Dateisystem erkannt. Zuerst Repository-Speicher prüfen oder die Systemdiagnose laden.</div>'}</div>`;
}

function collectMountParallelLimits() {
  return Object.fromEntries($$('[data-mount-parallel-path]').map((input) => [input.dataset.mountParallelPath, Number(input.value) || 0]).filter(([, limit]) => limit > 0));
}

function collectExternalStorageParallelLimits() {
  return Object.fromEntries($$('[data-external-parallel-key]').map((input) => [input.dataset.externalParallelKey, Number(input.value) || 0]).filter(([, limit]) => limit > 0));
}

function renderSettings() {
  if (!state.settings) return;
  const form = $('#settings-form');
  for (const name of ['density', 'dashboard_recent_runs_limit', 'runs_list_limit', 'auto_refresh_seconds', 'list_max_height', 'run_retention_days', 'run_log_max_mib', 'run_log_view_kib', 'storage_guard_threshold_percent', 'max_parallel_runs', 'source_stats_parallel_limit', 'update_check_interval_hours']) form.elements[name].value = state.settings[name];
  const sessionTimeoutMinutes = Math.max(1, Math.round(Number(state.settings.session_idle_timeout_seconds || 3600) / 60));
  if (form.elements.session_idle_timeout_minutes) {
    form.elements.session_idle_timeout_minutes.value = String(sessionTimeoutMinutes);
    const maximumMinutes = Math.max(1, Math.floor(Number(state.system?.session_ttl_seconds || 86400) / 60));
    form.elements.session_idle_timeout_minutes.max = String(maximumMinutes);
    const sessionHint = $('#session-timeout-hint');
    if (sessionHint) sessionHint.textContent = currentLanguage() === 'en'
      ? `After this inactivity period, sign-in is required again. Absolute maximum session duration: ${maximumMinutes} minutes.`
      : `Nach dieser Inaktivitätsdauer ist eine erneute Anmeldung erforderlich. Absolute maximale Sitzungsdauer: ${maximumMinutes} Minuten.`;
  }
  form.elements.update_check_enabled.checked = Boolean(state.settings.update_check_enabled);
  form.elements.update_check_interval_hours.disabled = !state.settings.update_check_enabled;
  $('#check-updates-now').disabled = !state.settings.update_check_enabled;
  form.elements.repository_size_after_run.checked = state.settings.repository_size_after_run;
  form.elements.compact_after_prune.checked = state.settings.compact_after_prune;
  form.elements.storage_guard_enabled.checked = state.settings.storage_guard_enabled;
  form.elements.header_network_enabled.checked = Boolean(state.settings.header_network_enabled);
  form.elements.header_network_source.value = state.settings.header_network_source || 'manager';
  form.elements.header_network_max_interfaces.value = String(state.settings.header_network_max_interfaces || 3);
  form.elements.header_network_interval_seconds.value = String(state.settings.header_network_interval_seconds || 5);
  renderHeaderNetworkHostOptions();
  if (state.settings.header_network_host_id && [...form.elements.header_network_host_id.options].some((option) => Number(option.value) === Number(state.settings.header_network_host_id))) {
    form.elements.header_network_host_id.value = String(state.settings.header_network_host_id);
  }
  const configuredHeaderInterfaces = Array.isArray(state.settings.header_network_interfaces) ? state.settings.header_network_interfaces : [];
  $('#header-network-auto').checked = configuredHeaderInterfaces.length === 0;
  const networkSignature = `${state.settings.header_network_source || 'manager'}:${state.settings.header_network_host_id || ''}:${configuredHeaderInterfaces.join(',')}`;
  if (state.headerNetworkInterfacesSignature !== networkSignature) {
    state.headerNetworkInterfacesSignature = networkSignature;
    if (configuredHeaderInterfaces.length) {
      renderHeaderNetworkInterfaceOptions(configuredHeaderInterfaces.map((name) => ({interface: name, ip_address: ''})), configuredHeaderInterfaces);
    } else {
      $('#header-network-interface-list').innerHTML = '<div class="empty">Interfaces werden automatisch ausgewählt.</div>';
    }
    if (hashView() === 'settings') setTimeout(() => refreshHeaderNetworkInterfaceOptions(false), 0);
  }
  syncHeaderNetworkSettingsUi();
  const storage = state.runStorage;
  const info = $('#run-storage-info');
  if (info && storage) {
    info.innerHTML = `<b>${storage.finished_runs} abgeschlossene Ausführungsprotokolle</b> · <b>${storage.notification_deliveries || 0} Benachrichtigungszustellungen</b><br><span>Logdateien ${formatBytes(storage.log_file_bytes)} · DB-Protokollanteil ${formatBytes(storage.database_log_payload_bytes)} · SQLite-Datei ${formatBytes(storage.database_file_bytes)}</span><br><span>Speicherort: <code>${esc(storage.log_directory)}</code>${storage.oldest_run ? ' · ältester Lauf ' + esc(formatDate(storage.oldest_run)) : ''}${storage.oldest_notification_delivery ? ' · älteste Zustellung ' + esc(formatDate(storage.oldest_notification_delivery)) : ''}</span>`;
  }
  renderMountParallelLimits();
  renderExcludeTemplateEditor();
  renderExcludeTemplateSelect();
  renderUpdateCheckInfo();
  applyPreferences();
}

function notificationChannelLabel(channel) {
  return ({email: 'E-Mail', webhook: 'Webhook', telegram: 'Telegram'})[channel] || channel;
}

function notificationEventLabel(eventType) {
  return ({
    backup_failed: 'Backup fehlgeschlagen', backup_warning: 'Backup mit Warnungen', backup_success: 'Backup erfolgreich',
    run_cancelled: 'Ausführung abgebrochen', repository_failed: 'Repository-Aktion fehlgeschlagen',
    repository_warning: 'Repository-Aktion mit Warnungen', repository_success: 'Repository-Aktion erfolgreich',
    schedule_failed: 'Zeitplanausführung fehlgeschlagen', schedule_warning: 'Zeitplanausführung mit Warnungen',
    schedule_success: 'Zeitplanausführung erfolgreich', operation_failed: 'Sonstige Aktion fehlgeschlagen',
    operation_warning: 'Sonstige Aktion mit Warnungen', operation_success: 'Sonstige Aktion erfolgreich',
    system_health_degraded: 'Systemstatus eingeschränkt', system_health_restored: 'Systemstatus wiederhergestellt', test: 'Testbenachrichtigung',
  })[eventType] || eventType;
}

function renderNotifications() {
  const settings = state.notifications;
  const form = $('#notification-form');
  if (!settings || !form) return;
  for (const name of ['enabled', 'include_error_excerpt', 'system_health_notifications', 'smtp_enabled', 'webhook_enabled', 'telegram_enabled']) {
    form.elements[name].checked = Boolean(settings[name]);
  }
  for (const name of ['instance_name', 'language', 'timeout_seconds', 'smtp_host', 'smtp_port', 'smtp_security', 'smtp_username', 'email_from', 'webhook_kind', 'telegram_chat_id']) {
    form.elements[name].value = settings[name] ?? '';
  }
  form.elements.email_recipients.value = (settings.email_recipients || []).join('\n');
  form.elements.smtp_password.value = ''; form.elements.webhook_url.value = ''; form.elements.telegram_bot_token.value = '';
  form.elements.smtp_clear_password.checked = false; form.elements.webhook_clear_url.checked = false; form.elements.telegram_clear_token.checked = false;
  const selectedEvents = new Set(settings.events || []);
  form.querySelectorAll('input[name="events"]').forEach((input) => { input.checked = selectedEvents.has(input.value); });
  $('#smtp-secret-status').textContent = settings.smtp_password_set ? 'SMTP-Passwort ist verschlüsselt gespeichert.' : 'Kein SMTP-Passwort gespeichert.';
  $('#webhook-secret-status').textContent = settings.webhook_url_set ? 'Webhook-URL ist verschlüsselt gespeichert.' : 'Keine Webhook-URL gespeichert.';
  $('#telegram-secret-status').textContent = settings.telegram_token_set ? 'Telegram-Bot-Token ist verschlüsselt gespeichert.' : 'Kein Bot-Token gespeichert.';
  renderNotificationDeliveries();
}

function renderNotificationDeliveries() {
  const deliveries = state.notificationDeliveries || [];
  const target = $('#notification-delivery-list');
  if (!target) return;
  if (!deliveries.length) { target.innerHTML = '<div class="empty">Noch keine Benachrichtigungen versendet.</div>'; return; }
  target.innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Status</th><th>Zeit</th><th>Kanal</th><th>Ereignis</th><th>Titel</th><th>Ergebnis</th></tr></thead><tbody>${deliveries.map((item) => `<tr><td data-label="Status"><span class="badge ${item.status === 'success' ? 'success' : 'failed'}">${item.status === 'success' ? 'versendet' : 'Fehler'}</span></td><td data-label="Zeit">${esc(formatDate(item.created_at))}</td><td data-label="Kanal">${esc(notificationChannelLabel(item.channel))}</td><td data-label="Ereignis">${esc(notificationEventLabel(item.event_type))}</td><td data-label="Titel">${esc(item.title)}</td><td data-label="Ergebnis" class="notification-delivery-detail">${esc(item.detail || '–')}${item.run_id ? `<small>Ausführung #${esc(item.run_id)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

function notificationPayload(formElement) {
  const form = new FormData(formElement);
  const payload = {
    enabled: form.get('enabled') === 'on', instance_name: String(form.get('instance_name') || '').trim(),
    language: form.get('language'), events: [...formElement.querySelectorAll('input[name="events"]:checked')].map((input) => input.value),
    include_error_excerpt: form.get('include_error_excerpt') === 'on', system_health_notifications: form.get('system_health_notifications') === 'on', timeout_seconds: +form.get('timeout_seconds'),
    smtp_enabled: form.get('smtp_enabled') === 'on', smtp_host: String(form.get('smtp_host') || '').trim(), smtp_port: +form.get('smtp_port'),
    smtp_security: form.get('smtp_security'), smtp_username: String(form.get('smtp_username') || '').trim(),
    smtp_clear_password: form.get('smtp_clear_password') === 'on', email_from: String(form.get('email_from') || '').trim(),
    email_recipients: String(form.get('email_recipients') || '').split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean),
    webhook_enabled: form.get('webhook_enabled') === 'on', webhook_kind: form.get('webhook_kind'), webhook_clear_url: form.get('webhook_clear_url') === 'on',
    telegram_enabled: form.get('telegram_enabled') === 'on', telegram_clear_token: form.get('telegram_clear_token') === 'on', telegram_chat_id: String(form.get('telegram_chat_id') || '').trim(),
  };
  const smtpPassword = String(form.get('smtp_password') || ''); if (smtpPassword) payload.smtp_password = smtpPassword;
  const webhookUrl = String(form.get('webhook_url') || ''); if (webhookUrl) payload.webhook_url = webhookUrl;
  const telegramToken = String(form.get('telegram_bot_token') || ''); if (telegramToken) payload.telegram_bot_token = telegramToken;
  return payload;
}

async function testNotification(channel, button) {
  const release = markButtonBusy(button, 'Test wird gesendet …');
  try {
    state.notifications = await api('/notifications/settings', {method: 'PUT', body: JSON.stringify(notificationPayload($('#notification-form')))});
    const result = await api('/notifications/test', {method: 'POST', body: JSON.stringify({channel})});
    toast(`${notificationChannelLabel(channel)}-Test erfolgreich versendet`);
    await refreshAreas(['notifications']);
    return result;
  } catch (error) { toast(error.message, true); throw error; }
  finally { release(); }
}

function renderBackups() {
  const managerBackups = state.backups.filter((backup) => backup.backup_type !== 'cache');
  const cacheBackups = state.backups.filter((backup) => backup.backup_type === 'cache');
  const restoreSelect = $('#backup-restore-form')?.elements.name;
  const selected = restoreSelect?.value || '';
  if (restoreSelect) {
    restoreSelect.innerHTML = '<option value="">Manager-Backup auswählen</option>' + managerBackups.map((backup) => `<option value="${esc(backup.name)}">${backup.encrypted ? '🔒 ' : ''}${esc(backup.name)}</option>`).join('');
    if ([...restoreSelect.options].some((option) => option.value === selected)) restoreSelect.value = selected;
  }
  const clientRestoreSelect = $('#client-cache-restore-form')?.elements.name;
  const selectedCacheBackup = clientRestoreSelect?.value || '';
  if (clientRestoreSelect) {
    const restorableCacheBackups = state.backups.filter((backup) => Boolean(backup.manifest?.borg_cache_included || backup.manifest?.client_borg_cache_included));
    clientRestoreSelect.innerHTML = '<option value="">Cache-Backup auswählen</option>' + restorableCacheBackups.map((backup) => `<option value="${esc(backup.name)}">${backup.encrypted ? '🔒 ' : ''}${esc(backup.name)}</option>`).join('');
    if ([...clientRestoreSelect.options].some((option) => option.value === selectedCacheBackup)) clientRestoreSelect.value = selectedCacheBackup;
  }

  const renderItem = (backup, cacheOnly = false) => {
    const cacheIncluded = Boolean(backup.manifest?.borg_cache_included);
    const clientCacheIncluded = Boolean(backup.manifest?.client_borg_cache_included);
    const compression = backup.manifest?.compression ? ` · ${esc(backup.manifest.compression)}` : '';
    const managerCacheLabel = cacheIncluded ? ' · Manager-Cache' : '';
    const clientWarningCount = Number(backup.manifest?.client_borg_cache_warning_count || 0);
    const clientCacheLabel = clientCacheIncluded
      ? ` · Client-Caches ${Number(backup.manifest?.client_borg_cache_saved_count || 0)}/${Number(backup.manifest?.client_borg_cache_target_count || 0)}${clientWarningCount ? ` · Warnungen ${clientWarningCount}` : ''}`
      : '';
    const cacheLabel = managerCacheLabel + clientCacheLabel;
    const cacheAction = (cacheIncluded || clientCacheIncluded)
      ? `<button class="secondary" data-client-cache-open="${esc(backup.name)}">Caches</button>`
      : '';
    const restoreAction = cacheOnly ? '' : `<button class="secondary" data-backup-restore="${esc(backup.name)}">Wiederherstellen</button>`;
    const artifactKind = backup.manifest?.cache_artifact_kind;
    const typeLabel = cacheOnly
      ? (artifactKind === 'manager' ? 'BBM-Cache' : artifactKind === 'client' ? `Geräte-Cache · ${backup.manifest?.source_host_name || 'Gerät'}` : 'Legacy-Cache')
      : (cacheIncluded || clientCacheIncluded ? 'Manager · Legacy-Cache' : 'Manager');
    const encryption = backup.encrypted ? 'verschlüsselt' : 'unverschlüsselt';
    return `<div class="entity"><div class="backup-meta"><div class="entity-title"><h3>${esc(backup.name)}</h3><span class="badge ${cacheOnly ? 'warning' : 'success'}">${typeLabel}</span></div><p>${encryption} · Version ${esc(backup.manifest?.app_version || '?')} · ${esc(formatDate(backup.modified_at))} · ${formatBytes(backup.size_bytes)}${backup.manifest?.label ? ' · ' + esc(backup.manifest.label) : ''}${cacheLabel}${compression}</p></div><div class="actions">${restoreAction}${cacheAction}<button data-backup-download="${esc(backup.name)}">Download</button><button class="danger" data-backup-delete="${esc(backup.name)}">Löschen</button></div></div>`;
  };

  $('#backup-list').innerHTML = managerBackups.length
    ? managerBackups.map((backup) => renderItem(backup, false)).join('')
    : '<div class="empty">Noch keine Manager-Backups vorhanden.</div>';
  $('#cache-backup-list').innerHTML = cacheBackups.length
    ? cacheBackups.map((backup) => renderItem(backup, true)).join('')
    : '<div class="empty">Noch keine separaten Cache-Backups vorhanden.</div>';
  renderClientCacheScanHostOptions();
  renderCacheBackupHostOptions();
  renderBorgCacheStatus();
  $$('[data-backup-restore]').forEach((button) => button.onclick = () => {
    const select = $('#backup-restore-form').elements.name;
    select.value = button.dataset.backupRestore;
    $('#backup-restore-form').scrollIntoView({behavior: 'smooth', block: 'start'});
    select.focus();
  });
  $$('[data-client-cache-open]').forEach((button) => button.onclick = () => {
    const form = $('#client-cache-restore-form');
    const select = form?.elements.name;
    if (!form || !select) return;
    select.value = button.dataset.clientCacheOpen;
    state.clientCacheInventory = null;
    $('#client-cache-restore-list').innerHTML = '';
    $('#client-cache-restore-status').classList.add('hidden');
    updateCacheRestoreControls();
    form.scrollIntoView({behavior: 'smooth', block: 'start'});
    form.elements.passphrase.focus();
  });
  $$('[data-backup-download]').forEach((button) => button.onclick = () => downloadBackup(button.dataset.backupDownload));
  $$('[data-backup-delete]').forEach((button) => button.onclick = () => deleteBackup(button.dataset.backupDelete));
  updateCacheRestoreControls();
}

function renderClientCacheScanHostOptions() {
  const mode = $('#client-cache-scan-mode');
  const select = $('#client-cache-scan-hosts');
  const wrap = $('#client-cache-scan-hosts-wrap');
  if (!mode || !select || !wrap) return;
  const previous = new Set([...select.selectedOptions].map((option) => Number(option.value)));
  select.innerHTML = sortedHosts(state.hosts).map((host) => `<option value="${Number(host.id)}"${previous.has(Number(host.id)) ? ' selected' : ''}>${esc(host.name)} · ${esc(host.username)}@${esc(host.address)}${host.enabled ? '' : ' · deaktiviert'}</option>`).join('');
  const selectedMode = mode.value === 'selected';
  select.disabled = !selectedMode;
  wrap.classList.toggle('muted', !selectedMode);
}

function renderCacheBackupHostOptions() {
  const include = $('#cache-backup-form')?.elements.include_client_borg_cache;
  const scope = $('#cache-backup-client-scope');
  const select = $('#cache-backup-client-hosts');
  const wrap = $('#cache-backup-client-hosts-wrap');
  const selection = $('#cache-backup-client-selection');
  if (!include || !scope || !select || !wrap || !selection) return;
  const previous = new Set([...select.selectedOptions].map((option) => Number(option.value)));
  select.innerHTML = sortedHosts(state.hosts).map((host) => `<option value="${Number(host.id)}"${previous.has(Number(host.id)) ? ' selected' : ''}>${esc(host.name)} · ${esc(host.username)}@${esc(host.address)}${host.enabled ? '' : ' · deaktiviert'}</option>`).join('');
  const enabled = include.checked;
  const selectedMode = enabled && scope.value === 'selected';
  selection.classList.toggle('muted', !enabled);
  scope.disabled = !enabled;
  select.disabled = !selectedMode;
  wrap.classList.toggle('muted', !selectedMode);
}

function managerCacheKindLabel(kind) {
  const english = currentLanguage() === 'en';
  const labels = english
    ? {manager_cache_orphan: 'Orphaned manager cache', legacy_cache_orphan: 'Orphaned legacy cache', manager_security_active: 'Active Borg security state', manager_security_orphan: 'Orphaned Borg security state', manager_security_duplicate_old: 'Older security duplicate', manager_security_unknown: 'Unknown Borg security state'}
    : {manager_cache_orphan: 'Verwaister Manager-Cache', legacy_cache_orphan: 'Verwaister Legacy-Cache', manager_security_active: 'Aktiver Borg-Sicherheitsstatus', manager_security_orphan: 'Verwaister Borg-Sicherheitsstatus', manager_security_duplicate_old: 'Älteres Security-Duplikat', manager_security_unknown: 'Unbekannter Borg-Sicherheitsstatus'};
  return labels[kind] || kind;
}

function renderBorgCacheStatus() {
  const status = $('#borg-cache-status');
  const list = $('#borg-cache-orphans');
  const cleanup = $('#cleanup-borg-cache');
  if (!status || !list || !cleanup) return;
  const data = state.borgCacheStatus;
  const english = currentLanguage() === 'en';
  if (!data) {
    status.textContent = english ? 'Not checked yet.' : 'Noch nicht geprüft.';
    list.innerHTML = '';
    cleanup.disabled = true;
    return;
  }
  status.textContent = english
    ? `Manager cache ${formatBytes(data.cache_size_bytes)} · Borg security ${formatBytes(data.security_size_bytes)} · ${data.orphan_count} selectable entries (${formatBytes(data.orphan_size_bytes)}) · ${data.security_active_count || 0} active security states · ${data.security_duplicate_old_count || 0} older duplicate(s)`
    : `Manager-Cache ${formatBytes(data.cache_size_bytes)} · Borg-Sicherheitsstatus ${formatBytes(data.security_size_bytes)} · ${data.orphan_count} bereinigbare Einträge (${formatBytes(data.orphan_size_bytes)}) · ${data.security_active_count || 0} aktive Sicherheitsstände · ${data.security_duplicate_old_count || 0} ältere Duplikate`;
  const items = data.items || [];
  list.innerHTML = items.length ? items.map((item) => {
    const selectable = Boolean(item.selectable);
    const checked = item.default_selected ? ' checked' : '';
    const checkbox = selectable ? `<label class="check compact"><input type="checkbox" data-manager-cache-path="${esc(item.path)}"${checked}/> ${english ? 'select' : 'auswählen'}</label>` : '';
    const active = item.kind === 'manager_security_active';
    const warning = item.kind === 'manager_cache_orphan' || item.kind === 'legacy_cache_orphan' || item.kind === 'manager_security_orphan' || item.kind === 'manager_security_duplicate_old';
    const badgeClass = active ? 'success' : warning ? 'warning' : 'inactive';
    const location = item.location ? `<br/><small>${english ? 'Location' : 'Standort'}: <code>${esc(item.location)}</code></small>` : '';
    const stamp = item.manifest_timestamp ? `<br/><small>manifest-timestamp: <code>${esc(item.manifest_timestamp)}</code></small>` : '';
    return `<div class="entity"><div><b>${esc(item.label)}</b><p><span class="badge ${badgeClass}">${esc(managerCacheKindLabel(item.kind))}</span> · ${formatBytes(item.size_bytes)}</p><small>${esc(translateMessage(item.reason || ''))}</small>${location}${stamp}<br/><small>${esc(item.path)}</small></div>${checkbox}</div>`;
  }).join('') : `<div class="empty">${english ? 'No manager cache or security state found.' : 'Keine Manager-Cache- oder Security-Daten gefunden.'}</div>`;
  const updateButton = () => { cleanup.disabled = !document.querySelector('#borg-cache-orphans input[data-manager-cache-path]:checked'); };
  $$('#borg-cache-orphans input[data-manager-cache-path]').forEach((input) => input.addEventListener('change', updateButton));
  updateButton();
}

async function scanBorgCache() {
  const english = currentLanguage() === 'en';
  const release = markButtonBusy($('#scan-borg-cache'), english ? 'Checking …' : 'Wird geprüft …');
  try {
    state.borgCacheStatus = await api('/backups/borg-cache/status');
    renderBorgCacheStatus();
    toast(english ? 'Manager cache and Borg security checked' : 'Manager-Cache und Borg-Sicherheitsstatus geprüft');
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}

async function cleanupBorgCache() {
  const selected = $$('#borg-cache-orphans input[data-manager-cache-path]:checked').map((input) => input.dataset.managerCachePath);
  if (!selected.length) return;
  const data = state.borgCacheStatus;
  const total = selected.reduce((sum, path) => sum + Number(data?.items?.find((item) => item.path === path)?.size_bytes || 0), 0);
  const english = currentLanguage() === 'en';
  if (!confirm(english
    ? `Really delete ${selected.length} selected manager cache/security entries totaling ${formatBytes(total)}? Every entry is re-checked before deletion.`
    : `${selected.length} ausgewählte Manager-Cache-/Security-Einträge mit insgesamt ${formatBytes(total)} wirklich löschen? Jeder Eintrag wird vor dem Löschen erneut geprüft.`)) return;
  const release = markButtonBusy($('#cleanup-borg-cache'), english ? 'Cleaning …' : 'Wird bereinigt …');
  try {
    const result = await api('/backups/borg-cache/cleanup', {method: 'POST', body: JSON.stringify({entries: selected, confirm: true})});
    state.borgCacheStatus = result.status;
    renderBorgCacheStatus();
    toast(english
      ? `${result.removed_count} manager entries removed (${formatBytes(result.removed_bytes)})${result.skipped?.length ? ` · ${result.skipped.length} skipped` : ''}`
      : `${result.removed_count} Manager-Einträge entfernt (${formatBytes(result.removed_bytes)})${result.skipped?.length ? ` · ${result.skipped.length} übersprungen` : ''}`);
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}


function clientCacheKindLabel(kind) {
  const labels = currentLanguage() === 'en'
    ? {active: 'Active BBM client cache', orphan: 'Orphaned BBM client cache', rollback: 'Restore safety copy', unknown: 'Unknown BBM client cache', user_cache_active: 'Assigned legacy Borg cache (not used by BBM)', user_cache_orphan: 'Orphaned legacy Borg cache', user_cache_unknown: 'Unknown legacy Borg cache', user_cache_misc: 'Legacy Borg cache entry', security_active: 'Active Borg security state', security_orphan: 'Orphaned Borg security state', security_duplicate_old: 'Older security duplicate', security_unknown: 'Unknown Borg security state'}
    : {active: 'Aktiver BBM-Client-Cache', orphan: 'Verwaister BBM-Client-Cache', rollback: 'Rückfall-Sicherung', unknown: 'Unbekannter BBM-Client-Cache', user_cache_active: 'Zugeordneter Legacy-Borg-Cache (nicht vom BBM verwendet)', user_cache_orphan: 'Verwaister Legacy-Borg-Cache', user_cache_unknown: 'Unbekannter Legacy-Borg-Cache', user_cache_misc: 'Legacy-Borg-Cache-Eintrag', security_active: 'Aktiver Borg-Sicherheitsstatus', security_orphan: 'Verwaister Borg-Sicherheitsstatus', security_duplicate_old: 'Älteres Security-Duplikat', security_unknown: 'Unbekannter Borg-Sicherheitsstatus'};
  return labels[kind] || kind;
}

function clientCleanupGroup(item) {
  if (item.kind === 'active') return 'reset';
  if (item.kind === 'orphan') return 'orphan';
  if (item.kind === 'rollback') return 'rollback';
  if (item.kind === 'user_cache_active' || item.kind === 'user_cache_orphan' || item.kind === 'user_cache_unknown' || item.kind === 'user_cache_misc') return 'user_cache';
  if (item.kind === 'security_orphan' || item.kind === 'security_unknown' || item.kind === 'security_duplicate_old') return 'security';
  return '';
}

function renderClientBorgCacheStatus() {
  renderClientCacheScanHostOptions();
  const status = $('#client-borg-cache-status');
  const list = $('#client-borg-cache-items');
  const orphanCleanup = $('#cleanup-client-borg-cache');
  const resetCleanup = $('#reset-client-borg-cache');
  const userCacheCleanup = $('#cleanup-client-user-borg-cache');
  const rollbackCleanup = $('#cleanup-client-cache-rollbacks');
  const securityCleanup = $('#cleanup-client-borg-security');
  if (!status || !list || !orphanCleanup || !resetCleanup || !userCacheCleanup || !rollbackCleanup || !securityCleanup) return;
  const data = state.clientBorgCacheStatus;
  const english = currentLanguage() === 'en';
  if (!data) {
    status.textContent = english ? 'Not checked yet.' : 'Noch nicht geprüft.';
    list.innerHTML = '';
    orphanCleanup.disabled = true;
    resetCleanup.disabled = true;
    userCacheCleanup.disabled = true;
    rollbackCleanup.disabled = true;
    securityCleanup.disabled = true;
    return;
  }
  status.textContent = english
    ? `${data.checked_device_count}/${data.device_count} devices checked · ${data.orphan_count} orphaned BBM client caches (${formatBytes(data.orphan_size_bytes)}) · ${data.user_cache_orphan_count || 0} orphaned legacy Borg caches (${formatBytes(data.user_cache_orphan_size_bytes || 0)}) · ${data.security_orphan_count || 0} orphaned security states · ${data.security_duplicate_old_count || 0} older security duplicate(s) · ${data.rollback_count} restore safety copies${data.security_unknown_count ? ` · ${data.security_unknown_count} unknown security states` : ''}${data.user_cache_unknown_count ? ` · ${data.user_cache_unknown_count} unknown legacy Borg caches` : ''}${data.user_cache_misc_count ? ` · ${data.user_cache_misc_count} other legacy entries (${formatBytes(data.user_cache_misc_size_bytes || 0)})` : ''}${data.error_device_count ? ` · ${data.error_device_count} errors` : ''}${data.skipped_device_count ? ` · ${data.skipped_device_count} disabled` : ''}`
    : `${data.checked_device_count}/${data.device_count} Geräte geprüft · ${data.orphan_count} verwaiste BBM-Client-Caches (${formatBytes(data.orphan_size_bytes)}) · ${data.user_cache_orphan_count || 0} verwaiste Legacy-Borg-Caches (${formatBytes(data.user_cache_orphan_size_bytes || 0)}) · ${data.security_orphan_count || 0} verwaiste Sicherheitsstände · ${data.security_duplicate_old_count || 0} ältere Security-Duplikate · ${data.rollback_count} Rückfall-Sicherungen${data.security_unknown_count ? ` · ${data.security_unknown_count} unbekannte Sicherheitsstände` : ''}${data.user_cache_unknown_count ? ` · ${data.user_cache_unknown_count} unbekannte Legacy-Borg-Caches` : ''}${data.user_cache_misc_count ? ` · ${data.user_cache_misc_count} sonstige Legacy-Einträge (${formatBytes(data.user_cache_misc_size_bytes || 0)})` : ''}${data.error_device_count ? ` · ${data.error_device_count} Fehler` : ''}${data.skipped_device_count ? ` · ${data.skipped_device_count} deaktiviert` : ''}`;
  const devices = data.devices || [];
  list.innerHTML = devices.length ? devices.map((device) => {
    let body = '';
    if (device.status === 'skipped_disabled') {
      body = `<div class="empty">${english ? 'Device disabled – not contacted.' : 'Gerät deaktiviert – nicht kontaktiert.'}</div>`;
    } else if (device.status === 'error') {
      body = `<div class="empty"><span class="badge failed">${english ? 'Error' : 'Fehler'}</span> ${esc(translateMessage(device.error || (english ? 'Client could not be checked.' : 'Client konnte nicht geprüft werden.')))}</div>`;
    } else if (!device.entries?.length) {
      body = `<div class="empty">${english ? 'No BBM client cache, legacy Borg cache, or Borg security state found.' : 'Keine BBM-Client-Caches, Legacy-Borg-Caches oder Borg-Sicherheitsstände gefunden.'}</div>`;
    } else {
      body = device.entries.map((item) => {
        const group = clientCleanupGroup(item);
        const selectable = Boolean(item.selectable && group);
        const checked = item.default_selected ? ' checked' : '';
        const selectLabel = group === 'reset' ? (english ? 'select for reset' : 'zum Zurücksetzen auswählen') : (english ? 'select' : 'auswählen');
        const checkbox = selectable ? `<label class="check compact"><input type="checkbox" data-client-cleanup-group="${esc(group)}" data-client-cache-kind="${esc(item.kind)}" data-client-cache-host="${Number(device.host_id)}" data-client-cache-name="${esc(item.name)}" data-client-cache-path="${esc(item.path || '')}"${checked}/> ${selectLabel}</label>` : '';
        const created = item.kind === 'rollback' && item.created_at ? ` · ${english ? 'created' : 'erstellt'} ${esc(item.created_at)}` : '';
        const pathLine = item.path ? `<br/><small>${english ? 'Path' : 'Pfad'}: <code>${esc(item.path)}</code></small>` : '';
        const location = item.entry_type === 'security' && item.location ? `<br/><small>${english ? 'Repository location' : 'Repository-Standort'}: <code>${esc(item.location)}</code></small>` : '';
        const stamp = item.entry_type === 'security' && item.manifest_timestamp ? `<br/><small>manifest-timestamp: <code>${esc(item.manifest_timestamp)}</code></small>` : '';
        const active = item.kind === 'active' || item.kind === 'security_active';
        const warning = item.kind === 'orphan' || item.kind === 'security_orphan' || item.kind === 'security_duplicate_old' || item.kind === 'user_cache_orphan' || item.kind === 'user_cache_active';
        const badgeClass = active ? 'success' : warning ? 'warning' : item.kind === 'rollback' ? 'inactive' : 'failed';
        return `<div class="entity"><div><b>${esc(item.name)}</b><p><span class="badge ${badgeClass}">${esc(clientCacheKindLabel(item.kind))}</span> · ${formatBytes(item.size_bytes)}${created}</p><small>${esc(translateMessage(item.reason || ''))}</small>${pathLine}${location}${stamp}</div>${checkbox}</div>`;
      }).join('');
    }
    const roots = device.scan_paths || {};
    const rootParts = [];
    if (roots.bbm_cache?.path) rootParts.push(`${english ? 'BBM client cache' : 'BBM-Client-Cache'}: <code>${esc(roots.bbm_cache.path)}</code>${roots.bbm_cache.status === 'missing' ? ` <span class="badge inactive">${english ? 'missing' : 'fehlt'}</span>` : ''}`);
    (roots.legacy_caches || []).forEach((entry) => rootParts.push(`${english ? 'Legacy Borg cache' : 'Legacy-Borg-Cache'}: <code>${esc(entry.path)}</code>${entry.status === 'missing' ? ` <span class="badge inactive">${english ? 'missing' : 'fehlt'}</span>` : ''}`));
    if (roots.security?.path) rootParts.push(`${english ? 'Borg security' : 'Borg-Security'}: <code>${esc(roots.security.path)}</code>${roots.security.status === 'missing' ? ` <span class="badge inactive">${english ? 'missing' : 'fehlt'}</span>` : ''}`);
    const rootsHtml = rootParts.length ? `<div class="hint">${english ? 'Checked paths' : 'Geprüfte Pfade'}:<br/>${rootParts.join('<br/>')}</div>` : '';
    return `<div class="entity-group"><h4>${esc(device.host_name)} <small>#${Number(device.host_id)}</small></h4>${rootsHtml}${body}</div>`;
  }).join('') : `<div class="empty">${english ? 'No devices in this scan.' : 'Keine Geräte in dieser Prüfung.'}</div>`;

  const updateButtons = () => {
    orphanCleanup.disabled = !document.querySelector('#client-borg-cache-items input[data-client-cleanup-group="orphan"]:checked');
    resetCleanup.disabled = !document.querySelector('#client-borg-cache-items input[data-client-cleanup-group="reset"]:checked');
    userCacheCleanup.disabled = !document.querySelector('#client-borg-cache-items input[data-client-cleanup-group="user_cache"]:checked');
    rollbackCleanup.disabled = !document.querySelector('#client-borg-cache-items input[data-client-cleanup-group="rollback"]:checked');
    securityCleanup.disabled = !document.querySelector('#client-borg-cache-items input[data-client-cleanup-group="security"]:checked');
  };
  $$('#client-borg-cache-items input[data-client-cleanup-group]').forEach((input) => input.addEventListener('change', updateButtons));
  updateButtons();
}

async function scanClientBorgCache() {
  const english = currentLanguage() === 'en';
  const mode = $('#client-cache-scan-mode')?.value || 'all';
  let hostIds = null;
  if (mode === 'selected') {
    hostIds = [...($('#client-cache-scan-hosts')?.selectedOptions || [])].map((option) => Number(option.value)).filter((value) => value > 0);
    if (!hostIds.length) {
      toast(english ? 'Select at least one device.' : 'Mindestens ein Gerät auswählen.', true);
      return;
    }
  }
  const release = markButtonBusy($('#scan-client-borg-cache'), english ? 'Checking …' : 'Wird geprüft …');
  try {
    state.clientBorgCacheStatus = await api('/backups/client-cache/scan', {method: 'POST', body: JSON.stringify({host_ids: hostIds})});
    renderClientBorgCacheStatus();
    toast(english ? 'Selected client state checked' : 'Ausgewählter Client-Zustand geprüft');
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}

function selectedClientCacheTargets(group) {
  return $$(`#client-borg-cache-items input[data-client-cleanup-group="${group}"]:checked`).map((input) => ({
    host_id: Number(input.dataset.clientCacheHost),
    name: input.dataset.clientCacheName,
    path: input.dataset.clientCachePath || null,
  }));
}

async function cleanupClientBorgCache(kind) {
  const entries = selectedClientCacheTargets(kind);
  if (!entries.length) return;
  const english = currentLanguage() === 'en';
  const total = entries.reduce((sum, selected) => {
    const device = (state.clientBorgCacheStatus?.devices || []).find((item) => Number(item.host_id) === selected.host_id);
    const item = device?.entries?.find((entry) => entry.name === selected.name && clientCleanupGroup(entry) === kind && (!selected.path || entry.path === selected.path));
    return sum + Number(item?.size_bytes || 0);
  }, 0);
  const descriptions = english
    ? {orphan: 'orphaned BBM client cache(s)', reset: 'active BBM client cache(s)', rollback: 'restore safety copy/copies', security: 'selected Borg security state(s)', user_cache: 'selected legacy Borg cache(s)'}
    : {orphan: 'verwaiste BBM-Client-Cache(s)', reset: 'aktive BBM-Client-Cache(s)', rollback: 'Rückfall-Sicherung(en)', security: 'ausgewählte Borg-Sicherheitsstände', user_cache: 'ausgewählte Legacy-Borg-Caches'};
  const warning = kind === 'reset'
    ? (english
      ? 'WARNING: The selected BBM client cache is actively used by BBM. Resetting deletes only the local cache, not repository data or Borg security state. The next backup can take significantly longer because Borg must rebuild the cache. Reset is blocked while runs or a manager/cache backup are active.'
      : 'WARNUNG: Der ausgewählte BBM-Client-Cache wird aktiv vom BBM verwendet. Beim Zurücksetzen wird nur der lokale Cache gelöscht, nicht das Repository und nicht der Borg-Sicherheitsstatus. Der nächste Backup-Lauf kann deutlich länger dauern, weil Borg den Cache neu aufbauen muss. Während laufender/wartender Jobs oder eines Manager-/Cache-Backups ist das Zurücksetzen gesperrt.')
    : kind === 'security'
    ? (english ? 'Unknown entries are deleted only because you selected them explicitly. Every security entry is re-scanned before deletion.' : 'Unbekannte Einträge werden nur gelöscht, weil sie ausdrücklich ausgewählt wurden. Jeder Security-Eintrag wird unmittelbar vor dem Löschen erneut geprüft.')
    : kind === 'user_cache'
      ? (english ? 'Legacy Borg caches are not used by BBM, even when they belong to a repository that is still assigned in BBM. Deleting one can affect the performance of manual/legacy Borg runs. Every selected entry is re-scanned before deletion.' : 'Legacy-Borg-Caches werden vom BBM nicht verwendet, auch wenn sie zu einem im BBM weiterhin zugeordneten Repository gehören. Das Löschen kann die Geschwindigkeit manueller/alter Borg-Aufrufe beeinflussen. Jeder ausgewählte Eintrag wird unmittelbar vor dem Löschen erneut geprüft.')
      : kind === 'rollback'
        ? (english ? 'These safety copies can no longer be used to roll back the previous client cache.' : 'Diese Sicherheitskopien können danach nicht mehr für einen Rücksprung auf den vorherigen Client-Cache verwendet werden.')
        : (english ? 'The current assignment is checked again immediately before deletion.' : 'Die aktuelle Zuordnung wird unmittelbar vor dem Löschen erneut geprüft.');
  if (!confirm(english
    ? `Really delete ${entries.length} ${descriptions[kind]} totaling ${formatBytes(total)}? ${warning}`
    : `${entries.length} ${descriptions[kind]} mit insgesamt ${formatBytes(total)} wirklich löschen? ${warning}`)) return;
  const buttons = {orphan: '#cleanup-client-borg-cache', reset: '#reset-client-borg-cache', rollback: '#cleanup-client-cache-rollbacks', security: '#cleanup-client-borg-security', user_cache: '#cleanup-client-user-borg-cache'};
  const release = markButtonBusy($(buttons[kind]), english ? 'Cleaning …' : 'Wird bereinigt …');
  try {
    const result = await api('/backups/client-cache/cleanup', {method: 'POST', body: JSON.stringify({kind, entries, confirm: true})});
    state.clientBorgCacheStatus = result.status;
    renderClientBorgCacheStatus();
    toast(english
      ? `${result.removed_count} selected client-state entries removed${result.skipped?.length ? ` · ${result.skipped.length} skipped` : ''}`
      : `${result.removed_count} ausgewählte Client-Zustandseinträge entfernt${result.skipped?.length ? ` · ${result.skipped.length} übersprungen` : ''}`);
  } catch (error) { toast(error.message, true); }
  finally { release(); }
}


function renderUsers() {
  const list = $('#user-list');
  if (!list || state.currentUser?.role !== 'admin') return;
  const status = state.securityStatus;
  if (status) $('#security-status').textContent = `${status.users} Benutzer · ${status.administrators ?? state.users.filter((item) => item.role === 'admin').length} Administratoren · ${status.sessions} aktive Sitzungen · ${status.two_factor_users ?? 0} mit 2FA · ${status.encrypted_secrets ?? 0} verschlüsselte Geheimnisse · Sicherheitsspeicher aktiv · ${status.secret_database || status.database}`;
  if (!state.users.length) { list.innerHTML = '<div class="empty">Keine Benutzer vorhanden.</div>'; return; }
  const administratorCount = state.users.filter((item) => item.role === 'admin').length;
  const rows = state.users.map((user) => {
    const own = user.id === state.currentUser?.id;
    const lastAdministrator = user.role === 'admin' && administratorCount <= 1;
    const accountActions = own
      ? `<span class="hint">${lastAdministrator ? 'Eigenes Konto · letzter Administrator geschützt' : 'Eigenes Passwort und 2FA über die Seitenleiste verwalten'}</span>`
      : `<button class="secondary" ${bbmAction('resetUserPassword', user.id)}>Passwort setzen</button>${user.two_factor_enabled ? `<button class="danger ghost" ${bbmAction('resetUserTwoFactor', user.id)}>2FA zurücksetzen</button>` : ''}${lastAdministrator ? '<button class="danger ghost" disabled title="Der letzte Administrator kann nicht gelöscht werden">Letzter Administrator</button>' : `<button class="danger ghost" ${bbmAction('deleteUser', user.id)}>Löschen</button>`}`;
    return `<tr><td data-label="Status"><span class="badge ${user.enabled ? 'success' : 'inactive'}">${user.enabled ? 'aktiv' : 'inaktiv'}</span></td><td data-label="Benutzer"><b>${esc(user.username)}</b>${user.must_change_password ? '<small>Passwortwechsel erforderlich</small>' : ''}<small>${user.two_factor_enabled ? '2FA aktiv' : '2FA nicht eingerichtet'}</small></td><td data-label="Rolle">${user.role === 'admin' ? 'Administrator' : 'Benutzer'}${lastAdministrator ? '<small>Letzter Administrator · geschützt</small>' : ''}</td><td data-label="Letzte Anmeldung">${esc(formatDate(user.last_login_at))}</td><td data-label="Aktionen"><div class="table-actions"><button class="secondary" ${bbmAction('editUser', user.id)}>Bearbeiten</button>${accountActions}</div></td></tr>`;
  }).join('');
  list.innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Status</th><th>Benutzer</th><th>Rolle</th><th>Letzte Anmeldung</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function resetUserForm() {
  const form = $('#user-form'); if (!form) return;
  form.reset(); form.elements.id.value = ''; form.elements.role.value = 'user'; form.elements.role.disabled = false; form.elements.enabled.disabled = false; form.elements.must_change_password.checked = true;
  $('#user-password-fields').classList.remove('hidden'); $('#user-enabled-field').classList.add('hidden');
  form.elements.password.required = true; form.elements.password_confirm.required = true;
  $('#user-form-title').textContent = 'Benutzer anlegen'; $('#user-submit').textContent = 'Benutzer anlegen'; $('#cancel-user-edit').classList.add('hidden');
}

function editUser(id) {
  const user = state.users.find((item) => item.id === id); if (!user) return;
  const form = $('#user-form'); const own = user.id === state.currentUser?.id;
  form.elements.id.value = user.id; form.elements.username.value = user.username; form.elements.role.value = user.role; form.elements.enabled.checked = user.enabled;
  form.elements.role.disabled = own; form.elements.enabled.disabled = own;
  $('#user-password-fields').classList.add('hidden'); $('#user-enabled-field').classList.remove('hidden');
  form.elements.password.required = false; form.elements.password_confirm.required = false;
  $('#user-form-title').textContent = 'Benutzer bearbeiten'; $('#user-submit').textContent = 'Änderungen speichern'; $('#cancel-user-edit').classList.remove('hidden');
  form.scrollIntoView({behavior: 'smooth', block: 'start'});
}

function resetUserPassword(id) {
  const user = state.users.find((item) => item.id === id); if (!user) return;
  const form = $('#user-password-form'); form.reset(); form.elements.user_id.value = id;
  form.elements.must_change_password.checked = true;
  $('#user-password-dialog-user').textContent = user.username;
  $('#user-password-error').textContent = '';
  $('#user-password-dialog').showModal();
}

async function deleteUser(id) {
  const user = state.users.find((item) => item.id === id);
  const administratorCount = state.users.filter((item) => item.role === 'admin').length;
  if (user?.role === 'admin' && administratorCount <= 1) {
    toast('Der letzte Administrator kann nicht gelöscht werden', true);
    return;
  }
  if (!confirm('Benutzerkonto wirklich löschen? Alle Sitzungen dieses Kontos werden beendet.')) return;
  try { await api(`/users/${id}`, {method: 'DELETE'}); toast('Benutzer gelöscht'); await refreshAreas(['users', 'security']); }
  catch (error) { toast(error.message, true); }
}

async function rotateControllerKey() {
  const form = $('#controller-key-confirm-form');
  form.reset();
  $('#controller-key-confirm-error').textContent = '';
  $('#controller-key-dialog').showModal();
}

async function refreshRepoSize(id) {
  const repo = state.repos.find((item) => item.id === id);
  const release = markButtonBusy(actionButton(), 'Wird berechnet …');
  setRepositoryStatus(`${repo?.name || 'Repository'}: Größenberechnung läuft …`, false, '', true);
  setSyncState('Repository-Größe wird berechnet …', 'pending', true);
  try {
    const result = await api(`/repositories/${id}/refresh-size`, {method: 'POST'});
    await refreshAreas(['dashboard', 'repositories']);
    const parts = [
      `Original ${formatBytes(result.original_size_bytes)}`,
      `komprimiert ${formatBytes(result.compressed_size_bytes)}`,
      `dedupliziert ${formatBytes(result.deduplicated_size_bytes)}`,
    ];
    if (result.filesystem_size_bytes != null) parts.push(`Dateisystem ${formatBytes(result.filesystem_size_bytes)}`);
    setRepositoryStatus(`${repo?.name || 'Repository'}: ${parts.join(' · ')}.`);
  } catch (error) {
    await refreshAreas(['repositories']);
    const updated = state.repos.find((item) => item.id === id);
    setRepositoryStatus(error.message, true, updated?.validation_details || '');
    setSyncState('Größenberechnung fehlgeschlagen', 'error');
  } finally { release(); }
}

async function deleteBackup(name) {
  if (!confirm('Manager-Backup wirklich löschen?')) return;
  const release = markButtonBusy(actionButton(), 'Wird gelöscht …');
  try {
    await api('/backups/' + encodeURIComponent(name), {method: 'DELETE'});
    await refreshAreas(['backups']);
    toast('Backup gelöscht');
  } catch (error) { setSyncState('Backup konnte nicht gelöscht werden', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function downloadBackup(name) {
  try {
    const response = await fetch('/api/backups/' + encodeURIComponent(name) + '/download', {credentials: 'same-origin'});
    if (!response.ok) throw new Error('Download fehlgeschlagen');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { toast(error.message, true); }
}

async function loadReleaseNotes() {
  try {
    const result = await api(`/system/release-notes?language=${encodeURIComponent(currentLanguage())}`);
    $('#release-version').textContent = 'v' + result.version;
    $('#release-content').textContent = result.content || 'Keine Release Notes vorhanden.';
  } catch (error) { toast(error.message, true); }
}

function scheduleRefresh() {
  clearTimeout(state.refreshTimer);
  if (!state.currentUser || state.currentUser.must_change_password || document.hidden) return;
  const normal = (state.settings?.auto_refresh_seconds || 15) * 1000;
  const retry = Math.min(60000, 3000 * 2 ** (refreshFailures - 1));
  state.refreshTimer = setTimeout(() => loadAll(true), refreshFailures ? retry : normal);
}

async function removeEntity(type, id) {
  const messages = {
    jobs: 'Backup-Job wirklich löschen? Vorhandene Borg-Archive und abgeschlossene Protokolle bleiben erhalten.',
    repositories: 'Repository-Eintrag wirklich entfernen? Repository-Daten werden dadurch nicht automatisch gelöscht.',
    hosts: 'Gerät wirklich entfernen?',
  };
  if (!confirm(messages[type] || 'Eintrag wirklich entfernen?')) return;
  const release = markButtonBusy(actionButton(), 'Wird gelöscht …');
  const impacts = {
    jobs: ['dashboard', 'jobs', 'hosts', 'repositories', 'schedules'],
    repositories: ['dashboard', 'repositories', 'jobs', 'schedules'],
    hosts: ['dashboard', 'hosts', 'jobs', 'schedules'],
  };
  try {
    await api(`/${type}/${id}`, {method: 'DELETE'});
    await refreshAreas(impacts[type] || ['dashboard']);
    toast('Eintrag entfernt');
  } catch (error) { setSyncState('Löschen fehlgeschlagen', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function action(id, name) {
  const release = markButtonBusy(actionButton(), 'Wird gestartet …');
  try {
    const result = await api(`/jobs/${id}/actions/${name}`, {method: 'POST'});
    const impact = runImpact(id, name);
    await refreshAreas(['dashboard', 'runs'], `Ausführung #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, impact);
    toast(`Ausführung #${result.run_id} gestartet`);
    showRun(result.run_id);
  } catch (error) {
    setSyncState('Aktion konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function confirmRepositoryLocation(id) {
  const warning = 'Nur bestätigen, wenn dieses Repository absichtlich verschoben oder unter einer neuen URL eingebunden wurde und SSH-Fingerprint sowie Zielpfad geprüft wurden. Die Aktion wird repositoryweit eingereiht; mehrere Jobs desselben Geräts verwenden denselben Bestätigungslauf. Borg aktualisiert anschließend den Sicherheitsstatus dieses Clients. Fortfahren?';
  if (!confirm(warning)) return;
  const release = markButtonBusy(actionButton(), 'Wird bestätigt …');
  try {
    const result = await api(`/jobs/${id}/confirm-repository-location`, {method: 'POST'});
    await refreshAreas(['dashboard', 'runs'], `Standortbestätigung #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, runImpact(id, 'confirm-location'));
    toast(`Standortbestätigung #${result.run_id} eingereiht`);
    showRun(result.run_id);
  } catch (error) {
    setSyncState('Standortbestätigung konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function checkHostVersion(id) {
  const release = markButtonBusy(actionButton(), 'Borg wird geprüft …');
  setSyncState('Borg-Version wird geprüft …', 'pending', true);
  try {
    const result = await api(`/hosts/${id}/check-version`, {method: 'POST'});
    await refreshAreas(['dashboard', 'hosts']);
    const heading = `${result.title}${result.version ? ' · Borg ' + result.version : ''}`;
    showTextDialog(heading, `${result.output || ''}\n\nBewertung: ${result.message}`.trim());
  } catch (error) { setSyncState('Borg-Prüfung fehlgeschlagen', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function bootstrapJob(id) {
  const job = state.jobs.find((item) => item.id === id);
  const release = markButtonBusy(actionButton(), 'Zugang wird eingerichtet …');
  setSyncState('Repository-Zugang für den Backup-Job wird eingerichtet …', 'pending', true);
  try {
    await api(`/jobs/${id}/bootstrap-repository`, {method: 'POST'});
    await refreshAreas(['dashboard', 'hosts', 'jobs', 'repositories']);
    setSyncState(`Repository-Zugang für „${job?.name || id}“ eingerichtet`, 'success');
    toast('Repository-Zugang eingerichtet');
  } catch (error) { setSyncState('Einrichtung fehlgeschlagen', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function resetRepositoryState(id) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo) return;
  const english = currentLanguage() === 'en';
  const warning = english
    ? `Reset the manager state for repository “${repo.name}”?\n\nWARNING: Do NOT reset a repository just because an NFS/host mount is currently offline. Remount it first and use “Refresh status”.\n\nReset is intended only when the repository was actually deleted. The target directory must contain no Borg config and be completely empty. No repository files are deleted; validation, size and initialization metadata are cleared.`
    : `Managerstatus für Repository „${repo.name}“ zurücksetzen?\n\nACHTUNG: Bei einem nur ausgehängten NFS-/Host-Mount NICHT zurücksetzen. In diesem Fall zuerst den Mount wieder einhängen und „Status aktualisieren“ verwenden.\n\nZurücksetzen ist nur vorgesehen, wenn das Repository tatsächlich gelöscht wurde. Der Zielordner muss ohne Borg-Konfiguration und vollständig leer sein. Es werden keine Repository-Dateien gelöscht; Prüf-, Größen- und Initialisierungsdaten werden zurückgesetzt.`;
  if (!confirm(warning)) return;
  const release = markButtonBusy(actionButton(), english ? 'State is being reset …' : 'Status wird zurückgesetzt …');
  try {
    const result = await api(`/repositories/${id}/reset`, {method: 'POST'});
    await refreshAreas(['dashboard', 'runs', 'repositories', 'jobs'], english ? 'Repository state was reset …' : 'Repository-Status wurde zurückgesetzt …');
    toast(english ? 'Repository state reset; initialization is available again' : 'Repository-Status zurückgesetzt; Initialisieren ist wieder verfügbar');
    if (result.run_id) showRun(result.run_id);
  } catch (error) {
    setSyncState(english ? 'Repository state could not be reset' : 'Repository-Status konnte nicht zurückgesetzt werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}


async function initRepository(id, external = false) {
  const english = currentLanguage() === 'en';
  const release = markButtonBusy(actionButton(), english ? 'Checking …' : 'Wird geprüft …');
  try {
    let path = `/repositories/${id}/init`;
    const request = {method: 'POST'};
    if (external) {
      if (state.currentUser?.role !== 'admin') return;
      path += '-ssh';
      const target = await api(`${path}/preview`, {method: 'POST'});
      const warning = [
        english ? `Create a new Borg repository for #${id} “${target.name}”?`
                : `Neues Borg-Repository für #${id} „${target.name}“ anlegen?`,
        '',
        target.location,
        `SSH · ${target.fingerprint}`,
        `Mount · ${target.mount} · ${formatBytes(target.free)} ${english ? 'free' : 'frei'}`,
        `${english ? 'Encryption' : 'Verschlüsselung'} · ${target.encryption_mode}`,
        '',
        english ? 'The directory is empty. Check the mount and fingerprint. If storage is offline, cancel.'
                : 'Der Ordner ist leer. Mount und Fingerprint prüfen. Bei ausgefallenem Speicher abbrechen.',
        english ? 'This creates a new Borg ID without old archives. Existing jobs and schedules will use this target.'
                : 'Es entsteht eine neue Borg-ID ohne alte Archive. Bestehende Jobs und Zeitpläne verwenden dieses Ziel.',
      ];
      if (target.encryption_mode === 'none') {
        warning.push(english ? 'Backups will be unencrypted.' : 'Backups werden unverschlüsselt gespeichert.');
      }
      if (!confirm(warning.join('\n'))) return;
      request.body = JSON.stringify({confirmed: true, directory: target.directory, snapshot: target.snapshot});
    }
    const result = await api(path, request);
    await refreshAreas(['dashboard', 'runs', 'repositories'], `Initialisierung #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories'], repositoryId: id, refreshArchives: true});
    toast(`Initialisierung #${result.run_id} gestartet`);
    showRun(result.run_id);
  } catch (error) {
    setSyncState('Initialisierung konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function compactRepository(id) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo) return;
  const english = currentLanguage() === 'en';
  const warning = english
    ? `Run Compact directly on repository “${repo.name}”?\n\nThis operates independently of a backup job. It cannot start while another repository operation or an archive mount is active.`
    : `Compact direkt am Repository „${repo.name}“ ausführen?\n\nDie Aktion ist unabhängig von einem Backup-Job. Sie kann nicht starten, solange eine andere Repository-Aktion oder ein Archiv-Mount aktiv ist.`;
  if (!confirm(warning)) return;
  const release = markButtonBusy(actionButton(), english ? 'Compact is starting …' : 'Compact wird gestartet …');
  try {
    const result = await api(`/repositories/${id}/compact`, {method: 'POST'});
    await refreshAreas(['dashboard', 'runs'], `${english ? 'Compact execution' : 'Compact-Ausführung'} #${result.run_id} ${english ? 'was accepted' : 'wurde angenommen'} …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories'], repositoryId: id, refreshArchives: true});
    toast(`${english ? 'Compact execution' : 'Compact-Ausführung'} #${result.run_id} ${english ? 'started' : 'gestartet'}`);
    showRun(result.run_id);
  } catch (error) {
    setSyncState(english ? 'Compact could not be started' : 'Compact konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function testRepository(id, confirmLocation = false) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo?.enabled) return;
  const english = currentLanguage() === 'en';
  const change = repo.location_change;
  if (confirmLocation) {
    if (!change || state.currentUser?.role !== 'admin') return;
    const prompt = [
      english ? `Confirm the new location of “${repo.name}” for the manager?` : `Neuen Standort von „${repo.name}“ für den Manager bestätigen?`,
      '',
      `${english ? 'Previous' : 'Bisher'}: ${change.previous_location}`,
      `${english ? 'New' : 'Neu'}: ${change.location}`,
      ...(change.external_host_fingerprint ? [`SSH-Fingerprint: ${change.external_host_fingerprint}`] : []),
      '',
      english
        ? 'Verify the path and SSH fingerprint first. Continue only if this is the same repository and the move was intentional. The manager will test it once. Backup devices keep their own settings.'
        : 'Prüfe zuerst den Zielpfad und den SSH-Fingerprint. Bestätige nur, wenn du dasselbe Repository bewusst umgezogen hast. Der Manager prüft es einmalig. Die Einstellungen der Backupgeräte bleiben unverändert.',
    ].join('\n');
    if (!confirm(prompt)) return;
  }
  const release = markButtonBusy(actionButton(), english ? 'Queueing connection test …' : 'Verbindung wird eingereiht …');
  setRepositoryStatus(
    `${repo?.name || 'Repository'}: ${english ? 'connection test is being queued' : 'Verbindungsprüfung wird eingereiht'} …`,
    false, '', true,
  );
  setSyncState(
    english ? 'Repository connection test is being queued …' : 'Repository-Verbindung wird geprüft und eingereiht …',
    'pending', true,
  );
  try {
    const result = confirmLocation
      ? await api(`/repositories/${id}/confirm-location`, {method: 'POST', body: JSON.stringify(change)})
      : await api(`/repositories/${id}/test`, {method: 'POST'});
    clearRepositoryStatus();
    await refreshAreas(['dashboard', 'runs', 'repositories']);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories'], repositoryId: id});
    toast(english ? `Repository test #${result.run_id} queued` : `Repository-Prüfung #${result.run_id} eingereiht`);
    showRun(result.run_id);
  } catch (error) {
    await refreshAreas(['repositories']);
    const updated = state.repos.find((item) => item.id === id);
    setRepositoryStatus(error.message, true, updated?.validation_details || '');
    setSyncState(english ? 'Repository test could not be queued' : 'Repository-Prüfung konnte nicht eingereiht werden', 'error');
  } finally { release(); }
}

async function clearRepositoryCache(id) {
  const repo = state.repos.find((item) => item.id === id);
  if (!repo) return;
  const warning = [
    `Lokalen Borg-Cache für „${repo.name}“ löschen?`,
    '',
    'Dabei werden keine Archive, keine Repository-Konfiguration und keine Passphrase gelöscht.',
    'Der nächste Zugriff kann länger dauern, weil Borg den Cache neu aufbaut.',
  ].join('\n');
  if (!confirm(warning)) return;
  const release = markButtonBusy(actionButton(), 'Cache wird gelöscht …');
  setRepositoryStatus(`${repo.name}: lokaler Borg-Cache wird gelöscht …`, false, '', true);
  setSyncState('Repository-Cache wird gelöscht …', 'pending', true);
  try {
    const result = await api(`/repositories/${id}/clear-cache`, {method: 'POST'});
    await refreshAreas(['repositories']);
    setRepositoryStatus(`${repo.name}: lokaler Borg-Cache gelöscht. Verbindung jetzt erneut prüfen.`, false);
  } catch (error) {
    setRepositoryStatus(error.message, true);
    setSyncState('Cache-Löschung fehlgeschlagen', 'error');
  } finally { release(); }
}

function setLogTab(tab) {
  $$('[data-log-tab]').forEach((button) => button.classList.toggle('active', button.dataset.logTab === tab));
  $$('.log-view').forEach((view) => view.classList.toggle('active', view.id === `log-view-${tab}`));
}

function warningCauseText(kind, reason = '') {
  const english = currentLanguage() === 'en';
  const labels = english ? {
    changed: ['Changed', 'Changed while the backup was reading it'],
    permission: ['Access denied', 'The Borg user could not read this path'],
    missing: ['Disappeared', 'The path no longer existed when Borg tried to read it'],
    io: ['I/O error', 'The filesystem reported an input/output error'],
    error: ['Read error', 'Borg reported a file access or read error'],
    other: ['Warning', reason || 'Borg reported an additional warning'],
    unknown: ['Cause not emitted', 'Borg returned warning status without a specific detail line'],
  } : {
    changed: ['Verändert', 'Während der Sicherung verändert'],
    permission: ['Zugriff verweigert', 'Der Borg-Benutzer konnte diesen Pfad nicht lesen'],
    missing: ['Nicht mehr vorhanden', 'Der Pfad war beim Lesen durch Borg nicht mehr vorhanden'],
    io: ['E/A-Fehler', 'Das Dateisystem meldete einen Ein-/Ausgabefehler'],
    error: ['Lesefehler', 'Borg meldete einen Datei-Zugriffs- oder Lesefehler'],
    other: ['Warnung', reason || 'Borg meldete einen weiteren Warnhinweis'],
    unknown: ['Ursache nicht ausgegeben', 'Borg meldete einen Warnungsstatus ohne konkrete Detailzeile'],
  };
  return labels[kind] || labels.other;
}

function renderWarningCauses(summary) {
  const box = $('#log-warning-causes');
  if (!summary || !summary.total_count) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const english = currentLanguage() === 'en';
  const total = Number(summary.total_count || 0);
  const unresolved = Boolean(summary.unresolved || Number(summary.unknown_count || 0));
  const intro = unresolved
    ? (english
      ? 'Borg saved the archive with warning status, but did not emit a specific warning detail:'
      : 'Borg hat das Archiv mit Warnungsstatus gespeichert, aber keine konkrete Warnungsdetailzeile ausgegeben:')
    : (english
      ? `Borg saved the archive, but detected ${total} concrete warning ${total === 1 ? 'cause' : 'causes'}:`
      : `Borg hat das Archiv gespeichert, aber ${total} konkrete Warnungsursache${total === 1 ? '' : 'n'} erkannt:`);
  const rows = (summary.items || []).map((item) => {
    const [label, fallback] = warningCauseText(item.kind, item.reason || '');
    const detail = item.kind === 'other' && item.reason ? item.reason : fallback;
    const subject = item.path
      ? `<code data-i18n-skip>${esc(item.path)}</code>`
      : `<span>${esc(detail)}</span>`;
    const detailRow = item.path ? `<small>${esc(detail)}</small>` : '';
    return `<li><span class="badge warning">${esc(label)}</span>${subject}${detailRow}</li>`;
  }).join('');
  const more = Number(summary.truncated_count || 0) > 0
    ? `<p class="warning-cause-more">${english ? `${summary.truncated_count} more warnings are available in the full live log.` : `${summary.truncated_count} weitere Warnungen stehen im vollständigen Live-Log.`}</p>`
    : '';
  box.innerHTML = `<strong>${english ? 'Warning causes' : 'Warnungsursachen'}</strong><p>${esc(intro)}</p><ul class="warning-cause-list">${rows}</ul>${more}`;
  box.classList.remove('hidden');
}

function backupWatchHtml(watch, english) {
  if (!watch) return '';
  const pick = (de, en) => english ? en : de;
  const age = watch.last_activity_seconds;
  const elapsed = age == null ? pick('noch kein Messwert', 'awaiting first reading')
    : pick(`vor ${age} s`, `${age} s ago`);
  let status = watch.enabled ? pick('aktiv', 'active') : pick('aus', 'off');
  if (watch.warning) status = watch.process_visible
    ? pick('Kein Fortschritt – Prozess wird geprüft', 'No progress – checking process')
    : pick('Kein Fortschritt – Prozessdaten fehlen', 'No progress – process data unavailable');
  const limit = watch.max_minutes ? `${watch.max_minutes} min` : pick('unbegrenzt', 'unlimited');
  return `<div class="backup-watch${watch.warning ? ' warning-text' : ''}" data-i18n-skip>
    <span>${pick('Letzte Aktivität', 'Last activity')} <b>${esc(elapsed)}</b></span>
    <span>${pick('Stillstandsüberwachung', 'Stall monitoring')} <b>${esc(status)}</b></span>
    <span>${pick('Zeitlimit', 'Runtime limit')} <b>${esc(limit)}</b></span></div>`;
}

function renderBackupProgress(run, active) {
  const box = $('#log-backup-progress');
  if (!box) return;
  if (run.action !== 'backup' || !active || run.status !== 'running') {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const english = String(currentLocale()).toLowerCase().startsWith('en');
  const watchHtml = backupWatchHtml(run.backup_watch, english);
  const progress = run.backup_progress;
  const activity = run.backup_item_activity || {};
  box.classList.remove('hidden');
  if (!progress) {
    box.innerHTML = `<div class="backup-progress-head"><strong>${english ? 'Live progress' : 'Live-Fortschritt'}</strong><span>${english ? 'Waiting for Borg progress data …' : 'Warte auf Borg-Fortschrittsdaten …'}</span></div><progress max="100"></progress>${watchHtml}`;
    return;
  }
  const files = Number(progress.files || 0);
  const totalFiles = progress.estimated_total_files == null ? null : Number(progress.estimated_total_files);
  const totalBytes = progress.estimated_total_bytes == null ? null : Number(progress.estimated_total_bytes);
  const percent = progress.estimated_percent == null ? null : Number(progress.estimated_percent);
  const eta = progress.estimated_eta_seconds == null ? null : Number(progress.estimated_eta_seconds);
  const baselineExceeded = Boolean(progress.estimate_baseline_exceeded);
  const fileBaselineExceeded = Boolean(progress.estimate_file_baseline_exceeded);
  const byteFallbackActive = Boolean(progress.estimate_byte_fallback_active);
  const assumedInterface = Number(progress.estimate_assumed_interface_gbps || 1);
  const assumedUtilization = Number(progress.estimate_assumed_utilization_percent || 80);
  const fileFactor = Number(progress.estimate_file_factor || 1);
  const filesLabel = totalFiles && totalFiles > 0
    ? `${files.toLocaleString(currentLocale())} / ~${totalFiles.toLocaleString(currentLocale())}`
    : files.toLocaleString(currentLocale());
  const originalLabel = totalBytes && totalBytes > 0
    ? `${formatBytes(progress.original_bytes)} / ~${formatBytes(totalBytes)}`
    : formatBytes(progress.original_bytes);
  const percentLabel = Number.isFinite(percent)
    ? `${percent.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} %`
    : (english ? 'running' : 'läuft');
  let etaLabel = totalBytes && totalBytes > 0
    ? (english ? 'not calculable' : 'nicht berechenbar')
    : (english ? 'no source baseline' : 'keine Quellenbasis');
  if (baselineExceeded) {
    etaLabel = english ? 'source baseline exceeded' : 'Quellenbasis überschritten';
  } else if (Number.isFinite(eta) && eta >= 0) {
    etaLabel = `${english ? 'approx.' : 'ca.'} ${formatDuration(eta)}`;
  }
  const etaTitle = byteFallbackActive
    ? (english
      ? `The stored file count has been exceeded; the estimate continues from the still-valid size baseline only. Assumption: ${assumedInterface.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} Gbit/s interface × ${assumedUtilization.toLocaleString(currentLocale(), {maximumFractionDigits: 0})}% usable throughput.`
      : `Die gespeicherte Dateianzahl wurde überschritten; die Schätzung läuft ausschließlich mit der weiterhin gültigen Größenbasis weiter. Annahme: ${assumedInterface.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} Gbit/s Interface × ${assumedUtilization.toLocaleString(currentLocale(), {maximumFractionDigits: 0})} % nutzbarer Durchsatz.`)
    : (english
      ? `Calculated from the frozen source baseline. Assumption: ${assumedInterface.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} Gbit/s interface × ${assumedUtilization.toLocaleString(currentLocale(), {maximumFractionDigits: 0})}% usable throughput${fileFactor > 1 ? `; file factor ×${fileFactor.toLocaleString(currentLocale(), {maximumFractionDigits: 2})}` : ''}.`
      : `Berechnet aus der beim Start eingefrorenen Quellenbasis. Annahme: ${assumedInterface.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} Gbit/s Interface × ${assumedUtilization.toLocaleString(currentLocale(), {maximumFractionDigits: 0})} % nutzbarer Durchsatz${fileFactor > 1 ? `; Dateifaktor ×${fileFactor.toLocaleString(currentLocale(), {maximumFractionDigits: 2})}` : ''}.`);
  const progressTag = Number.isFinite(percent)
    ? `<progress max="100" value="${Math.max(0, Math.min(100, percent))}"></progress>`
    : '<progress max="100"></progress>';
  const statusSpecs = [
    ['A', Number(activity.added || 0), english ? 'Added / not in files cache' : 'Neu / nicht im Files-Cache'],
    ['M', Number(activity.modified || 0), english ? 'Modified' : 'Geändert'],
    ['C', Number(activity.changed || 0), english ? 'Changed while reading' : 'Während Sicherung verändert'],
    ['E', Number(activity.error || 0), english ? 'Error' : 'Fehler'],
  ];
  const statusRow = statusSpecs.map(([status, count, label]) =>
    `<span class="backup-item-status status-${status.toLowerCase()}" title="${esc(label)}"><b>${status}</b><strong>${count.toLocaleString(currentLocale())}</strong><small>${esc(label)}</small></span>`
  ).join('');
  const lastStatus = activity.last_status && activity.last_path
    ? `<div class="backup-progress-path backup-progress-last-status"><span>${english ? 'Last A/M/C/E status' : 'Letzter A/M/C/E-Status'}</span><code data-i18n-skip title="${esc(activity.last_path)}"><b>${esc(activity.last_status)}</b> ${esc(activity.last_path)}</code></div>`
    : '';
  box.innerHTML = `
    <div class="backup-progress-head"><strong>${english ? 'Live progress' : 'Live-Fortschritt'}</strong><span>${esc(percentLabel)}</span></div>
    ${progressTag}
    ${watchHtml}
    <div class="backup-progress-grid">
      <div><span>${english ? 'Files processed' : 'Dateien verarbeitet'}</span><strong>${esc(filesLabel)}</strong></div>
      <div><span>${english ? 'Original' : 'Original'}</span><strong>${esc(originalLabel)}</strong></div>
      <div><span>${english ? 'Compressed' : 'Komprimiert'}</span><strong>${esc(formatBytes(progress.compressed_bytes))}</strong></div>
      <div><span>${english ? 'Deduplicated' : 'Dedupliziert'}</span><strong>${esc(formatBytes(progress.deduplicated_bytes))}</strong></div>
      <div class="backup-progress-eta"><span>${english ? 'Remaining estimate' : 'Restzeitschätzung'}</span><strong title="${esc(etaTitle)}">${esc(etaLabel)}</strong>${fileBaselineExceeded && !baselineExceeded ? `<small>${english ? 'size basis' : 'Größenbasis'}</small>` : ''}</div>
    </div>
    <div class="backup-item-statuses" aria-label="${english ? 'Borg item status counters' : 'Borg-Dateistatus-Zähler'}">${statusRow}</div>
    ${progress.current_source ? `<div class="backup-progress-path"><span>${english ? 'Current source' : 'Aktuelle Quelle'}</span><code data-i18n-skip title="${esc(progress.current_source)}">${esc(progress.current_source)}</code></div>` : ''}
    <div class="backup-progress-path"><span>${english ? 'Currently processing' : 'Aktuell verarbeitet'}</span><code data-i18n-skip title="${esc(progress.path || '')}">${esc(progress.path || '–')}</code></div>
    ${lastStatus}`;
}


function renderRestoreProgress(run, active) {
  const box = $('#log-backup-progress');
  if (!box) return;
  if (run.action !== 'restore') return;
  const english = String(currentLocale()).toLowerCase().startsWith('en');
  const progress = run.restore_progress;
  if (!progress) {
    if (!active) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="backup-progress-head"><strong>${english ? 'Restore progress' : 'Restore-Fortschritt'}</strong><span>${english ? 'Waiting for preparation …' : 'Warte auf Vorbereitung …'}</span></div><progress max="100"></progress>`;
    return;
  }
  box.classList.remove('hidden');
  const phase = String(progress.phase || 'preparing');
  const phaseLabels = english ? {
    preparing: 'Reading archive metadata …',
    restoring: 'Restoring files …',
    permissions: 'Applying directory permissions …',
    finished: 'Restore completed',
    failed: 'Restore failed',
    cancelled: 'Restore cancelled',
  } : {
    preparing: 'Archivmetadaten werden ausgewertet …',
    restoring: 'Dateien werden wiederhergestellt …',
    permissions: 'Verzeichnisrechte werden gesetzt …',
    finished: 'Wiederherstellung abgeschlossen',
    failed: 'Wiederherstellung fehlgeschlagen',
    cancelled: 'Wiederherstellung abgebrochen',
  };
  const processedBytes = Math.max(0, Number(progress.processed_bytes || 0));
  const totalBytes = Math.max(0, Number(progress.total_bytes || 0));
  const processedFiles = Math.max(0, Number(progress.processed_files || 0));
  const totalFiles = Math.max(0, Number(progress.total_files || 0));
  const remainingBytes = Math.max(0, totalBytes - processedBytes);
  const percent = progress.percent == null ? null : Number(progress.percent);
  const eta = progress.eta_seconds == null ? null : Number(progress.eta_seconds);
  const current = active && !document.hidden && phase === 'restoring' ? progress.current_bytes_per_second : null;
  const average = progress.average_bytes_per_second ?? progress.bytes_per_second;
  const rateHint = english
    ? 'Estimated from the Borg process on the destination over the last 10 seconds. Available while this dialog is visible on supported systems.'
    : 'Geschätzte Schreibrate des Borg-Prozesses am Ziel über die letzten 10 Sekunden. Auf unterstützten Systemen bei sichtbarem Dialog verfügbar.';
  const filesLabel = totalFiles > 0
    ? `${processedFiles.toLocaleString(currentLocale())} / ${totalFiles.toLocaleString(currentLocale())}`
    : processedFiles.toLocaleString(currentLocale());
  const sizeLabel = totalBytes > 0
    ? `${formatBytes(processedBytes)} / ${formatBytes(totalBytes)}`
    : formatBytes(processedBytes);
  const percentLabel = Number.isFinite(percent)
    ? `${percent.toLocaleString(currentLocale(), {maximumFractionDigits: 1})} %`
    : (phaseLabels[phase] || phase);
  const progressTag = Number.isFinite(percent)
    ? `<progress max="100" value="${Math.max(0, Math.min(100, percent))}"></progress>`
    : '<progress max="100"></progress>';
  const etaLabel = Number.isFinite(eta) && eta >= 0
    ? `${english ? 'approx.' : 'ca.'} ${formatDuration(eta)}`
    : (english ? 'not calculable yet' : 'noch nicht berechenbar');
  const rateLabel = (value) => Number.isFinite(value) && value >= 0 ? `${formatBytes(value)}/s` : '–';
  box.innerHTML = `
    <div class="backup-progress-head"><strong>${english ? 'Restore progress' : 'Restore-Fortschritt'}</strong><span>${esc(percentLabel)}</span></div>
    ${progressTag}
    <div class="backup-progress-grid restore-progress-grid">
      <div><span>${english ? 'Files / objects' : 'Dateien / Objekte'}</span><strong>${esc(filesLabel)}</strong></div>
      <div><span>${english ? 'Processed size' : 'Verarbeitete Größe'}</span><strong>${esc(sizeLabel)}</strong></div>
      <div><span>${english ? 'Remaining size' : 'Verbleibende Größe'}</span><strong>${totalBytes > 0 ? esc(formatBytes(remainingBytes)) : '–'}</strong></div>
      <div title="${esc(rateHint)}"><span>${english ? 'Current rate' : 'Aktuelle Rate'} (10 s)</span><strong data-restore-rate>${esc(rateLabel(current))}</strong></div>
      <div><span>${english ? 'Average rate' : 'Durchschnittliche Rate'}</span><strong>${esc(rateLabel(average > 0 ? average : null))}</strong></div>
      <div class="backup-progress-eta"><span>${english ? 'Remaining estimate' : 'Restzeitschätzung'}</span><strong>${esc(etaLabel)}</strong></div>
    </div>
    <div class="backup-progress-path"><span>${english ? 'Phase' : 'Phase'}</span><strong>${esc(phaseLabels[phase] || phase)}</strong></div>
    <div class="backup-progress-path"><span>${english ? 'Currently processing' : 'Aktuell verarbeitet'}</span><code data-i18n-skip title="${esc(progress.path || '')}">${esc(progress.path || '–')}</code></div>`;
}

function renderRunDialog(run, {appendLog = false} = {}) {
  $('#log-dialog').dataset.action = run.action;
  $('#log-dialog h2').textContent = `${run.job_name || 'Repository-Verwaltung'} · ${runActionLabel(run.action)}`;
  $('#log-content').classList.toggle('archive-diff-output', run.action === 'diff-archives');
  // An incremental response may intentionally contain no new file bytes. In
  // that case never fall back to the bounded SQLite preview, otherwise the
  // already displayed header would be appended again on every status poll.
  const rawReadable = appendLog
    ? String(run.log_output ?? '')
    : (run.log_output || `${run.output || ''}\n${run.error || ''}`);
  const readable = rawReadable.trim();
  const logContent = $('#log-content');
  if (appendLog && !run.log_reset) {
    if (rawReadable) {
      if (logContent.dataset.emptyPlaceholder === '1') logContent.textContent = '';
      logContent.dataset.emptyPlaceholder = '0';
      logContent.textContent += rawReadable;
    }
  } else {
    const prefix = run.log_truncated
      ? '… Live-Ansicht auf den neuesten Ausschnitt begrenzt …\n'
      : '';
    logContent.dataset.emptyPlaceholder = readable ? '0' : '1';
    logContent.textContent = prefix + (readable || 'Noch keine Ausgabe vorhanden …');
  }
  // Keep browser rendering bounded during very large --list runs. The complete
  // configured head/tail view is loaded once after the run has finished.
  const liveDomLimit = 768 * 1024;
  if (appendLog && logContent.textContent.length > liveDomLimit) {
    logContent.textContent = '… ältere Live-Ausgabe ausgeblendet …\n' + logContent.textContent.slice(-(liveDomLimit - 48));
  }
  $('#log-command').textContent = run.command_preview || 'Kein Befehl gespeichert.';
  $('#log-stdout').textContent = run.output || 'Keine Standardausgabe.';
  $('#log-stderr').textContent = run.error || 'Keine Fehler oder Warnungen erkannt.';
  const active = ['queued', 'running'].includes(run.status);
  const progressFiles = run.action === 'restore'
    ? run.restore_progress?.processed_files
    : run.backup_progress?.files;
  $('#log-live-state').textContent = active
    ? `Live · ${run.status}${progressFiles != null ? ' · ' + Number(progressFiles).toLocaleString(currentLocale()) + ' ' + (String(currentLocale()).toLowerCase().startsWith('en') ? 'files / objects' : 'Dateien / Objekte') : ''}`
    : `${run.status}${run.duration_seconds != null ? ' · ' + run.duration_seconds + ' s' : ''}`;
  renderBackupProgress(run, active);
  renderRestoreProgress(run, active);
  const trigger = run.trigger_type === 'schedule' ? `Zeitplan: ${esc(run.schedule_name || 'unbekannt')}` : 'Manuell';
  const isRestore = run.action === 'restore';
  const backupSize = [run.backup_original_size_bytes, run.backup_compressed_size_bytes, run.backup_deduplicated_size_bytes].some((value) => value != null)
    ? `Dedupliziert ${formatBytes(run.backup_deduplicated_size_bytes)} · Original ${formatBytes(run.backup_original_size_bytes)} · Komprimiert ${formatBytes(run.backup_compressed_size_bytes)}`
    : '–';
  const restoreProcessedBytes = run.restore_progress?.processed_bytes ?? run.restore_processed_size_bytes;
  const restoreTotalBytes = run.restore_progress?.total_bytes ?? run.restore_total_size_bytes;
  const restoreProcessedFiles = run.restore_progress?.processed_files ?? run.restore_processed_file_count;
  const restoreTotalFiles = run.restore_progress?.total_files ?? run.restore_total_file_count;
  const operationSize = isRestore
    ? (restoreTotalBytes != null && Number(restoreTotalBytes) > 0
      ? `${formatBytes(restoreProcessedBytes)} / ${formatBytes(restoreTotalBytes)}`
      : formatBytes(restoreProcessedBytes))
    : backupSize;
  const operationFiles = isRestore
    ? (restoreTotalFiles != null && Number(restoreTotalFiles) > 0
      ? `${Number(restoreProcessedFiles || 0).toLocaleString(currentLocale())} / ${Number(restoreTotalFiles).toLocaleString(currentLocale())}`
      : (restoreProcessedFiles == null ? '–' : Number(restoreProcessedFiles).toLocaleString(currentLocale())))
    : (run.backup_file_count == null ? '–' : Number(run.backup_file_count).toLocaleString(currentLocale()));
  const network = run.backup_network;
  const networkTraffic = network
    ? `↑ ${formatBytes(network.upload_bytes)} · ↓ ${formatBytes(network.download_bytes)}`
    : '–';
  const networkTitle = String(currentLocale()).toLowerCase().startsWith('en')
    ? 'Cumulative traffic on the client interface used for the repository route since this job started. Other traffic on the same interface is included.'
    : 'Kumulierter Verkehr des für die Repository-Route verwendeten Client-Interfaces seit Jobstart. Anderer Verkehr auf demselben Interface ist enthalten.';
  const networkHint = String(currentLocale()).toLowerCase().startsWith('en') ? 'since job start' : 'seit Jobstart';
  $('#log-summary').innerHTML = `<div><span>Status</span><strong class="status-text ${esc(run.status)}">${esc(runStatusLabel(run.status))}</strong></div><div><span>Gestartet</span><strong>${run.started_at ? esc(formatDate(run.started_at)) : 'wartet'}</strong></div><div><span>Dauer</span><strong>${esc(formatDuration(run.duration_seconds))}</strong></div><div><span>Lauf</span><strong>#${run.id}</strong></div><div><span>Ausführung</span><strong>${trigger}</strong></div><div><span>${isRestore ? 'Restore-Größe' : 'Backup-Größe'}</span><strong>${esc(operationSize)}</strong></div><div><span>${isRestore ? 'Dateien / Objekte' : 'Dateien'}</span><strong>${esc(operationFiles)}</strong></div><div class="run-network-summary" title="${esc(networkTitle)}"><span>Netzwerk</span><strong>${esc(networkTraffic)}</strong><small>${esc(networkHint)}</small></div>`;

  const clientNetworkChip = $('#client-network-live');
  if (clientNetworkChip) {
    const interfaces = active && Array.isArray(network?.interfaces) ? network.interfaces.slice(0, 3) : [];
    clientNetworkChip.classList.toggle('hidden', interfaces.length === 0);
    if (interfaces.length) {
      const clientTitle = String(currentLocale()).toLowerCase().startsWith('en') ? 'Client network' : 'Client-Netzwerk';
      const routeLabel = String(currentLocale()).toLowerCase().startsWith('en') ? 'repository route' : 'Repository-Route';
      const rows = interfaces.map((item) => {
        const identity = `${esc(item.interface || '–')}${item.ip_address && item.ip_address !== '-' ? ' · ' + esc(item.ip_address) : ''}`;
        const rates = `↑ ${esc(formatBitRate(item.upload_bits_per_second))} · ↓ ${esc(formatBitRate(item.download_bits_per_second))}`;
        return `<div class="client-network-row${item.route_selected ? ' route-selected' : ''}"><strong>${identity}</strong><small>${rates}${item.route_selected ? ' · ' + esc(routeLabel) : ''}</small></div>`;
      }).join('');
      clientNetworkChip.innerHTML = `<span>${esc(clientTitle)}</span><div class="client-network-lines">${rows}</div>`;
    } else {
      clientNetworkChip.innerHTML = '';
    }
  }

  const bbmNetwork = run.bbm_network;
  const bbmChip = $('#bbm-network-live');
  if (bbmChip) {
    bbmChip.classList.toggle('hidden', !active);
    const managerInterface = bbmNetwork?.interface || 'BBM';
    const managerRates = bbmNetwork
      ? `↑ ${formatBitRate(bbmNetwork.upload_bits_per_second)} · ↓ ${formatBitRate(bbmNetwork.download_bits_per_second)}`
      : '↑ – · ↓ –';
    bbmChip.innerHTML = `<span>BBM · ${esc(managerInterface)}</span><strong>${esc(managerRates)}</strong>`;
  }
  const stopLiveButton = $('#stop-live-run');
  if (stopLiveButton) {
    const canStop = active && state.currentUser?.role === 'admin';
    stopLiveButton.classList.toggle('is-visible', canStop);
    stopLiveButton.disabled = !canStop;
    stopLiveButton.dataset.runId = canStop ? String(run.id) : '';
    stopLiveButton.setAttribute('aria-hidden', canStop ? 'false' : 'true');
    stopLiveButton.tabIndex = canStop ? 0 : -1;
  }
  renderWarningCauses(run.warning_summary);
  const box = $('#log-diagnosis');
  box.classList.toggle('hidden', !run.diagnosis);
  box.innerHTML = run.diagnosis ? `<strong>${esc(run.diagnosis.title)}</strong><p>${esc(run.diagnosis.detail)}</p><p><b>Empfehlung:</b> ${esc(run.diagnosis.action)}</p>` : '';
  const version = $('#log-version-warning');
  const compatibility = run.borg_compatibility;
  version.className = `diagnosis-box ${compatibility && compatibility.level !== 'ok' ? compatibility.level : 'hidden'}`;
  version.innerHTML = compatibility && compatibility.level !== 'ok' ? `<strong>${esc(compatibility.title)} · Borg ${esc(compatibility.version || '?')}</strong><p>${esc(compatibility.message)}</p>` : '';
  if (active && $('#log-view-output').classList.contains('active')) $('#log-content').scrollTop = $('#log-content').scrollHeight;
  return active;
}

function showTextDialog(title, text) {
  clearTimeout(state.liveTimer);
  state.liveRunId = null;
  state.liveLogOffset = 0;
  state.liveLogSession += 1;
  state.liveLogRequestPending = false;
  $('#log-dialog h2').textContent = title;
  $('#log-live-state').textContent = '';
  $('#client-network-live')?.classList.add('hidden');
  $('#bbm-network-live')?.classList.add('hidden');
  $('#stop-live-run')?.classList.remove('is-visible');
  $('#stop-live-run')?.setAttribute('aria-hidden', 'true');
  if ($('#stop-live-run')) { $('#stop-live-run').disabled = true; $('#stop-live-run').tabIndex = -1; }
  $('#log-diagnosis').classList.add('hidden');
  $('#log-backup-progress').classList.add('hidden');
  $('#log-backup-progress').innerHTML = '';
  $('#log-warning-causes').classList.add('hidden');
  $('#log-warning-causes').innerHTML = '';
  $('#log-version-warning').classList.add('hidden');
  $('#log-summary').innerHTML = '';
  $('#log-content').textContent = text;
  $('#log-command').textContent = ''; $('#log-stdout').textContent = ''; $('#log-stderr').textContent = '';
  setLogTab('output');
  $('#log-dialog').showModal();
  document.body.classList.add('run-dialog-open');
}


async function showRun(id) {
  const runId = Number(id);
  const liveSession = state.liveLogSession + 1;
  state.liveLogSession = liveSession;
  state.liveRunId = runId;
  state.liveLogOffset = 0;
  state.liveLogRequestPending = true;
  try {
    let run = await api('/runs/' + runId + '?live=true&log_offset=0');
    if (state.liveRunId !== runId || state.liveLogSession !== liveSession) return;
    if (!activeRunStatus(run.status)) run = await api('/runs/' + runId);
    if (state.liveRunId !== runId || state.liveLogSession !== liveSession) return;
    renderRunDialog(run);
    if (run.log_offset != null) state.liveLogOffset = Number(run.log_offset);
    $('#log-dialog').showModal();
    document.body.classList.add('run-dialog-open');
    if (activeRunStatus(run.status)) {
      // Start polling after the opening request has released its pending flag.
      queueMicrotask(() => {
        if (state.liveLogSession === liveSession) watchRunCompletion(runId, {areas: ['dashboard', 'runs']});
      });
    }
  } catch (error) { toast(error.message, true); }
  finally {
    if (state.liveLogSession === liveSession) state.liveLogRequestPending = false;
  }
}

async function cancelExecution(id, explicitButton = null) {
  const release = markButtonBusy(actionButton(explicitButton), 'Abbruch läuft …');
  try {
    await api(`/runs/${id}/cancel`, {method: 'POST'});
    await refreshAreas(['dashboard', 'runs'], `Abbruch für #${id} wurde angefordert …`);
    watchRunCompletion(id, {areas: ['dashboard', 'runs', 'repositories', 'jobs']});
    toast('Abbruch angefordert');
  } catch (error) {
    setSyncState('Abbruchanforderung fehlgeschlagen', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function retryExecution(id) {
  const release = markButtonBusy(actionButton(), 'Wird gestartet …');
  try {
    const result = await api(`/runs/${id}/retry`, {method: 'POST'});
    await refreshAreas(['dashboard', 'runs'], `Wiederholung #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories', 'jobs'], refreshArchives: true});
    toast(`Wiederholung #${result.run_id} gestartet`);
    showRun(result.run_id);
  } catch (error) {
    setSyncState('Wiederholung konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function deleteExecution(id) {
  if (!confirm(`Ausführungsprotokoll #${id} wirklich löschen?`)) return;
  try { await api(`/runs/${id}`, {method: 'DELETE'}); toast(`Protokoll #${id} gelöscht`); await refreshAreas(['dashboard', 'runs', 'runStorage']); }
  catch (error) { toast(error.message, true); }
}

async function deleteSelectedExecutions() {
  if (state.currentUser?.role !== 'admin' || state.runDeletePending || !state.runSelection.size) return;
  const runIds = [...state.runSelection];
  const english = currentLanguage() === 'en';
  const prompt = english
    ? `Permanently delete the selected run logs (${runIds.length})?`
    : `Die ausgewählten Ausführungsprotokolle (${runIds.length}) endgültig löschen?`;
  if (!confirm(prompt)) return;
  state.runDeletePending = true;
  updateRunSelectionControls();
  try {
    const result = await api('/runs/delete-selected', {method: 'POST', body: JSON.stringify({run_ids: runIds})});
    const deletedIds = new Set(result.deleted_ids);
    state.runs = state.runs.filter((run) => !deletedIds.has(run.id));
    runIds.forEach((id) => state.runSelection.delete(id));
    renderRuns();
    const skipped = runIds.length - deletedIds.size;
    const count = deletedIds.size;
    const message = english
      ? `${count} run log${count === 1 ? '' : 's'} deleted`
      : `${count} Protokoll${count === 1 ? '' : 'e'} gelöscht`;
    const skippedMessage = english ? `${skipped} skipped` : `${skipped} übersprungen`;
    toast(skipped ? `${message} · ${skippedMessage}` : message, skipped > 0);
    await refreshAreas(['dashboard', 'runs', 'runStorage']);
  } catch (error) {
    toast(error.message, true);
  } finally {
    state.runDeletePending = false;
    updateRunSelectionControls();
  }
}

async function cleanupRunHistory(mode) {
  const all = mode === 'all_finished';
  if (all && !confirm('Alle Protokolle wirklich löschen? Dadurch werden alle abgeschlossenen Ausführungsprotokolle einschließlich der geschützten letzten Backup-Stände, alle Benachrichtigungszustellungen und die gespeicherten Quellenstatistiken der vorhandenen Jobs entfernt. Laufende oder wartende Ausführungen bleiben erhalten.')) return;
  try {
    const result = await api('/runs/cleanup', {method: 'POST', body: JSON.stringify({mode, vacuum: true})});
    const deliveries = Number(result.notification_deliveries_removed || 0);
    toast(`${result.removed} Ausführungsprotokoll(e) und ${deliveries} Benachrichtigungszustellung(en) gelöscht`);
    await refreshAreas(['dashboard', 'runs', 'runStorage', 'notifications']);
  } catch (error) { toast(error.message, true); }
}

let hostScanRevision = 0;

function clearPendingHostKey(message = 'Der Hostschlüssel muss vor dem Speichern bestätigt werden.') {
  hostScanRevision++;
  const form = $('#host-form');
  form.dataset.pendingHostKey = '';
  form.dataset.pendingFingerprint = '';
  $('#host-fingerprint').textContent = message;
  $('#host-fingerprint-box').classList.remove('pending', 'confirmed', 'error');
  $('#host-fingerprint-actions').classList.add('hidden');
}

function showPendingHostKey(hostKey, fingerprint) {
  const form = $('#host-form');
  form.dataset.pendingHostKey = hostKey;
  form.dataset.pendingFingerprint = fingerprint;
  $('#host-fingerprint').innerHTML = `<b>Gefunden: ${esc(fingerprint)}</b><span>Mit der Ausgabe des Clients vergleichen und anschließend bestätigen.</span>`;
  $('#host-fingerprint-box').classList.remove('confirmed', 'error');
  $('#host-fingerprint-box').classList.add('pending');
  $('#host-fingerprint-actions').classList.remove('hidden');
}

function acceptPendingHostKey() {
  const form = $('#host-form');
  const hostKey = form.dataset.pendingHostKey || '';
  const fingerprint = form.dataset.pendingFingerprint || '';
  if (!hostKey || !fingerprint) return;
  form.elements.host_key.value = hostKey;
  form.dataset.pendingHostKey = '';
  form.dataset.pendingFingerprint = '';
  $('#host-fingerprint').innerHTML = `<b>Bestätigt: ${esc(fingerprint)}</b><span>Der geprüfte Ed25519-Hostschlüssel wird beim Speichern übernommen.</span>`;
  $('#host-fingerprint-box').classList.remove('pending', 'error');
  $('#host-fingerprint-box').classList.add('confirmed');
  $('#host-fingerprint-actions').classList.add('hidden');
  toast('SSH-Fingerprint bestätigt');
}

function entityEditResetActiveForm() {
  const form = state.entityEditForm;
  if (!form) return;
  // A control named "id" shadows HTMLFormElement.id in browsers.
  if (form === $('#host-form')) resetHostForm();
  else if (form === $('#repo-form')) resetRepositoryForm();
  else if (form === $('#job-form')) resetJobForm();
}

function restoreEntityEditForm() {
  const form = state.entityEditForm;
  const placeholder = state.entityEditPlaceholder;
  if (form && placeholder?.parentNode) placeholder.parentNode.replaceChild(form, placeholder);
  form?.classList.remove('entity-edit-form-active');
  state.entityEditForm = null;
  state.entityEditPlaceholder = null;
}

function closeEntityEditDialog({reset = true, restoreScroll = true} = {}) {
  const dialog = $('#entity-edit-dialog');
  const scrollY = state.entityEditScrollY;
  if (reset) entityEditResetActiveForm();
  restoreEntityEditForm();
  if (dialog?.open) dialog.close();
  document.body.classList.remove('entity-edit-dialog-open');
  if (restoreScroll) requestAnimationFrame(() => {
    if (!state.entityEditForm) window.scrollTo({top: scrollY, behavior: 'auto'});
  });
}

function openEntityEditDialog(form, title) {
  if (!form) return;
  if (state.entityEditForm && state.entityEditForm !== form) closeEntityEditDialog();
  state.entityEditScrollY = window.scrollY;
  const placeholder = document.createElement('div');
  placeholder.className = 'entity-edit-form-placeholder';
  placeholder.style.height = `${Math.ceil(form.getBoundingClientRect().height)}px`;
  form.parentNode.insertBefore(placeholder, form);
  state.entityEditForm = form;
  state.entityEditPlaceholder = placeholder;
  form.classList.add('entity-edit-form-active');
  $('#entity-edit-dialog-title').textContent = title;
  $('#entity-edit-error').classList.add('hidden');
  $('#entity-edit-dialog-body').appendChild(form);
  const dialog = $('#entity-edit-dialog');
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('entity-edit-dialog-open');
  requestAnimationFrame(() => {
    if (state.entityEditForm === form) form.elements.name?.focus({preventScroll: true});
  });
}

function resetHostForm() {
  renderHostEndpoints();
  const form = $('#host-form'); form.reset(); form.elements.id.value = ''; form.elements.port.value = '22'; form.elements.enabled.checked = true; form.elements.host_key.value = '';
  $('#host-form-title').textContent = 'Gerät hinzufügen'; $('#host-submit').textContent = 'Gerät speichern'; $('#cancel-host-edit').classList.add('hidden');
  clearPendingHostKey();
}

function editHost(id) {
  const host = state.hosts.find((item) => item.id === id); if (!host) return;
  const form = $('#host-form');
  for (const name of ['id', 'name', 'address', 'username', 'port', 'host_key']) form.elements[name].value = host[name] ?? '';
  form.elements.enabled.checked = host.enabled;
  renderHostEndpoints(host.id);
  $('#host-form-title').textContent = 'Gerät bearbeiten'; $('#host-submit').textContent = 'Änderungen speichern'; $('#cancel-host-edit').classList.remove('hidden');
  clearPendingHostKey(host.host_key ? 'Gespeicherter Hostschlüssel wird beibehalten.' : 'SSH-Fingerprint muss geprüft werden.');
  $('#host-fingerprint-box').classList.toggle('confirmed', Boolean(host.host_key));
  openEntityEditDialog(form, currentLanguage() === 'en' ? 'Edit device' : 'Gerät bearbeiten');
}

function resetHostSshActionForm() {
  const form = $('#host-ssh-action-form');
  if (!form) return;
  form.reset();
  form.elements.id.value = '';
  form.elements.timeout_seconds.value = '300';
  form.elements.enabled.checked = true;
  $('#host-ssh-action-submit').textContent = 'SSH-Aktion speichern';
  $('#cancel-host-ssh-action-edit').classList.add('hidden');
  renderHosts();
}

function editHostSshAction(id) {
  const item = state.hostSshActions.find((entry) => entry.id === id);
  if (!item) return;
  goToView('hosts');
  const form = $('#host-ssh-action-form');
  for (const name of ['id', 'host_id', 'name', 'command', 'timeout_seconds']) form.elements[name].value = item[name] ?? '';
  form.elements.enabled.checked = Boolean(item.enabled);
  $('#host-ssh-action-submit').textContent = 'Änderungen speichern';
  $('#cancel-host-ssh-action-edit').classList.remove('hidden');
  form.scrollIntoView({behavior: 'smooth', block: 'center'});
}

async function runHostSshAction(id) {
  const item = state.hostSshActions.find((entry) => entry.id === id);
  const host = state.hosts.find((entry) => entry.id === item?.host_id);
  if (!item || !host) return;
  if (!confirm(`SSH-Aktion „${item.name}“ auf „${host.name}“ wirklich ausführen?\n\n${item.command}`)) return;
  try {
    const result = await api(`/host-ssh-actions/${id}/run`, {method: 'POST'});
    toast(`SSH-Aktion gestartet · Lauf #${result.run_id}`);
    await refreshAreas(['dashboard', 'runs'], 'SSH-Aktion wurde eingereiht …');
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories', 'jobs']});
    showRun(result.run_id);
  } catch (error) { toast(error.message, true); }
}

async function deleteHostSshAction(id) {
  const item = state.hostSshActions.find((entry) => entry.id === id);
  if (!item || !confirm(`SSH-Aktion „${item.name}“ wirklich löschen?`)) return;
  try {
    await api(`/host-ssh-actions/${id}`, {method: 'DELETE'});
    if (String($('#host-ssh-action-form').elements.id.value) === String(id)) resetHostSshActionForm();
    await refreshAreas(['sshActions'], 'SSH-Aktionen werden aktualisiert …');
    toast('SSH-Aktion gelöscht');
  } catch (error) { toast(error.message, true); }
}

function deviceRouteOptions(repo, hostId) {
  const selected = repo.external_ssh_endpoints?.[hostId];
  const standard = currentLanguage() === 'en' ? 'Default' : 'Standard';
  const address = sshDisplayAddress(repo.location);
  return `<option value="">${standard}${address ? ' · ' + esc(address) : ''}</option>` +
    repo.external_ssh_addresses.map((entry) =>
      `<option value="${esc(entry)}" ${selected === entry ? 'selected' : ''}>${esc(entry)}</option>`
    ).join('');
}

function sshDisplayAddress(location, endpoint = '') {
  try {
    const standard = /^ssh:\/\//i.test(location) ? new URL(location) : null;
    const host = standard?.hostname || location.match(/^[^/@:]+@([^/:]+):/)?.[1];
    if (!host) return '';
    const override = endpoint ? new URL('ssh://' + endpoint) : null;
    return (override?.hostname || host) + ':' + (override?.port || standard?.port || '22');
  } catch {
    return '';
  }
}

function renderHostEndpoints(hostId = '') {
  const box = $('#host-device-routes');
  const repos = state.repos.filter((repo) => !repo.managed && repo.external_ssh_addresses?.length);
  box.classList.toggle('hidden', !repos.length);
  $('#host-device-fields').innerHTML = repos.map((repo) =>
    `<label>${esc(repo.name)}<select name="repo_endpoint_${repo.id}">${deviceRouteOptions(repo, hostId)}</select></label>`
  ).join('');
  box.open = repos.some((repo) => repo.external_ssh_endpoints?.[hostId]);
}

function renderJobEndpoint() {
  const fields = $('#job-form').elements;
  const repo = state.repos.find((item) => item.id === +fields.repository_id.value);
  const select = fields.external_ssh_endpoint;
  select.disabled = !fields.host_id.value || repo?.managed || !repo?.external_ssh_addresses?.length;
  $('#job-device-route').classList.toggle('hidden', select.disabled);
  select.innerHTML = select.disabled ? '' : deviceRouteOptions(repo, fields.host_id.value);
}

// Only submit explicit changes. An unrelated edit in a stale form must not
// undo a route saved via another job for the same device.
function routeChange(select) {
  if (select.disabled) return undefined;
  const original = [...select.options].find((option) => option.defaultSelected)?.value || '';
  return original === select.value ? undefined : (select.value || null);
}

function showDeviceAssignments(repo) {
  const list = $('#repo-device-assignments');
  const assignments = Object.entries(repo?.external_ssh_endpoints || {});
  list.classList.toggle('hidden', !assignments.length);
  list.innerHTML = assignments.map(([id, address]) => {
    const host = state.hosts.find((item) => item.id === +id);
    return `<div>${esc(host?.name || '#' + id)} → <code>${esc(address)}</code></div>`;
  }).join('');
}

function resetRepositoryForm() {
  const form = $('#repo-form'); form.reset(); form.elements.id.value = ''; form.elements.import_directory.value = '';
  form.elements.managed.options[0].textContent = 'Verwaltet – neues Repository im eingebundenen Speicher';
  form.elements.managed.disabled = false; form.elements.encryption_mode.disabled = false; form.elements.generate_external_ssh_key.checked = true; form.elements.scan_external_host_key.checked = true; form.elements.external_ssh_private_key.value = ''; form.elements.external_known_hosts.value = '';
  form.elements.storage_guard_mode.value = 'inherit'; form.elements.storage_guard_threshold_percent.value = ''; form.dataset.lastManagedMode = 'true';
  form.elements.borg_server_version.querySelector('option[value=""]').hidden = true;
  $('#repo-form-title').textContent = 'Repository hinzufügen'; $('#cancel-repo-edit').classList.add('hidden');
  $('#repo-manager-key-info').classList.add('hidden'); $('#repo-manager-key-info').innerHTML = '';
  clearRepositoryStatus();
  showDeviceAssignments(null);
  toggleRepositoryMode();
}

function editRepository(id) {
  const repo = state.repos.find((item) => item.id === id); if (!repo) return;
  const form = $('#repo-form');
  form.elements.id.value = repo.id; form.elements.import_directory.value = ''; form.elements.name.value = repo.name;
  form.elements.managed.value = String(repo.managed); form.elements.location.value = repo.managed ? '' : repo.location;
  form.elements.backup_ssh_endpoint.value = repo.backup_ssh_endpoint || '';
  form.elements.restore_ssh_endpoint.value = repo.restore_ssh_endpoint || '';
  form.elements.external_ssh_addresses.value = (repo.external_ssh_addresses || []).join('\n');
  showDeviceAssignments(repo);
  const serverVersion = form.elements.borg_server_version;
  const customBorgPath = !repo.managed && repo.borg_server_version === null;
  serverVersion.querySelector('option[value=""]').hidden = !customBorgPath;
  serverVersion.value = customBorgPath ? '' : (repo.borg_server_version ?? 'default');
  form.elements.encryption_mode.value = repo.encryption_mode; form.elements.passphrase.value = ''; form.elements.keyfile.value = ''; form.elements.external_ssh_private_key.value = ''; form.elements.external_known_hosts.value = '';
  form.elements.convert_to_external.checked = false;
  form.elements.generate_external_ssh_key.checked = repo.managed;
  form.elements.scan_external_host_key.checked = repo.managed;
  form.elements.storage_guard_mode.value = repo.storage_guard_enabled == null ? 'inherit' : (repo.storage_guard_enabled ? 'enabled' : 'disabled');
  form.elements.storage_guard_threshold_percent.value = repo.storage_guard_threshold_percent ?? '';
  form.elements.managed.options[0].textContent = 'Verwaltet';
  form.elements.managed.disabled = !repo.managed;
  form.elements.encryption_mode.disabled = repo.repository_present || repo.initialized;
  const keyInfo = $('#repo-manager-key-info');
  if (!repo.managed && repo.external_ssh_public_key) {
    keyInfo.classList.remove('hidden');
    keyInfo.innerHTML = `<b>Öffentlicher Manager-Schlüssel</b><code>${esc(repo.external_ssh_public_key)}</code><small>SSH-Hostkey: ${esc(repo.external_host_fingerprint || 'gespeichert')}</small><small>Privater Schlüssel: verschlüsselt in /data/security/security.db · Schutzschlüssel: /data/security/master.key</small><button type="button" class="secondary" ${bbmAction('copyRepositoryPublicKey', repo.id)}>Public Key kopieren</button>`;
  } else { keyInfo.classList.add('hidden'); keyInfo.innerHTML = ''; }
  $('#repo-form-title').textContent = 'Repository bearbeiten'; $('#repo-submit').textContent = 'Änderungen speichern'; $('#cancel-repo-edit').classList.remove('hidden');
  toggleRepositoryMode();
  openEntityEditDialog(form, currentLanguage() === 'en' ? 'Edit repository' : 'Repository bearbeiten');
}

function prepareRepositoryImport(directoryName, suggestedName) {
  resetRepositoryForm();
  goToView('repositories');
  const form = $('#repo-form');
  form.elements.import_directory.value = directoryName;
  form.elements.name.value = suggestedName || directoryName;
  form.elements.managed.value = 'true'; form.elements.managed.disabled = true;
  $('#repo-form-title').textContent = 'Vorhandenes Repository einbinden'; $('#repo-submit').textContent = 'Repository prüfen und einbinden'; $('#cancel-repo-edit').classList.remove('hidden');
  toggleRepositoryMode(); form.scrollIntoView({behavior: 'smooth', block: 'start'});
}

async function discoverRepositories() {
  const revision = viewRevision;
  const box = $('#repository-discovery-list');
  box.innerHTML = '<div class="empty">Repository-Verzeichnis wird durchsucht …</div>';
  try {
    const candidates = await api('/repositories/discover');
    if (revision !== viewRevision) return;
    box.innerHTML = candidates.length ? candidates.map((item) => `<div class="entity"><div><h3>${esc(item.directory_name)}</h3><p>${esc(item.path)}</p><p>${item.repository_id ? 'Repository-ID: ' + esc(item.repository_id) : 'Borg-Konfiguration erkannt'}</p></div><div class="actions"><button data-import-directory="${esc(item.directory_name)}" data-import-name="${esc(item.suggested_name)}">Einbinden</button></div></div>`).join('') : '<div class="empty">Keine noch nicht registrierten Borg-Repositories gefunden.</div>';
    $$('[data-import-directory]').forEach((button) => button.onclick = () => prepareRepositoryImport(button.dataset.importDirectory, button.dataset.importName));
  } catch (error) { if (revision === viewRevision) box.innerHTML = `<div class="empty error">${esc(error.message)}</div>`; }
}

function repositoryBrowserSuggestedName(path) {
  const name = String(path || '').split('/').filter(Boolean).pop() || 'Repository';
  return name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

async function browseRepositoryDirectories(path = '') {
  const revision = viewRevision;
  const panel = $('#repository-folder-browser');
  const list = $('#repository-browser-list');
  panel.classList.remove('hidden');
  list.innerHTML = '<div class="empty">Verzeichnisinhalt wird geladen …</div>';
  try {
    const data = await api(`/repositories/browse?path=${encodeURIComponent(path)}`);
    if (revision !== viewRevision) return;
    state.repositoryBrowserPath = data.path || '';
    $('#repository-browser-path').textContent = `/repositories${data.path ? '/' + data.path : ''}`;
    const up = $('#repository-browser-up');
    up.disabled = data.parent == null;
    up.dataset.parent = data.parent ?? '';
    const selectCurrent = $('#repository-browser-select-current');
    selectCurrent.classList.toggle('hidden', !data.current_selectable);
    selectCurrent.dataset.repositoryBrowserSelect = data.current_selectable ? data.path : '';
    selectCurrent.onclick = data.current_selectable ? () => {
      prepareRepositoryImport(data.path, repositoryBrowserSuggestedName(data.path));
      panel.classList.add('hidden');
    } : null;
    list.innerHTML = data.entries.length ? data.entries.map((item) => {
      const type = translateMessage(item.type === 'directory' ? (item.is_repository ? 'Borg-Repository' : 'Ordner') : (item.type === 'symlink' ? 'Symbolischer Link' : 'Datei'));
      const meta = `${type}${item.modified_at ? ' · ' + formatDate(item.modified_at) : ''}${item.size != null ? ' · ' + formatBytes(item.size) : ''}`;
      const open = item.is_directory ? `<button class="secondary" data-repository-browser-open="${esc(item.path)}">Öffnen</button>` : '';
      const select = item.selectable ? `<button data-repository-browser-select="${esc(item.path)}">Repository auswählen</button>` : '';
      return `<div class="repository-browser-entry"><div><b>${item.is_directory ? '📁' : '📄'} ${esc(item.name)}</b><small>${esc(meta)}</small></div><div class="actions">${open}${select}</div></div>`;
    }).join('') : '<div class="empty">Dieses Verzeichnis ist leer.</div>';
    if (data.truncated) list.insertAdjacentHTML('beforeend', '<div class="notice warning">Es werden maximal 500 Einträge angezeigt.</div>');
    $$('[data-repository-browser-open]').forEach((button) => button.onclick = () => browseRepositoryDirectories(button.dataset.repositoryBrowserOpen));
    $$('[data-repository-browser-select]').forEach((button) => button.onclick = () => {
      const selected = button.dataset.repositoryBrowserSelect;
      prepareRepositoryImport(selected, repositoryBrowserSuggestedName(selected));
      panel.classList.add('hidden');
    });
  } catch (error) { if (revision === viewRevision) list.innerHTML = `<div class="empty error">${esc(error.message)}</div>`; }
}

function toggleRepositoryMode() {
  const form = $('#repo-form');
  const managed = form.elements.managed.value === 'true';
  const existingRepository = state.repos.find((item) => String(item.id) === String(form.elements.id.value));
  const converting = Boolean(existingRepository?.managed && !managed);
  if (existingRepository?.managed) {
    form.elements.encryption_mode.disabled = converting || existingRepository.repository_present || existingRepository.initialized;
    if (converting) form.elements.encryption_mode.value = existingRepository.encryption_mode;
  }
  const mode = form.elements.encryption_mode.value;
  const unencrypted = mode === 'none';
  const editing = Boolean(form.elements.id.value);
  const importing = Boolean(form.elements.import_directory.value);
  $('#repo-external-fields').classList.toggle('hidden', managed);
  form.elements.external_ssh_addresses.disabled = managed;
  $('#repo-restore-ssh-fields').classList.toggle('hidden', !managed);
  form.elements.backup_ssh_endpoint.disabled = !managed;
  form.elements.restore_ssh_endpoint.disabled = !managed;
  $('#repo-storage-guard-fields').classList.remove('hidden');
  $('#repo-storage-guard-help').classList.remove('hidden');
  form.elements.storage_guard_mode.disabled = false;
  form.elements.storage_guard_threshold_percent.disabled = false;
  const guardDefaultOption = form.elements.storage_guard_mode.querySelector('option[value="inherit"]');
  if (guardDefaultOption) guardDefaultOption.textContent = managed ? 'Globale Einstellung übernehmen' : 'Externer Standard: deaktiviert';
  const previousManagedMode = form.dataset.lastManagedMode;
  if (!editing && previousManagedMode && previousManagedMode !== String(managed)) {
    if (!managed && form.elements.storage_guard_mode.value === 'inherit') form.elements.storage_guard_mode.value = 'disabled';
    else if (managed && form.elements.storage_guard_mode.value === 'disabled') form.elements.storage_guard_mode.value = 'inherit';
  }
  form.dataset.lastManagedMode = String(managed);
  $('#repo-passphrase-field').classList.toggle('hidden', unencrypted);
  $('#repo-conversion').classList.toggle('hidden', !converting);
  form.elements.convert_to_external.disabled = !converting;
  form.elements.convert_to_external.required = converting;
  if (!converting) form.elements.convert_to_external.checked = false;
  const needsKeyfile = mode.startsWith('keyfile') && (importing || !managed) && !(editing && existingRepository?.has_keyfile);
  $('#repo-keyfile-field').classList.toggle('hidden', !mode.startsWith('keyfile') || (editing && existingRepository?.has_keyfile));
  form.elements.location.required = !managed;
  form.elements.borg_server_version.disabled = managed;
  form.elements.external_ssh_private_key.disabled = managed || form.elements.generate_external_ssh_key.checked;
  form.elements.external_known_hosts.disabled = managed || form.elements.scan_external_host_key.checked;
  form.elements.passphrase.required = importing ? !unencrypted : managed && !unencrypted && !editing;
  form.elements.keyfile.required = needsKeyfile;
  form.elements.passphrase.disabled = unencrypted;
  if (unencrypted) form.elements.passphrase.value = '';
  if (importing) {
    $('#repo-form-title').textContent = 'Vorhandenes lokales Repository einbinden';
    $('#repo-submit').textContent = 'Repository prüfen und einbinden';
  } else if (editing) {
    $('#repo-form-title').textContent = 'Repository bearbeiten';
    $('#repo-submit').textContent = 'Änderungen speichern';
  } else if (managed) {
    $('#repo-form-title').textContent = 'Verwaltetes Repository erstellen';
    $('#repo-submit').textContent = 'Repository erstellen';
  } else {
    $('#repo-form-title').textContent = 'Vorhandenes externes Repository hinzufügen';
    $('#repo-submit').textContent = 'Repository hinzufügen';
  }
  const help = {
    none: 'Keine Verschlüsselung und keine Authentifizierung. Nur verwenden, wenn dies ausdrücklich gewünscht ist.',
    authenticated: 'Daten bleiben lesbar, Manipulationen werden mit SHA-256 erkannt.',
    'authenticated-blake2': 'Daten bleiben lesbar, Manipulationen werden mit BLAKE2b erkannt.',
    repokey: 'Verschlüsselter Schlüssel liegt im Repository; kompatibel mit älteren Borg-Versionen.',
    'repokey-blake2': 'Verschlüsselter Schlüssel liegt im Repository; BLAKE2b ist auf vielen Systemen schneller.',
    keyfile: 'Separater Schlüssel. Beim Import muss der vorhandene Borg-Keyfile-Inhalt angegeben werden.',
    'keyfile-blake2': 'Separater BLAKE2b-Schlüssel. Beim Import muss der vorhandene Borg-Keyfile-Inhalt angegeben werden.',
  };
  $('#encryption-help').textContent = (importing ? 'Bestehendes Repository: ' : '') + (help[mode] || '');
}

function applyBackupLimits(form, options = {}) {
  const fields = form.elements;
  fields.stall_monitor.checked = options.stall_monitor !== false;
  fields.stall_warn_minutes.value = options.stall_warn_minutes ?? 30;
  fields.stall_abort_minutes.value = options.stall_abort_minutes ?? 60;
  fields.max_runtime_minutes.value = options.max_runtime_minutes ?? 0;
  syncBackupLimits(form);
}

function syncBackupLimits(form) {
  const fields = form.elements;
  const enabled = fields.stall_monitor.checked;
  if (!enabled && (!fields.stall_warn_minutes.validity.valid || !fields.stall_abort_minutes.validity.valid)) {
    // Switching off during an incomplete edit must not submit invalid thresholds.
    fields.stall_warn_minutes.value = 30;
    fields.stall_abort_minutes.value = 60;
  }
  fields.stall_warn_minutes.readOnly = fields.stall_abort_minutes.readOnly = !enabled;
  fields.stall_abort_minutes.min = Math.max(2, Number(fields.stall_warn_minutes.value) + 1);
}

function resetJobForm() {
  dirtyViews.delete('jobs');
  const form = $('#job-form'); form.reset(); form.elements.id.value = ''; form.elements.enabled.checked = true;
  form.elements.one_file_system.checked = true; form.elements.exclude_caches.checked = true; form.elements.exclude_nodump.checked = true; form.elements.numeric_ids.checked = false; form.elements.list_files.checked = false;
  applyBackupLimits(form);
  form.elements.files_cache.value = 'ctime,size,inode'; form.elements.checkpoint_interval.value = 1800;
  form.elements.manual_prune_after_backup.checked = false; form.elements.manual_compact_after_prune.checked = false;
  $('#archive-prefix-hint').textContent = 'Automatisches Präfix wird nach dem Speichern erzeugt.';
  $('#job-form-title').textContent = 'Backup-Job erstellen'; $('#job-submit').textContent = 'Job speichern'; $('#cancel-job-edit').classList.add('hidden');
  toggleCompressionMode(); syncManualMaintenanceOptions(); renderJobEndpoint();
}

function editJob(id) {
  const job = state.jobs.find((item) => item.id === id); if (!job) return;
  const form = $('#job-form'); const options = job.create_options || {};
  form.elements.id.value = job.id; form.elements.name.value = job.name; form.elements.host_id.value = job.host_id; form.elements.repository_id.value = job.repository_id;
  form.elements.source_paths.value = job.source_paths.join('\n'); form.elements.exclude_patterns.value = job.exclude_patterns.join('\n');
  form.elements.archive_template.value = job.archive_template;
  const preset = [...form.elements.compression.options].some((option) => option.value === job.compression);
  form.elements.compression.value = preset ? job.compression : 'custom'; form.elements.compression_custom.value = preset ? '' : job.compression;
  for (const key of ['last', 'hourly', 'daily', 'weekly', 'monthly', 'yearly']) form.elements[key].value = job.prune_options[key] ?? 0;
  for (const key of ['one_file_system', 'exclude_caches', 'exclude_nodump', 'numeric_ids']) form.elements[key].checked = Boolean(options[key]);
  form.elements.list_files.checked = options.list_files !== false;
  applyBackupLimits(form, options);
  form.elements.files_cache.value = options.files_cache || 'ctime,size,inode'; form.elements.checkpoint_interval.value = options.checkpoint_interval || 1800; form.elements.enabled.checked = job.enabled;
  form.elements.manual_prune_after_backup.checked = Boolean(job.manual_prune_after_backup); form.elements.manual_compact_after_prune.checked = Boolean(job.manual_compact_after_prune);
  $('#archive-prefix-hint').textContent = 'Effektiver Archivname: ' + job.archive_prefix + job.archive_template;
  $('#job-form-title').textContent = 'Backup-Job bearbeiten'; $('#job-submit').textContent = 'Änderungen speichern'; $('#cancel-job-edit').classList.remove('hidden');
  toggleCompressionMode(); syncManualMaintenanceOptions(); renderJobEndpoint();
  openEntityEditDialog(form, currentLanguage() === 'en' ? 'Edit backup job' : 'Backup-Job bearbeiten');
}

function bindForm(selector, handler, impacts) {
  $(selector).addEventListener('submit', async (event) => {
    event.preventDefault();
    const editor = state.entityEditForm === event.target ? state.entityEditPlaceholder : null;
    const revision = viewRevision;
    const staleEditor = () => revision !== viewRevision || (editor && state.entityEditPlaceholder !== editor);
    if (editor) $('#entity-edit-error').classList.add('hidden');
    if (selector === '#host-form' && !event.target.elements.host_key.value) {
      const pending = Boolean(event.target.dataset.pendingHostKey);
      if (!pending && !$('#scan-host-key').disabled) $('#host-fingerprint').textContent = 'SSH-Fingerprint zuerst prüfen';
      $('#host-fingerprint-box').classList.add('error');
      $(pending ? '#accept-host-key' : '#scan-host-key').focus({preventScroll: true});
      $('#host-fingerprint-box').scrollIntoView({block: 'center'});
      return;
    }
    const release = markButtonBusy(event.submitter, 'Wird gespeichert …');
    let busyReleased = false;
    setSyncState('Änderungen werden gespeichert …', 'pending', true);
    try {
      await handler(new FormData(event.target));
      release();
      busyReleased = true;
      if (staleEditor()) {
        await refreshAreas(impacts, 'Gespeicherte Änderungen werden angezeigt …');
        return;
      }
      dirtyViews.delete(hashView());
      const modalEdit = state.entityEditForm === event.target;
      if (modalEdit) closeEntityEditDialog({reset: false});
      if (selector === '#host-form') resetHostForm();
      else if (selector === '#host-ssh-action-form') resetHostSshActionForm();
      else if (selector === '#job-form') resetJobForm();
      else if (selector === '#repo-form') resetRepositoryForm();
      else event.target.reset();
      await refreshAreas(impacts, 'Gespeicherte Änderungen werden angezeigt …');
      toast('Gespeichert');
    } catch (error) {
      setSyncState('Speichern fehlgeschlagen', 'error');
      if (staleEditor()) return;
      if (state.entityEditForm === event.target) {
        const warning = $('#entity-edit-error');
        warning.textContent = error.message;
        warning.classList.remove('hidden');
        warning.focus();
      } else toast(error.message, true);
    } finally { if (!busyReleased) release(); }
  });
}

bindForm('#host-form', (form) => {
  const id = form.get('id');
  const routes = {};
  for (const select of $$('#host-device-fields select')) {
    const changed = routeChange(select);
    if (changed !== undefined) routes[select.name.slice('repo_endpoint_'.length)] = changed;
  }
  return api(id ? `/hosts/${id}` : '/hosts', {method: id ? 'PUT' : 'POST', body: JSON.stringify({name: form.get('name'), address: form.get('address'), username: form.get('username'), port: +form.get('port'), enabled: form.get('enabled') === 'on', host_key: form.get('host_key'), repository_ssh_endpoints: routes})});
}, ['dashboard', 'hosts', 'jobs', 'repositories']);

bindForm('#host-ssh-action-form', (form) => {
  const id = form.get('id');
  return api(id ? `/host-ssh-actions/${id}` : '/host-ssh-actions', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify({
      host_id: +form.get('host_id'), name: form.get('name'), command: form.get('command'),
      timeout_seconds: +form.get('timeout_seconds') || 300, enabled: form.get('enabled') === 'on',
    }),
  });
}, ['sshActions']);

bindForm('#repo-form', (form) => {
  const id = form.get('id');
  const importDirectory = form.get('import_directory');
  const existing = state.repos.find((item) => String(item.id) === String(id));
  const managed = existing && !existing.managed ? false : $('#repo-form').elements.managed.value === 'true';
  const encryption = existing && $('#repo-form').elements.encryption_mode.disabled ? existing.encryption_mode : form.get('encryption_mode');
  const guardMode = form.get('storage_guard_mode');
  const guardEnabled = guardMode === 'inherit' ? null : guardMode === 'enabled';
  const guardThreshold = form.get('storage_guard_threshold_percent') ? +form.get('storage_guard_threshold_percent') : null;
  const fields = {
    name: form.get('name'), enabled: existing ? Boolean(existing.enabled) : true,
    encryption_mode: encryption, passphrase: form.get('passphrase') || null, keyfile: form.get('keyfile') || null,
    backup_ssh_endpoint: managed || importDirectory ? (form.get('backup_ssh_endpoint')?.trim() || null) : undefined,
    restore_ssh_endpoint: managed || importDirectory ? (form.get('restore_ssh_endpoint')?.trim() || null) : undefined,
    storage_guard_enabled: guardEnabled, storage_guard_threshold_percent: guardThreshold,
  };
  if (importDirectory) return api('/repositories/import', {method: 'POST', body: JSON.stringify({...fields, directory_name: importDirectory})});
  return api(id ? `/repositories/${id}` : '/repositories', {method: id ? 'PUT' : 'POST', body: JSON.stringify({
    ...fields, managed, location: managed ? null : form.get('location'), passphrase_env: null,
    external_ssh_addresses: managed ? undefined : lines(form.get('external_ssh_addresses')),
    convert_to_external: existing?.managed && !managed ? form.has('convert_to_external') : undefined,
    external_ssh_private_key: managed ? null : (form.get('external_ssh_private_key') || null),
    external_known_hosts: managed ? null : (form.get('external_known_hosts') || null),
    generate_external_ssh_key: !managed && form.get('generate_external_ssh_key') === 'on',
    scan_external_host_key: !managed && form.get('scan_external_host_key') === 'on',
    borg_server_version: managed ? undefined : (form.get('borg_server_version') || undefined),
  })});
}, ['dashboard', 'repositories', 'jobs', 'hosts', 'schedules']);

$('#job-form').elements.host_id.addEventListener('change', renderJobEndpoint);
$('#job-form').elements.repository_id.addEventListener('change', renderJobEndpoint);
bindForm('#job-form', (form) => {
  const compression = form.get('compression') === 'custom' ? form.get('compression_custom').trim() : form.get('compression');
  if (!compression) throw new Error('Kompressionsspezifikation fehlt');
  const id = form.get('id');
  const createOptions = {one_file_system: form.get('one_file_system') === 'on', exclude_caches: form.get('exclude_caches') === 'on', exclude_nodump: form.get('exclude_nodump') === 'on', numeric_ids: form.get('numeric_ids') === 'on', list_files: form.get('list_files') === 'on', files_cache: form.get('files_cache'), checkpoint_interval: +form.get('checkpoint_interval'),
    stall_monitor: form.has('stall_monitor'),
    stall_warn_minutes: +(form.get('stall_warn_minutes') ?? 30),
    stall_abort_minutes: +(form.get('stall_abort_minutes') ?? 60),
    max_runtime_minutes: +form.get('max_runtime_minutes')};
  return api(id ? `/jobs/${id}` : '/jobs', {method: id ? 'PUT' : 'POST', body: JSON.stringify({name: form.get('name'), host_id: +form.get('host_id'), repository_id: +form.get('repository_id'), external_ssh_endpoint: routeChange($('#job-form').elements.external_ssh_endpoint), source_paths: lines(form.get('source_paths')), exclude_patterns: lines(form.get('exclude_patterns')), archive_template: form.get('archive_template'), compression, prune_options: Object.fromEntries(['last', 'hourly', 'daily', 'weekly', 'monthly', 'yearly'].map((key) => [key, +form.get(key)]).filter(([, value]) => value > 0)), create_options: createOptions, manual_prune_after_backup: form.get('manual_prune_after_backup') === 'on', manual_compact_after_prune: form.get('manual_compact_after_prune') === 'on', enabled: form.get('enabled') === 'on'})});
}, ['dashboard', 'jobs', 'hosts', 'repositories', 'schedules']);


$('#schedule-form').onsubmit = async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, 'Wird gespeichert …');
  setSyncState('Zeitplan wird gespeichert …', 'pending', true);
  const form = event.target;
  const revision = viewRevision;
  try {
    const expressions = buildScheduleExpressions();
    if (!expressions.length) throw new Error('Mindestens eine Ausführungszeit festlegen');
    const payload = {
      name: form.elements.name.value.trim(),
      expressions: expressions.join(';'),
      ...scheduleTargets(form),
      parallel_limit: Number(form.elements.parallel_limit.value) || 0,
      enabled: form.elements.enabled.checked,
    };
    const id = form.elements.id.value;
    await api(id ? `/schedules/${id}` : '/schedules', {method: id ? 'PUT' : 'POST', body: JSON.stringify(payload)});
    if (revision === viewRevision && form.elements.id.value === id) {
      toast(id ? 'Zeitplan aktualisiert' : 'Zeitplan erstellt');
      resetScheduleForm();
    }
    await refreshAreas(['dashboard', 'schedules', 'jobs']);
  } catch (error) { setSyncState('Zeitplan konnte nicht gespeichert werden', 'error'); toast(error.message, true); }
  finally { release(); }
};

$('#user-form').onsubmit = async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, 'Wird gespeichert …');
  const revision = viewRevision;
  setSyncState('Benutzer wird gespeichert …', 'pending', true);
  const form = new FormData(event.target); const id = form.get('id');
  try {
    if (id) {
      const existing = state.users.find((item) => item.id === +id);
      await api(`/users/${id}`, {method: 'PUT', body: JSON.stringify({
        username: form.get('username'),
        role: form.get('role') || existing?.role || 'user',
        enabled: event.target.elements.enabled.disabled ? Boolean(existing?.enabled) : form.get('enabled') === 'on',
      })});
    } else {
      await api('/users', {method: 'POST', body: JSON.stringify({username: form.get('username'), role: form.get('role'), password: form.get('password'), password_confirm: form.get('password_confirm'), must_change_password: form.get('must_change_password') === 'on'})});
    }
    if (revision === viewRevision && event.target.elements.id.value === id) {
      toast(id ? 'Benutzer aktualisiert' : 'Benutzer angelegt');
      resetUserForm();
    }
    await refreshAreas(['users', 'security']);
  } catch (error) { setSyncState('Benutzer konnte nicht gespeichert werden', 'error'); toast(error.message, true); }
  finally { release(); }
};
$('#cancel-user-edit').onclick = resetUserForm;


function toggleCompressionMode() {
  const custom = $('#job-form').elements.compression.value === 'custom';
  $('#compression-custom-field').classList.toggle('hidden', !custom);
  $('#job-form').elements.compression_custom.required = custom;
}


function activeManagerArchiveMount(repositoryId, archive = null) {
  return (state.managerMounts || []).find((mount) => Number(mount.repository_id) === Number(repositoryId)
    && (mount.active || ['mounting', 'unmounting'].includes(mount.status))
    && (archive == null || mount.archive === archive)) || null;
}

function renderManagerArchiveMounts() {
  const panel = $('#archive-mount-panel');
  if (!panel) return;
  if (state.currentUser?.role !== 'admin') {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const english = currentLanguage() === 'en';
  const capability = state.archiveMountCapability;
  const status = $('#archive-mount-capability');
  const list = $('#archive-mount-list');
  const error = $('#archive-mount-error');
  error.classList.add('hidden');
  error.textContent = '';
  if (!capability) {
    status.textContent = english ? 'Loading archive mount status …' : 'Archiv-Mount-Status wird geladen …';
  } else if (capability.ready) {
    const host = capability.host_path ? ` · ${english ? 'Host path' : 'Hostpfad'}: ${capability.host_path}` : '';
    status.textContent = english
      ? `FUSE archive mounts are enabled${host}. Archives are mounted read-only.`
      : `FUSE-Archiv-Mounts sind aktiviert${host}. Archive werden schreibgeschützt eingebunden.`;
  } else {
    status.textContent = `${english ? 'Archive mounts are not ready' : 'Archiv-Mounts sind nicht einsatzbereit'}: ${(capability.issues || []).map(translateMessage).join(' ')}`;
  }
  const mounts = state.managerMounts || [];
  list.innerHTML = mounts.length ? mounts.map((mount) => {
    const mounting = mount.status === 'mounting';
    const unmounting = mount.status === 'unmounting';
    const statusLabel = mounting
      ? (english ? 'mounting' : 'wird eingehängt')
      : (unmounting
        ? (english ? 'unmounting' : 'wird ausgehängt')
        : (mount.active
          ? (english ? 'mounted' : 'eingehängt')
          : (mount.status === 'stale' ? (english ? 'no longer active' : 'nicht mehr aktiv') : mount.status)));
    const path = mount.host_path || mount.mount_path;
    const repositoryName = mount.repository_name || `Repository ${mount.repository_id}`;
    const action = mounting
      ? (english ? 'Mounting …' : 'Wird eingehängt …')
      : (unmounting
        ? (english ? 'Unmounting …' : 'Wird ausgehängt …')
        : (mount.active ? (english ? 'Unmount' : 'Aushängen') : (english ? 'Remove entry' : 'Eintrag entfernen')));
    return `<div class="entity archive-mount-row"><div><h3>${esc(mount.archive)} <span class="badge ${mount.active ? 'success' : 'warning'}">${esc(statusLabel)}</span></h3><p>${esc(repositoryName)} · <code>${esc(path)}</code></p>${mount.host_path ? `<small>Container: <code>${esc(mount.mount_path)}</code></small>` : ''}${mount.error ? `<p class="warning-text">${esc(translateMessage(mount.error))}</p>` : ''}</div><div class="actions"><button class="danger" data-manager-unmount="${mount.id}" ${(mounting || unmounting) ? 'disabled' : ''}>${action}</button></div></div>`;
  }).join('') : `<div class="empty">${english ? 'No archives mounted.' : 'Keine Archive eingehängt.'}</div>`;
  $$('[data-manager-unmount]').forEach((button) => button.onclick = () => unmountManagerArchive(button.dataset.managerUnmount, button));
}

async function mountManagerArchive(repositoryId, archive, button = null) {
  const english = currentLanguage() === 'en';
  const capability = state.archiveMountCapability;
  if (!capability?.ready) {
    toast((capability?.issues || [english ? 'Archive mounts are not enabled.' : 'Archiv-Mounts sind nicht aktiviert.']).map(translateMessage).join(' '), true);
    return;
  }
  const repo = state.repos.find((item) => Number(item.id) === Number(repositoryId));
  if (repo && !repo.managed) {
    toast(english ? 'Archive mounts are supported only for locally managed repositories.' : 'Archiv-Mounts werden nur für lokal verwaltete Repositories unterstützt.', true);
    return;
  }
  const hostRoot = capability.host_path || capability.container_path || '/archive-mounts';
  const prompt = english
    ? `Mount archive “${archive}” read-only?\n\nRepository: ${repo?.name || repositoryId}\nTarget area: ${hostRoot}\n\nWhile the mount is active, backup runs, archive cleanup and compact for this repository wait until it is unmounted.`
    : `Archiv „${archive}“ schreibgeschützt einhängen?\n\nRepository: ${repo?.name || repositoryId}\nZielbereich: ${hostRoot}\n\nWährend der Mount aktiv ist, warten Backup-Läufe, Archivbereinigung und Compact dieses Repositorys bis zum Aushängen.`;
  if (!confirm(prompt)) return;
  const release = markButtonBusy(button || actionButton(), english ? 'Mounting …' : 'Wird eingehängt …');
  const pendingId = `pending-${repositoryId}-${Date.now()}`;
  state.managerMounts = [{
    id: pendingId, repository_id: repositoryId, repository_name: repo?.name || '', archive,
    mount_path: capability.container_path || '/archive-mounts', host_path: capability.host_path || null,
    status: 'mounting', active: false, error: '',
  }, ...(state.managerMounts || []).filter((item) => Number(item.repository_id) !== Number(repositoryId))];
  renderManagerArchiveMounts();
  if (state.archiveData) renderArchives();
  setSyncState(english ? `Mounting archive “${archive}” …` : `Archiv „${archive}“ wird eingehängt …`, 'pending', true);
  try {
    const mounted = await api(`/repositories/${repositoryId}/archive-mounts`, {method: 'POST', body: JSON.stringify({archive})});
    if (mounted?.cancelled) {
      state.managerMounts = (state.managerMounts || []).filter((item) => Number(item.repository_id) !== Number(repositoryId));
      renderManagerArchiveMounts();
      if (state.archiveData) renderArchives();
      setSyncState(english ? 'Archive unmounted' : 'Archiv ausgehängt', 'success');
      try { await refreshAreas(['archiveMounts', 'dashboard', 'runs']); } catch { /* unmount result remains authoritative */ }
      return;
    }
    state.managerMounts = [mounted, ...(state.managerMounts || []).filter((item) => Number(item.repository_id) !== Number(repositoryId))];
    renderManagerArchiveMounts();
    if (state.archiveData) renderArchives();
    setSyncState(english ? 'Archive mounted' : 'Archiv eingehängt', 'success');
    toast(`${english ? 'Archive mounted' : 'Archiv eingehängt'}: ${mounted.host_path || mounted.mount_path}`);
    await refreshAreas(['archiveMounts', 'dashboard', 'runs']);
  } catch (error) {
    state.managerMounts = (state.managerMounts || []).filter((item) => item.id !== pendingId);
    try { await refreshAreas(['archiveMounts']); } catch { renderManagerArchiveMounts(); }
    if (state.archiveData) renderArchives();
    setSyncState(english ? 'Archive could not be mounted' : 'Archiv konnte nicht eingehängt werden', 'error');
    $('#archive-mount-error').textContent = translateMessage(error.message);
    $('#archive-mount-error').classList.remove('hidden');
    toast(translateMessage(error.message), true);
  } finally {
    release();
  }
}


async function unmountManagerArchive(mountId, button = null) {
  const english = currentLanguage() === 'en';
  const mount = (state.managerMounts || []).find((item) => String(item.id) === String(mountId));
  if (!mount) return;
  if (mount.active && !confirm(english ? `Unmount archive “${mount.archive}” now?` : `Archiv „${mount.archive}“ jetzt aushängen?`)) return;
  const release = markButtonBusy(button || actionButton(), english ? 'Unmounting …' : 'Wird ausgehängt …');
  const previous = {...mount};
  mount.status = 'unmounting';
  renderManagerArchiveMounts();
  if (state.archiveData) renderArchives();
  setSyncState(english ? `Unmounting archive “${mount.archive}” …` : `Archiv „${mount.archive}“ wird ausgehängt …`, 'pending', true);
  try {
    await api(`/archive-mounts/${mountId}`, {method: 'DELETE'});
    state.managerMounts = (state.managerMounts || []).filter((item) => String(item.id) !== String(mountId));
    renderManagerArchiveMounts();
    if (state.archiveData) renderArchives();
    setSyncState(english ? 'Archive unmounted' : 'Archiv ausgehängt', 'success');
    toast(previous.active
      ? (english ? 'Archive was unmounted' : 'Archiv wurde ausgehängt')
      : (english ? 'Stale mount entry was removed' : 'Verwaister Mount-Eintrag wurde entfernt'));
    await refreshAreas(['archiveMounts', 'dashboard', 'runs']);
  } catch (error) {
    try { await refreshAreas(['archiveMounts']); } catch { Object.assign(mount, previous); renderManagerArchiveMounts(); }
    if (state.archiveData) renderArchives();
    setSyncState(english ? 'Archive could not be unmounted' : 'Archiv konnte nicht ausgehängt werden', 'error');
    $('#archive-mount-error').textContent = translateMessage(error.message);
    $('#archive-mount-error').classList.remove('hidden');
    toast(translateMessage(error.message), true);
  } finally {
    release();
  }
}


function markArchivesStale() {
  state.archiveRequestId++;
  $('#load-archives').disabled = $('#refresh-archives').disabled = false;
  $('#load-archives').textContent = 'Archive anzeigen';
  $('#refresh-archives').textContent = 'Neu aus Repository einlesen';
  const repositoryId = +$('#archive-repository').value;
  if (repositoryId) localStorage.setItem('bbm-archive-repository', String(repositoryId));
  state.archiveData = null;
  state.archiveSelection = new Set();
  state.activeBrowser = null;
  state.browserSelection = new Set();
  $('#archive-browser-panel').classList.add('hidden');
  $('#archive-error').classList.add('hidden');
  $('#archive-error').textContent = '';
  $('#archive-summary').textContent = 'Auswahl geändert – gespeicherte Archivliste anzeigen oder Repository neu einlesen.';
  $('#archive-list').innerHTML = '<div class="empty">„Archive anzeigen“ verwendet den persistenten Zwischenspeicher; „Neu aus Repository einlesen“ erzwingt einen Borg-Scan.</div>';
  $('#archive-diff-first').innerHTML = '<option value="">Archive anzeigen</option>';
  $('#archive-diff-second').innerHTML = '<option value="">Archive anzeigen</option>';
  $('#archive-device-filter').innerHTML = '<option value="">Alle Geräte / alle Archive</option>';
  $('#archive-device-filter').disabled = true;
  $('#compare-archives').disabled = true;
  updateArchiveSelectionControls([]);
}

async function loadArchives(options = {}) {
  const repositoryId = +$('#archive-repository').value;
  if (!repositoryId) return;
  localStorage.setItem('bbm-archive-repository', String(repositoryId));
  const requestId = ++state.archiveRequestId;
  const forceRefresh = options.force === true;
  const button = forceRefresh ? $('#refresh-archives') : $('#load-archives');
  const otherButton = forceRefresh ? $('#load-archives') : $('#refresh-archives');
  const silent = options.silent === true;
  button.disabled = true;
  otherButton.disabled = true;
  button.textContent = forceRefresh ? 'Repository-Scan wird eingereiht …' : (silent ? 'Wird aktualisiert …' : 'Archive werden angezeigt …');
  $('#archive-error').classList.add('hidden');
  $('#archive-error').textContent = '';
  if (!state.archiveData && !forceRefresh) $('#archive-list').innerHTML = '<div class="empty">Archiv-Zwischenspeicher wird geladen …</div>';
  else if (!forceRefresh) $('#archive-summary').textContent = 'Archivliste wird aus dem Zwischenspeicher geladen …';
  try {
    if (forceRefresh) {
      const result = await api(`/repositories/${repositoryId}/archives/refresh`, {method: 'POST'});
      if (requestId !== state.archiveRequestId) return;
      $('#archive-summary').textContent = `Repository wird als Ausführung #${result.run_id} eingelesen. Die vorhandene Archivliste bleibt währenddessen verfügbar.`;
      watchRunCompletion(result.run_id, {
        areas: ['dashboard', 'runs', 'repositories'],
        repositoryId,
        refreshArchives: true,
      });
      toast(`Archivscan #${result.run_id} eingereiht`);
      showRun(result.run_id);
      return;
    }

    const result = await api(`/repositories/${repositoryId}/archives`);
    if (requestId !== state.archiveRequestId) return;
    state.archiveData = result;
    if (result.archive_cache_missing) {
      state.archiveSelection = new Set();
      state.activeBrowser = null;
      state.browserSelection = new Set();
      $('#archive-browser-panel').classList.add('hidden');
      $('#archive-summary').textContent = 'Noch keine gespeicherte Archivliste vorhanden.';
      $('#archive-list').innerHTML = '<div class="empty">„Neu aus Repository einlesen“ startet den Repository-Scan als Hintergrund-Ausführung. Auch große Repositorys bleiben dadurch unabhängig vom HTTP-Timeout.</div>';
      $('#archive-diff-first').innerHTML = '<option value="">Noch keine Archivliste</option>';
      $('#archive-diff-second').innerHTML = '<option value="">Noch keine Archivliste</option>';
      $('#archive-device-filter').innerHTML = '<option value="">Alle Geräte / alle Archive</option>';
      $('#archive-device-filter').disabled = true;
      $('#compare-archives').disabled = true;
      updateArchiveSelectionControls([]);
      return;
    }
    renderArchives();
  } catch (error) {
    if (requestId !== state.archiveRequestId) return;
    $('#archive-error').textContent = error.message;
    $('#archive-error').classList.remove('hidden');
    $('#archive-summary').textContent = state.archiveData ? 'Aktualisierung fehlgeschlagen – vorherige Liste bleibt sichtbar.' : 'Archivliste konnte nicht geladen werden.';
    if (!state.archiveData) $('#archive-list').innerHTML = '<div class="empty error">Archivliste nicht verfügbar. Die Fehlermeldung steht oberhalb der Liste.</div>';
  } finally {
    if (requestId === state.archiveRequestId) {
      button.disabled = false;
      otherButton.disabled = false;
      button.textContent = forceRefresh ? 'Neu aus Repository einlesen' : 'Archive anzeigen';
    }
  }
}

function archiveSelectionDeviceLabel(items) {
  const devices = new Set(items.map((archive) => archiveDevice(archive)).filter(Boolean));
  const hasUnknown = items.some((archive) => !archiveDevice(archive));
  if (devices.size === 1 && !hasUnknown) return `${currentLanguage() === 'en' ? 'Device' : 'Gerät'}: ${[...devices][0]}`;
  if (devices.size > 1 || (devices.size && hasUnknown)) return currentLanguage() === 'en' ? 'Multiple devices' : 'Mehrere Geräte';
  return currentLanguage() === 'en' ? 'Device not uniquely identified' : 'Gerät nicht eindeutig';
}

function selectedArchiveItems(names = state.archiveSelection) {
  const selected = names instanceof Set ? names : new Set(names || []);
  return (state.archiveData?.archives || []).filter((archive) => selected.has(archive.name));
}

function updateArchiveSelectionControls(visibleArchives = []) {
  const admin = state.currentUser?.role === 'admin';
  const selectAll = $('#archive-select-visible');
  const deleteButton = $('#delete-selected-archives');
  const summary = $('#archive-selection-summary');
  const toolbar = $('#archive-selection-toolbar');
  if (!selectAll || !deleteButton || !summary || !toolbar) return;
  toolbar.classList.toggle('hidden', !admin);
  const existing = new Set((state.archiveData?.archives || []).map((archive) => archive.name));
  state.archiveSelection = new Set([...state.archiveSelection].filter((name) => existing.has(name)));
  const visibleNames = visibleArchives.map((archive) => archive.name);
  const selectedVisible = visibleNames.filter((name) => state.archiveSelection.has(name)).length;
  selectAll.disabled = !visibleNames.length;
  selectAll.checked = Boolean(visibleNames.length && selectedVisible === visibleNames.length);
  selectAll.indeterminate = Boolean(selectedVisible && selectedVisible < visibleNames.length);
  deleteButton.disabled = !state.archiveSelection.size;
  const countText = currentLanguage() === 'en'
    ? `${state.archiveSelection.size} selected`
    : `${state.archiveSelection.size} ausgewählt`;
  summary.textContent = countText;
  const selectedItems = selectedArchiveItems();
  if (selectedItems.length) summary.textContent += ` · ${archiveSelectionDeviceLabel(selectedItems)}`;
}

function renderArchives() {
  const allArchives = sortArchivesNewestFirst(state.archiveData?.archives || []);
  const repository = state.repos.find((item) => item.id === state.archiveData?.repository_id);
  const repositoryJobs = state.jobs.filter((job) => job.repository_id === state.archiveData?.repository_id);
  const mode = 'direkt im Manager-Container';
  const deviceFilter = $('#archive-device-filter');
  const counts = new Map();
  let unassigned = 0;
  allArchives.forEach((archive) => {
    const device = archiveDevice(archive);
    if (device) counts.set(device, (counts.get(device) || 0) + 1);
    else unassigned += 1;
  });
  const storageKey = `bbm-archive-device-${state.archiveData?.repository_id || 0}`;
  const previousFilter = deviceFilter.value || localStorage.getItem(storageKey) || '';
  const deviceOptions = [...counts.entries()]
    .sort((left, right) => left[0].localeCompare(right[0], currentLocale(), {numeric: true, sensitivity: 'base'}))
    .map(([device, count]) => `<option value="${esc(device)}">Gerät: ${esc(device)} (${count})</option>`)
    .join('');
  deviceFilter.innerHTML = `<option value="">Alle Geräte / alle Archive (${allArchives.length})</option>${deviceOptions}${unassigned ? `<option value="__unassigned__">Nicht eindeutig erkannt (${unassigned})</option>` : ''}`;
  deviceFilter.disabled = false;
  deviceFilter.value = [...deviceFilter.options].some((option) => option.value === previousFilter) ? previousFilter : '';
  const selectedDevice = deviceFilter.value;
  localStorage.setItem(storageKey, selectedDevice);
  const archives = allArchives.filter((archive) => {
    const device = archiveDevice(archive);
    return !selectedDevice || (selectedDevice === '__unassigned__' ? !device : device === selectedDevice);
  });
  const checkpoints = archives.filter((archive) => archive.checkpoint).length;
  const checkpointInfo = checkpoints ? ` · ${checkpoints} Checkpoint(s)` : '';
  const repoStats = state.archiveData?.repository_statistics || {};
  const sizeSummary = repoStats.original_size != null
    ? ` · Original ${formatBytes(repoStats.original_size)} · komprimiert ${formatBytes(repoStats.compressed_size)} · dedupliziert ${formatBytes(repoStats.deduplicated_size)}`
    : '';
  const cacheSource = state.archiveData?.archive_cache_source === 'cache' ? 'Zwischenspeicher' : 'Repository';
  const cacheTime = state.archiveData?.archive_cache_updated_at ? ` vom ${formatDate(state.archiveData.archive_cache_updated_at)}` : '';
  const filterSummary = selectedDevice ? ` · Filter: ${selectedDevice === '__unassigned__' ? 'nicht eindeutig erkannt' : selectedDevice}` : '';
  const countSummary = archives.length === allArchives.length ? `${archives.length} Archiv(e)` : `${archives.length} von ${allArchives.length} Archiv(en)`;
  $('#archive-summary').textContent = `${countSummary} · neueste zuerst · ${mode}${filterSummary}${checkpointInfo}${sizeSummary} · Quelle: ${cacheSource}${cacheTime}`;
  const first = $('#archive-diff-first');
  const second = $('#archive-diff-second');
  const previousFirst = first.value;
  const previousSecond = second.value;
  const options = archives.map((archive) => {
    const owner = archive.job_name ? ` · ${archive.job_name}` : '';
    return `<option value="${esc(archive.name)}">${esc(archive.name)}${esc(owner)}</option>`;
  }).join('');
  first.innerHTML = options || '<option value="">Keine Archive vorhanden</option>';
  second.innerHTML = options || '<option value="">Keine Archive vorhanden</option>';
  if (archives.length >= 2) {
    first.value = archives.some((item) => item.name === previousFirst) ? previousFirst : archives[1].name;
    second.value = archives.some((item) => item.name === previousSecond) ? previousSecond : archives[0].name;
  }
  const updateDiffContext = () => {
    const firstArchive = allArchives.find((item) => item.name === first.value);
    const secondArchive = allArchives.find((item) => item.name === second.value);
    const firstJobId = firstArchive?.job_id || firstArchive?.action_job_id || null;
    const secondJobId = secondArchive?.job_id || secondArchive?.action_job_id || null;
    const sameJob = firstJobId && secondJobId && Number(firstJobId) === Number(secondJobId)
      ? state.jobs.find((job) => Number(job.id) === Number(firstJobId))
      : null;
    const context = $('#archive-diff-context');
    if (sameJob) {
      const host = state.hosts.find((item) => item.id === sameJob.host_id);
      context.textContent = `${currentLanguage() === 'en' ? 'Backup job' : 'Backup-Job'}: ${sameJob.name}${host ? ` · ${currentLanguage() === 'en' ? 'Device' : 'Gerät'}: ${host.name}` : ''}`;
      context.classList.remove('warning-text');
    } else if (firstJobId && secondJobId && Number(firstJobId) !== Number(secondJobId)) {
      context.textContent = currentLanguage() === 'en' ? 'The selected archives belong to different backup jobs.' : 'Die ausgewählten Archive gehören zu unterschiedlichen Backup-Jobs.';
      context.classList.add('warning-text');
    } else {
      context.textContent = currentLanguage() === 'en' ? 'The backup job cannot be resolved unambiguously for at least one archive.' : 'Backup-Job kann für mindestens ein Archiv nicht eindeutig ermittelt werden.';
      context.classList.add('warning-text');
    }
  };
  first.onchange = updateDiffContext;
  second.onchange = updateDiffContext;
  updateDiffContext();
  $('#compare-archives').disabled = archives.length < 2 || !repositoryJobs.length;
  const admin = state.currentUser?.role === 'admin';
  $('#archive-list').innerHTML = archives.length ? archives.map((archive) => {
    const owner = archive.job_name ? `Job: ${archive.job_name}` : 'Legacy-/fremdes Archiv';
    const resolvedDevice = archiveDevice(archive);
    const actionJobId = archive.action_job_id || archive.job_id || (repositoryJobs.length === 1 ? repositoryJobs[0].id : null);
    const requiresLegacyRestore = Boolean(archive.legacy || !archive.job_id);
    const checkpointBadge = archive.checkpoint ? '<span class="badge warning">Checkpoint · unvollständig</span>' : '';
    const restoreActions = actionJobId
      ? `<button class="secondary" data-action-job="${actionJobId}" data-archive-rename="${esc(archive.name)}">Umbenennen</button><button class="secondary" data-action-job="${actionJobId}" data-archive-restore="${esc(archive.name)}" data-archive-legacy="${requiresLegacyRestore ? '1' : '0'}" data-archive-checkpoint="${archive.checkpoint ? '1' : '0'}">Wiederherstellen</button>`
      : '<span class="hint">Für Restore/Umbenennen muss das Gerät eindeutig einem Backup-Job zugeordnet sein.</span>';
    const deleteAction = admin ? `<button class="danger" data-repository-id="${state.archiveData.repository_id}" data-archive-delete="${esc(archive.name)}">Archiv löschen</button>` : '';
    const mountedArchive = activeManagerArchiveMount(state.archiveData.repository_id, archive.name);
    const repositoryMount = activeManagerArchiveMount(state.archiveData.repository_id);
    let mountAction = '';
    const english = currentLanguage() === 'en';
    const mountLabel = english ? 'Mount archive' : 'Archiv einhängen';
    const archiveRepository = state.repos.find((item) => Number(item.id) === Number(state.archiveData.repository_id));
    if (admin && mountedArchive?.status === 'mounting') {
      mountAction = `<button class="secondary" disabled>${english ? 'Mounting …' : 'Wird eingehängt …'}</button>`;
    } else if (admin && mountedArchive?.status === 'unmounting') {
      mountAction = `<button class="secondary" disabled>${english ? 'Unmounting …' : 'Wird ausgehängt …'}</button>`;
    } else if (admin && mountedArchive) {
      mountAction = `<button class="secondary" data-manager-unmount="${mountedArchive.id}">${english ? 'Unmount' : 'Aushängen'}</button>`;
    } else if (admin && archiveRepository && !archiveRepository.managed) {
      const title = english ? 'Archive mounts are supported only for locally managed repositories.' : 'Archiv-Mounts werden nur für lokal verwaltete Repositories unterstützt.';
      mountAction = `<button class="secondary" disabled title="${esc(title)}">${mountLabel}</button>`;
    } else if (admin && state.archiveMountCapability?.ready && !repositoryMount) {
      mountAction = `<button class="secondary" data-repository-id="${state.archiveData.repository_id}" data-archive-mount="${esc(archive.name)}">${mountLabel}</button>`;
    } else if (admin && repositoryMount) {
      const title = english ? `Archive ${repositoryMount.archive} is already mounted in this repository.` : `In diesem Repository ist bereits ${repositoryMount.archive} eingehängt.`;
      mountAction = `<button class="secondary" disabled title="${esc(title)}">${mountLabel}</button>`;
    } else if (admin) {
      const fallback = english ? 'FUSE archive mounts are not enabled.' : 'FUSE-Archiv-Mounts sind nicht aktiviert.';
      const reason = (state.archiveMountCapability?.issues || [fallback]).map(translateMessage).join(' ');
      mountAction = `<button class="secondary" disabled title="${esc(reason)}">${mountLabel}</button>`;
    }
    const selection = admin ? `<label class="archive-select-control" title="Archiv auswählen"><input type="checkbox" data-archive-select="${esc(archive.name)}" ${state.archiveSelection.has(archive.name) ? 'checked' : ''}/><span>Auswählen</span></label>` : '';
    const statistics = `<div class="archive-stat-grid">
      <span><small>Dauer</small><b>${formatDuration(archive.duration)}</b></span>
      <span><small>Dateien</small><b>${archive.nfiles == null ? '–' : Number(archive.nfiles).toLocaleString(currentLocale())}</b></span>
      <span><small>Original</small><b>${formatBytes(archive.original_size)}</b></span>
      <span><small>Komprimiert</small><b>${formatBytes(archive.compressed_size)}</b></span>
      <span><small>Dedupliziert</small><b>${formatBytes(archive.deduplicated_size)}</b></span>
    </div>`;
    const deviceInfo = resolvedDevice ? ` · Gerät: ${esc(resolvedDevice)}` : ' · Gerät nicht eindeutig';
    const selectedClass = state.archiveSelection.has(archive.name) ? ' archive-selected' : '';
    return `<div class="entity archive-row${selectedClass}">${selection}<div class="archive-main"><h3>${esc(archive.name)} ${checkpointBadge}</h3><p>${archive.start ? esc(formatDate(archive.start)) : 'Zeit unbekannt'} · ${esc(owner)}${deviceInfo}${archive.hostname ? ' · Borg-Hostname: ' + esc(archive.hostname) : ''}</p>${statistics}<p>${archive.id ? 'ID: ' + esc(archive.id) : ''}${archive.comment ? ' · ' + esc(archive.comment) : ''}</p></div><div class="actions"><button class="secondary" data-repository-id="${state.archiveData.repository_id}" data-archive-info="${esc(archive.name)}">Details</button><button data-repository-id="${state.archiveData.repository_id}" data-action-job="${actionJobId || ''}" data-archive-browse="${esc(archive.name)}">Inhalt durchsuchen</button>${mountAction}${restoreActions}${deleteAction}</div></div>`;
  }).join('') : '<div class="empty">Keine passenden Archive vorhanden.</div>';
  $$('[data-archive-info]').forEach((button) => button.onclick = () => archiveInfo(+button.dataset.repositoryId, button.dataset.archiveInfo));
  $$('[data-archive-rename]').forEach((button) => button.onclick = () => renameArchive(+button.dataset.actionJob, button.dataset.archiveRename));
  $$('[data-archive-browse]').forEach((button) => button.onclick = () => openArchiveBrowser(+button.dataset.repositoryId, button.dataset.archiveBrowse, +(button.dataset.actionJob || 0)));
  $$('[data-archive-mount]').forEach((button) => button.onclick = () => mountManagerArchive(+button.dataset.repositoryId, button.dataset.archiveMount, button));
  $$('[data-manager-unmount]').forEach((button) => button.onclick = () => unmountManagerArchive(button.dataset.managerUnmount, button));
  $$('[data-archive-restore]').forEach((button) => button.onclick = () => prepareRestore(+button.dataset.actionJob, button.dataset.archiveRestore, button.dataset.archiveLegacy === '1', [], button.dataset.archiveCheckpoint === '1'));
  $$('[data-archive-delete]').forEach((button) => button.onclick = () => deleteArchive(+button.dataset.repositoryId, button.dataset.archiveDelete));
  $$('[data-archive-select]').forEach((input) => input.onchange = () => {
    if (input.checked) state.archiveSelection.add(input.dataset.archiveSelect);
    else state.archiveSelection.delete(input.dataset.archiveSelect);
    input.closest('.archive-row')?.classList.toggle('archive-selected', input.checked);
    updateArchiveSelectionControls(archives);
  });
  updateArchiveSelectionControls(archives);
}

function openRepositoryArchives(repositoryId) {
  goToView('archives');
  fillSelects();
  $('#archive-repository').value = String(repositoryId);
  loadArchives();
}

async function archiveInfo(repositoryId, archive) {
  try {
    const cachedItem = state.archiveData?.repository_id === repositoryId
      ? (state.archiveData.archives || []).find((item) => item.name === archive)
      : null;
    const cachedHasDetails = cachedItem && [
      cachedItem.duration, cachedItem.nfiles, cachedItem.original_size,
      cachedItem.compressed_size, cachedItem.deduplicated_size, cachedItem.end,
    ].some((value) => value != null);
    const info = cachedHasDetails ? {archive: cachedItem} : await api(`/repositories/${repositoryId}/archives/${encodeURIComponent(archive)}/info`);
    const item = info.archive || {};
    const lines = [
      `Archiv: ${item.name || archive}`,
      `ID: ${item.id || '–'}`,
      `Start: ${item.start ? formatDate(item.start) : '–'}`,
      `Ende: ${item.end ? formatDate(item.end) : '–'}`,
      `Dauer: ${formatDuration(item.duration)}`,
      `Dateien: ${item.nfiles == null ? '–' : Number(item.nfiles).toLocaleString(currentLocale())}`,
      `Originalgröße: ${formatBytes(item.original_size)}`,
      `Komprimierte Größe: ${formatBytes(item.compressed_size)}`,
      `Deduplizierte Größe dieses Archivs: ${formatBytes(item.deduplicated_size)}`,
      `Hostname: ${item.hostname || '–'}`,
      `Benutzer: ${item.username || '–'}`,
      `Kommentar: ${item.comment || '–'}`,
    ];
    showTextDialog('Archivdetails', lines.join('\n'));
  } catch (error) { toast(error.message, true); }
}

async function renameArchive(jobId, archive) {
  const newName = prompt('Neuer Archivname. Das Job-Präfix muss erhalten bleiben:', archive);
  if (newName == null || newName.trim() === archive) return;
  if (!confirm(`Archiv umbenennen?\n\n${archive}\n→ ${newName.trim()}`)) return;
  const release = markButtonBusy(actionButton(), 'Wird gestartet …');
  try {
    const result = await api(`/jobs/${jobId}/archive-rename`, {method: 'POST', body: JSON.stringify({archive, new_name: newName.trim()})});
    const repositoryId = +$('#archive-repository').value;
    await refreshAreas(['dashboard', 'runs'], `Archivumbenennung #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories'], repositoryId, refreshArchives: true});
    toast(`Archivumbenennung #${result.run_id} gestartet`);
    showRun(result.run_id);
  } catch (error) { setSyncState('Archivumbenennung konnte nicht gestartet werden', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function compareArchives() {
  const repositoryId = +$('#archive-repository').value;
  const archive = $('#archive-diff-first').value;
  const secondArchive = $('#archive-diff-second').value;
  const archiveItems = state.archiveData?.archives || [];
  const firstItem = archiveItems.find((item) => item.name === archive);
  const secondItem = archiveItems.find((item) => item.name === secondArchive);
  const firstJobId = firstItem?.job_id || firstItem?.action_job_id || null;
  const secondJobId = secondItem?.job_id || secondItem?.action_job_id || null;
  const ownerJobId = firstJobId && secondJobId && Number(firstJobId) === Number(secondJobId) ? Number(firstJobId) : 0;
  const accessJob = state.jobs.find((job) => job.id === ownerJobId)
    || state.jobs.find((job) => job.repository_id === repositoryId);
  if (!accessJob) return toast('Für den Archivvergleich wird derzeit ein Backup-Job dieses Repositorys benötigt', true);
  if (!archive || !secondArchive) return toast('Zwei Archive auswählen', true);
  if (archive === secondArchive) return toast('Für den Vergleich zwei unterschiedliche Archive auswählen', true);
  const release = markButtonBusy(actionButton(), 'Vergleich wird gestartet …');
  try {
    const result = await api(`/jobs/${accessJob.id}/archive-diff`, {method: 'POST', body: JSON.stringify({
      archive,
      second_archive: secondArchive,
      paths: lines($('#archive-diff-paths').value),
      content_only: $('#archive-diff-content-only').checked,
    })});
    await refreshAreas(['dashboard', 'runs'], `Archivvergleich #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs']});
    toast(`Archivvergleich #${result.run_id} gestartet`);
    showRun(result.run_id);
  } catch (error) { setSyncState('Archivvergleich konnte nicht gestartet werden', 'error'); toast(error.message, true); }
  finally { release(); }
}

async function deleteArchives(repositoryId, archives) {
  const uniqueArchives = [...new Set((archives || []).map((name) => String(name || '').trim()).filter(Boolean))];
  if (!uniqueArchives.length) return;
  const english = currentLanguage() === 'en';
  const items = selectedArchiveItems(new Set(uniqueArchives));
  const deviceLabel = archiveSelectionDeviceLabel(items);
  const visibleNames = uniqueArchives.slice(0, 12).map((name) => `• ${name}`).join('\n');
  const more = uniqueArchives.length > 12 ? `\n• ${english ? `and ${uniqueArchives.length - 12} more` : `und ${uniqueArchives.length - 12} weitere`}` : '';
  const warning = english
    ? `Permanently delete ${uniqueArchives.length} archive(s)?\n\nAssignment: ${deviceLabel}\n\n${visibleNames}${more}\n\nThis deletion cannot be undone. All selected archives are handled in one repository operation.`
    : `${uniqueArchives.length} Archiv(e) endgültig löschen?\n\nZuordnung: ${deviceLabel}\n\n${visibleNames}${more}\n\nDiese Löschung kann nicht rückgängig gemacht werden. Alle ausgewählten Archive werden in einer gemeinsamen Repository-Aktion verarbeitet.`;
  if (!confirm(warning)) return;
  const compactAfter = confirm(english
    ? 'Run Compact once after all selected archives have been deleted?\n\nOK: release storage afterwards.\nCancel: delete only; Compact can be started later directly on the repository.'
    : 'Nach dem Löschen aller ausgewählten Archive einmal Compact ausführen?\n\nOK: Speicherplatz anschließend freigeben.\nAbbrechen: Nur löschen; Compact kann später direkt am Repository gestartet werden.');
  const release = markButtonBusy(actionButton(), english ? 'Deletion is starting …' : 'Löschung wird gestartet …');
  try {
    const result = await api(`/repositories/${repositoryId}/archive-delete`, {
      method: 'POST',
      body: JSON.stringify({archives: uniqueArchives, compact_after: compactAfter}),
    });
    uniqueArchives.forEach((name) => state.archiveSelection.delete(name));
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs', 'repositories'], repositoryId, refreshArchives: true});
    toast(`${english ? 'Archive deletion' : 'Archivlöschung'} #${result.run_id} ${english ? 'started' : 'gestartet'} · ${result.device_label || deviceLabel}`);
    showRun(result.run_id);
    await refreshAreas(['dashboard', 'runs'], `${english ? 'Archive deletion' : 'Archivlöschung'} #${result.run_id} ${english ? 'was accepted' : 'wurde angenommen'} …`);
  } catch (error) {
    setSyncState(english ? 'Archive deletion could not be started' : 'Archivlöschung konnte nicht gestartet werden', 'error');
    toast(error.message, true);
  } finally { release(); }
}

async function deleteArchive(repositoryId, archive) {
  return deleteArchives(repositoryId, [archive]);
}

async function deleteSelectedArchives() {
  const repositoryId = Number(state.archiveData?.repository_id || $('#archive-repository').value);
  if (!repositoryId) return;
  return deleteArchives(repositoryId, [...state.archiveSelection]);
}

let archiveBrowseRequest = null;

function openArchiveBrowser(repositoryId, archive, jobId = 0) {
  state.activeBrowser = {repository_id: repositoryId, job_id: jobId || null, archive};
  state.browserPath = '';
  state.browserSelection = new Set();
  renderBrowserSelection();
  $('#archive-browser-panel').classList.remove('hidden');
  $('#archive-browser-error').classList.add('hidden');
  $('#archive-browser-error').textContent = '';
  $('#archive-browser-meta').textContent = `${archive} · ohne FUSE-Mount`;
  browseArchive('');
  $('#archive-browser-panel').scrollIntoView({behavior: 'smooth', block: 'start'});
}

async function browseArchive(path) {
  if (!state.activeBrowser) return;
  archiveBrowseRequest?.abort();
  const controller = new AbortController();
  archiveBrowseRequest = controller;
  const {signal} = controller;
  browserAction($('#browser-up'), currentLanguage() === 'en' ? 'Loading folder…' : 'Ordner wird geladen …');
  $('#archive-browser-list').innerHTML = '<div class="empty" role="status">Archivinhalt wird im Hintergrund gelesen …</div>';
  $('#archive-browser-error').classList.add('hidden');
  $('#archive-browser-error').textContent = '';
  try {
    const {repository_id: repositoryId, archive} = state.activeBrowser;
    const {task_id: taskId} = await api(
      `/repositories/${repositoryId}/archives/${encodeURIComponent(archive)}/browse?path=${encodeURIComponent(path || '')}`,
      {method: 'POST', signal},
    );
    let response;
    do {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (signal.aborted) return;
      response = await api(`/repositories/${repositoryId}/archive-browse/${encodeURIComponent(taskId)}`, {signal});
    } while (response.status === 'pending');
    if (signal.aborted) return;
    const {result} = response;
    state.browserPath = result.path || '';
    const mode = 'direkt im Manager-Container';
    $('#archive-browser-meta').textContent = `${archive} · ${mode} · kein FUSE erforderlich`;
    $('#browser-path').textContent = '/' + state.browserPath;
    browserAction($('#browser-up'), result.parent == null ? (currentLanguage() === 'en' ? 'Already at the archive root.' : 'Oberste Archivebene erreicht.') : '');
    $('#browser-up').dataset.parent = result.parent || '';
    const box = $('#archive-browser-list');
    const typeLabels = {directory: 'Verzeichnis', file: 'Datei', symlink: 'Verknüpfung', other: 'Sonstiges'};
    const iconFor = (entry) => entry.type === 'directory' ? '📁' : entry.type === 'symlink' ? '🔗' : entry.type === 'file' ? '📄' : '◻';
    const ownerFor = (entry) => {
      const user = entry.user || (entry.uid != null ? String(entry.uid) : '–');
      const group = entry.group || (entry.gid != null ? String(entry.gid) : '–');
      return `${user}:${group}`;
    };
    const parts = (result.path || '').split('/').filter(Boolean);
    const breadcrumb = [{label: '/', path: ''}, ...parts.map((label, index) => ({label, path: parts.slice(0, index + 1).join('/')}))];
    $('#browser-path').innerHTML = breadcrumb.map((item, index) => `${index ? '<span class="browser-breadcrumb-separator">›</span>' : ''}<button type="button" data-browse-path="${esc(item.path)}">${esc(item.label)}</button>`).join('');
    const rows = result.entries.map((entry) => {
      const name = entry.type === 'directory'
        ? `<button type="button" class="entity-link" data-browse-path="${esc(entry.path)}"><span class="browser-icon">${iconFor(entry)}</span>${esc(entry.name)}</button>`
        : `<span><span class="browser-icon">${iconFor(entry)}</span>${esc(entry.name)}</span>`;
      const target = entry.target ? `<small class="browser-target" title="${esc(entry.target)}">→ ${esc(entry.target)}</small>` : '';
      return `<tr><td data-label="Auswahl"><input aria-label="${esc(entry.name)} auswählen" type="checkbox" data-select-path="${esc(entry.path)}" ${state.browserSelection.has(entry.path) ? 'checked' : ''}></td><td data-label="Name" class="browser-name-cell">${name}${target}</td><td data-label="Größe">${entry.type === 'directory' ? '–' : formatBytes(entry.size)}</td><td data-label="Typ">${esc(typeLabels[entry.type] || entry.type)}</td><td data-label="Rechte"><code>${esc(entry.mode || '–')}</code></td><td data-label="Besitzer"><code>${esc(ownerFor(entry))}</code></td><td data-label="Geändert">${entry.mtime ? esc(formatDate(entry.mtime)) : '–'}</td></tr>`;
    }).join('');
    box.innerHTML = result.entries.length
      ? `<div class="archive-browser-shell table-scroll"><table class="data-table archive-browser-table"><thead><tr><th></th><th>Name</th><th>Größe</th><th>Typ</th><th>Rechte</th><th>Besitzer</th><th>Geändert</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<div class="empty">Dieses Verzeichnis ist leer.</div>';
    const meta = $('#archive-browser-meta');
    meta.innerHTML = `${esc(archive)} · ${esc(mode)} · kein FUSE erforderlich <span class="browser-entry-count">· ${result.entries.length} Einträge</span>`;
    $$('[data-browse-path]').forEach((button) => button.onclick = () => browseArchive(button.dataset.browsePath));
    $$('[data-select-path]').forEach((checkbox) => checkbox.onchange = () => {
      if (checkbox.checked) state.browserSelection.add(checkbox.dataset.selectPath);
      else state.browserSelection.delete(checkbox.dataset.selectPath);
      renderBrowserSelection();
    });
    renderBrowserSelection();
  } catch (error) {
    if (signal.aborted) return;
    browserAction($('#browser-up'), currentLanguage() === 'en' ? 'Folder could not be loaded.' : 'Ordner konnte nicht geladen werden.');
    $('#archive-browser-error').textContent = error.message;
    $('#archive-browser-error').classList.remove('hidden');
    $('#archive-browser-list').innerHTML = '<div class="empty error">Archivinhalt konnte nicht gelesen werden. Die Fehlermeldung bleibt oberhalb sichtbar.</div>';
  }
}


function closeArchiveBrowser() {
  archiveBrowseRequest?.abort();
  archiveBrowseRequest = null;
  state.activeBrowser = null;
  state.browserPath = '';
  state.browserSelection = new Set();
  $('#archive-browser-panel').classList.add('hidden');
}

let archiveExports = [];
let archiveExportTimer = null;
let archiveExportRevision = 0;
let startingExport = false;

function resetArchiveExports() {
  archiveExportRevision++;
  clearTimeout(archiveExportTimer);
  archiveExports = [];
  const panel = $('#archive-export-status');
  panel.replaceChildren();
  panel.classList.add('hidden');
}

function browserAction(button, reason) {
  button.disabled = Boolean(reason);
  button.title = reason;
  const hint = document.getElementById(button.id + '-reason');
  hint.textContent = reason;
  hint.classList.toggle('hidden', !reason);
}

function updateBrowserActions() {
  const browser = state.activeBrowser;
  if (!browser) return;
  const en = currentLanguage() === 'en';
  const empty = state.browserSelection.size ? '' : (en ? 'Select at least one file or folder.' : 'Mindestens eine Datei oder einen Ordner auswählen.');
  let exportReason = empty;
  if (state.currentUser?.role !== 'admin') {
    exportReason = en ? 'Only administrators can export.' : 'Nur Administratoren können exportieren.';
  } else if (activeManagerArchiveMount(browser.repository_id)) {
    exportReason = en ? 'Unmount the archive first.' : 'Zuerst das Archiv aushängen.';
  } else if (startingExport || archiveExports.some((entry) => ['running', 'cancelling'].includes(entry.status))) {
    exportReason = en ? 'An export is already running.' : 'Es läuft bereits ein Export.';
  }
  browserAction($('#export-browser-selection'), exportReason);
  browserAction($('#use-browser-selection'), browser.job_id ? empty
    : (en ? 'Restore requires a matching backup job.' : 'Wiederherstellung erfordert einen eindeutig zugeordneten Backup-Job.'));
}

function renderBrowserSelection() {
  const paths = [...state.browserSelection].sort();
  updateBrowserActions();
  $('#browser-selection').innerHTML = paths.length ? paths.map((path) => `<code>${esc(path)}</code>`).join(' ') : 'Noch nichts ausgewählt.';
}

function renderArchiveExports() {
  updateBrowserActions();
  const panel = $('#archive-export-status');
  const en = currentLanguage() === 'en';
  const rows = archiveExports.map((entry) => {
    const running = entry.status === 'running';
    const ready = entry.status === 'ready';
    const downloading = entry.status === 'downloading';
    const cancelling = entry.status === 'cancelling';
    const status = cancelling ? (en ? 'Cancelling export…' : 'Export wird abgebrochen …')
      : running ? (en ? 'Creating TAR.GZ in the background…' : 'TAR.GZ wird im Hintergrund erstellt …')
      : downloading ? (en ? 'Downloading…' : 'Download läuft …')
      : ready ? formatBytes(entry.size) + (en ? ' · Available for 30 minutes after completion' : ' · Ab Fertigstellung 30 Minuten verfügbar')
      : translateMessage(entry.error);
    const label = running ? (en ? 'Cancel export' : 'Export abbrechen') : (en ? 'Remove' : 'Entfernen');
    return `<div class="archive-export-row">
      <div><b>Repository #${Number(entry.repository_id)} · ${esc(entry.archive)}</b>
      <div class="${entry.status === 'failed' ? 'error' : 'hint'}">${esc(status)}</div></div>
      ${ready ? `<a download href="/api/archive-exports/${encodeURIComponent(entry.id)}/download">${en ? 'Download TAR.GZ' : 'TAR.GZ herunterladen'}</a>` : ''}
      ${downloading || cancelling ? '' : `<button class="secondary" type="button" data-remove-export="${esc(entry.id)}">${label}</button>`}
    </div>`;
  }).join('');
  panel.innerHTML = rows;
  panel.classList.toggle('hidden', !rows);
}

async function refreshArchiveExports() {
  clearTimeout(archiveExportTimer);
  if (!$('#view-archives').classList.contains('active') || state.currentUser?.role !== 'admin') return;
  const revision = ++archiveExportRevision;
  try {
    const entries = await api('/archive-exports');
    if (revision !== archiveExportRevision) return;
    if (JSON.stringify(entries) !== JSON.stringify(archiveExports)) {
      archiveExports = entries;
      renderArchiveExports();
    }
    const busy = entries.some((item) => ['running', 'cancelling', 'downloading'].includes(item.status));
    if (entries.length) archiveExportTimer = setTimeout(refreshArchiveExports, busy ? 2000 : 30000);
  } catch (error) {
    if (revision !== archiveExportRevision) return;
    toast(error.message, true);
    if (archiveExports.length) archiveExportTimer = setTimeout(refreshArchiveExports, 10000);
  }
}

async function exportBrowserSelection() {
  const browser = state.activeBrowser;
  if (!browser || !state.browserSelection.size || $('#export-browser-selection').disabled) return;
  const paths = [...state.browserSelection].sort();
  const user = state.currentUser.username;
  startingExport = true;
  updateBrowserActions();
  try {
    const entry = await api(`/repositories/${browser.repository_id}/archive-export`, {
      method: 'POST', body: JSON.stringify({archive: browser.archive, paths}),
    });
    if (state.currentUser?.username !== user || !$('#view-archives').classList.contains('active')) return;
    archiveExports = [...archiveExports.filter((item) => item.id !== entry.id), entry];
    renderArchiveExports();
    $('#archive-export-status').scrollIntoView({block: 'nearest'});
  } catch (error) {
    toast(error.message, true);
  } finally {
    startingExport = false;
    updateBrowserActions();
    refreshArchiveExports();
  }
}

$('#archive-export-status').onclick = async (event) => {
  const button = event.target.closest('[data-remove-export]');
  if (button) {
    try {
      await api('/archive-exports/' + encodeURIComponent(button.dataset.removeExport), {method: 'DELETE'});
    } catch (error) {
      toast(error.message, true);
    }
    refreshArchiveExports();
  } else if (event.target.closest('a[download]')) {
    clearTimeout(archiveExportTimer);
    archiveExportTimer = setTimeout(refreshArchiveExports, 1000);
  }
};

function restoreTargetAvailable(host) {
  return Boolean(host?.enabled && host.host_key);
}

function renderRestoreTargets() {
  const form = $('#restore-form');
  const select = form.elements.target_host_id;
  const job = state.jobs.find((item) => item.id === +form.elements.job_id.value);
  const original = state.hosts.find((host) => host.id === job?.host_id);
  const repo = state.repos.find((item) => item.id === job?.repository_id);
  const route = $('#restore-ssh-route');
  route.textContent = '';
  const targetId = +select.value || original?.id;
  const override = repo?.managed ? repo.restore_ssh_endpoint : repo?.external_ssh_endpoints?.[targetId];
  const destination = repo ? sshDisplayAddress(repo.location, override) : '';
  if (destination) {
    const label = currentLanguage() === 'en' ? 'Restore SSH endpoint' : 'SSH-Endpunkt für den Restore';
    route.textContent = label + ' · ' + destination;
  }
  route.classList.toggle('hidden', !route.textContent);
  if (original?.id === +select.value) select.value = '';
  const english = currentLanguage() === 'en';
  const fallback = english ? 'Backup job device' : 'Gerät des Backup-Jobs';
  const unavailable = english ? 'Selected target device unavailable' : 'Gewähltes Zielgerät nicht verfügbar';
  const hosts = state.hosts.filter((host) => host.id !== original?.id && restoreTargetAvailable(host));
  const options = hosts.map((host) => `<option value="${host.id}">${esc(host.name)}</option>`).join('');
  const missing = select.value && !hosts.some((host) => host.id === +select.value);
  replaceOptions(select,
    `<option value="">${esc(original ? fallback + " · " + original.name : fallback)}</option>` +
    (missing ? `<option value="${esc(select.value)}">${esc(unavailable)}</option>` : '') + options
  );
}

function toggleRestoreDestination() {
  const form = $('#restore-form');
  const mode = form.elements.restore_mode.value;
  const dryRun = form.elements.dry_run.checked;
  const targetMode = mode === 'target';
  $('#restore-target-options').classList.toggle('hidden', !targetMode);
  form.elements.target_directory.required = targetMode;
  const choice = form.elements.existing_files;
  const empty = choice.querySelector('option[value="empty"]');
  empty.hidden = empty.disabled = !targetMode;
  if (form.dataset.destinationMode !== mode) choice.value = targetMode ? 'empty' : 'overwrite';
  form.dataset.destinationMode = mode;
  const hints = {
    empty: 'Der Zielordner muss leer sein oder wird neu angelegt.',
    skip: 'Nur fehlende Pfade ergänzen. Auch unvollständige Dateien bleiben erhalten. Abweichende Größen werden gemeldet.',
    overwrite: targetMode
      ? 'Gleichnamige Dateien der Auswahl werden ersetzt. Ohne Pfadauswahl gilt dies für das gesamte Archiv.'
      : 'Gleichnamige Dateien an den ausgewählten Originalpfaden werden ersetzt.',
  };
  $('#restore-conflict-help').textContent = translateMessage(hints[choice.value]);
  $('#restore-overwrite-confirm').classList.toggle('hidden', choice.value !== 'overwrite' || dryRun);
  form.elements.overwrite_existing.checked = false;
  $('#restore-submit').textContent = dryRun ? 'Restore testen' : 'Wiederherstellung starten';
}

function prepareRestore(jobId, archive, legacy = false, paths = [], checkpoint = false) {
  const form = $('#restore-form');
  form.elements.job_id.value = String(jobId);
  form.elements.target_host_id.value = '';
  renderRestoreTargets();
  form.elements.target_directory.value = '';
  form.elements.allow_legacy_archive.checked = Boolean(legacy);
  form.elements.consider_checkpoints.checked = Boolean(checkpoint);
  form.elements.restore_mode.value = 'original';
  delete form.dataset.destinationMode;
  form.elements.dry_run.checked = true;
  form.elements.overwrite_existing.checked = false;
  toggleRestoreDestination();
  form.elements.paths.value = paths.join('\n');
  // Navigate only after the job and its filters are ready. Navigation loads the list once.
  goToView('restore', true, archive);
}

async function syncRestoreArchives(force = false, preferredArchive = '') {
  const form = $('#restore-form');
  const jobId = +form.elements.job_id.value;
  const select = form.elements.archive;
  const previous = state.restoreArchiveRequest;
  if (!jobId) {
    state.restoreArchiveRequest = null;
    select.innerHTML = '<option value="">Zuerst Backup-Job auswählen</option>';
    return;
  }
  const allArchives = form.elements.allow_legacy_archive.checked;
  const considerCheckpoints = form.elements.consider_checkpoints.checked;
  // Preserve the intended name while the select contains a loading or error placeholder.
  const archive = preferredArchive || (previous?.jobId === jobId ? select.value || previous.archive : '');
  const request = {jobId, archive};
  state.restoreArchiveRequest = request;
  const isCurrent = () => state.restoreArchiveRequest === request && +form.elements.job_id.value === jobId;
  select.innerHTML = '<option value="">Archive werden geladen …</option>';
  try {
    const result = await api(`/jobs/${jobId}/archives?all_archives=${allArchives}&consider_checkpoints=${considerCheckpoints}`);
    if (!isCurrent()) return;
    const options = result.archives.map((item) => {
      const checkpoint = item.checkpoint ? ' · Checkpoint (unvollständig)' : '';
      return `<option value="${esc(item.name)}">${esc(item.name)}${checkpoint} · ${esc(item.job_name || 'Legacy/fremd')}</option>`;
    }).join('');
    const missing = archive && !result.archives.some((item) => item.name === archive);
    // Keep the required select empty instead of submitting a different archive.
    const unavailable = missing
      ? `<option value="">${esc(translateMessage('Gewähltes Archiv nicht verfügbar'))} · ${esc(archive)}</option>`
      : '';
    select.innerHTML = unavailable + options || '<option value="">Keine Archive vorhanden</option>';
    if (archive && !missing) select.value = archive;
  } catch (error) {
    if (!isCurrent()) return;
    select.innerHTML = '<option value="">Archivliste nicht verfügbar</option>';
    if (force) toast(error.message, true);
  }
}

function formatBytes(value) {
  if (value == null) return '–';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']; let number = Number(value); let unit = 0;
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit += 1; }
  return `${number.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function formatBitRate(value) {
  if (value == null || !Number.isFinite(Number(value))) return '–';
  const units = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s'];
  let number = Math.max(0, Number(value));
  let unit = 0;
  while (number >= 1000 && unit < units.length - 1) { number /= 1000; unit += 1; }
  return `${number.toLocaleString(currentLocale(), {maximumFractionDigits: unit ? 1 : 0})} ${units[unit]}`;
}

function formatDuration(value) {
  if (value == null || Number.isNaN(Number(value))) return '–';
  let seconds = Math.max(0, Number(value));
  const hours = Math.floor(seconds / 3600); seconds -= hours * 3600;
  const minutes = Math.floor(seconds / 60); seconds -= minutes * 60;
  const parts = [];
  const english = currentLanguage() === 'en';
  if (hours) parts.push(`${hours} ${english ? 'h' : 'Std.'}`);
  if (minutes) parts.push(`${minutes} ${english ? 'min' : 'Min.'}`);
  if (seconds || !parts.length) parts.push(`${seconds < 10 && parts.length ? seconds.toFixed(1) : seconds.toFixed(0)} ${english ? 's' : 'Sek.'}`);
  return parts.join(' ');
}

$$('nav button').forEach((button) => button.onclick = () => goToView(button.dataset.view, true, '', true));
$$('[data-system-view]').forEach((button) => button.onclick = () => goToView(button.dataset.systemView, true, '', true));
$('#mobile-nav-toggle').onclick = () => setMobileNavigation(!document.querySelector('aside')?.classList.contains('mobile-open'));
window.addEventListener('resize', () => {
  if (!window.matchMedia('(max-width: 760px)').matches) setMobileNavigation(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    setMobileNavigation(false);
  }
});
$$('[data-log-tab]').forEach((button) => button.onclick = () => setLogTab(button.dataset.logTab));
$$('[data-target-view]').forEach((button) => button.onclick = () => goToView(button.dataset.targetView));

const serviceStatusControl = $('#service-status');
if (serviceStatusControl) serviceStatusControl.onclick = () => {
  if (state.currentUser?.role === 'admin') {
    goToView('diagnostics');
    requestAnimationFrame(() => $('#load-diagnostics')?.click());
  } else {
    const text = serviceStatusControl.querySelector('.service-status-label')?.textContent || '';
    toast(text || (currentLanguage() === 'en' ? 'System status' : 'Systemstatus'), state.systemHealth?.kind === 'offline');
  }
};
$('#apply-exclude-template').onclick = () => {
  const index = Number.parseInt($('#job-exclude-template').value, 10);
  const template = state.settings?.exclude_templates?.[index];
  if (!template) { toast('Bitte zuerst eine Ausschlussvorlage auswählen', true); return; }
  const field = $('#job-form').elements.exclude_patterns;
  const merged = [...lines(field.value)];
  for (const pattern of template.patterns) if (!merged.includes(pattern)) merged.push(pattern);
  field.value = merged.join('\n');
  toast(`Vorlage „${template.name}“ hinzugefügt`);
};
$('#exclude-template-select').onchange = (event) => {
  commitExcludeTemplateEditor();
  state.excludeTemplateSelection = Number.parseInt(event.target.value, 10);
  if (!Number.isInteger(state.excludeTemplateSelection)) state.excludeTemplateSelection = -1;
  renderExcludeTemplateEditor();
};
$('#add-exclude-template').onclick = () => {
  commitExcludeTemplateEditor();
  ensureExcludeTemplateDrafts();
  state.excludeTemplateDrafts.push({name: '', patterns: []});
  state.excludeTemplateSelection = state.excludeTemplateDrafts.length - 1;
  renderExcludeTemplateEditor();
  $('#exclude-template-name')?.focus();
};
$('#remove-exclude-template').onclick = () => {
  ensureExcludeTemplateDrafts();
  const index = state.excludeTemplateSelection;
  if (index < 0 || index >= state.excludeTemplateDrafts.length) return;
  const name = state.excludeTemplateDrafts[index]?.name || `Vorlage ${index + 1}`;
  if (!confirm(`Ausschlussvorlage „${name}“ wirklich löschen? Die Änderung wird erst mit „Einstellungen speichern“ übernommen.`)) return;
  state.excludeTemplateDrafts.splice(index, 1);
  state.excludeTemplateSelection = state.excludeTemplateDrafts.length ? Math.min(index, state.excludeTemplateDrafts.length - 1) : -1;
  renderExcludeTemplateEditor();
};
$('#job-search').oninput = (event) => { state.jobSearch = event.target.value; renderJobs(); };
$('#host-search').oninput = (event) => { state.hostSearch = event.target.value; renderHosts(); };
$('#repo-search').oninput = (event) => { state.repositorySearch = event.target.value; renderRepos(); };
$('#job-status-filter').onchange = (event) => { state.jobStatus = event.target.value; renderJobs(); };
$('#runs-filter').onchange = (event) => goToRuns(event.target.value);
$('#runs-search').oninput = (event) => { state.runSearch = event.target.value; renderRuns(); };
$('#run-list').onchange = ({target}) => {
  if (target.dataset.runSelect === undefined) return;
  const id = Number(target.dataset.runSelect);
  if (target.checked) state.runSelection.add(id);
  else state.runSelection.delete(id);
  updateRunSelectionControls();
};
$('#run-select-visible').onchange = ({target}) => {
  state.runSelection.clear();
  if (target.checked) {
    for (const input of $$('#run-list [data-run-select]')) state.runSelection.add(Number(input.dataset.runSelect));
  }
  updateRunSelectionControls();
};
$('#delete-selected-runs').onclick = deleteSelectedExecutions;
$('#sync-state').onclick = openCurrentActiveRun;
$('#refresh').onclick = async (event) => { const release = markButtonBusy(event.currentTarget, 'Aktualisiere …'); try { await loadAll(false); } finally { release(); } };
$('#close-dialog').onclick = () => { state.liveRunId = null; state.liveLogOffset = 0; state.liveLogSession += 1; state.liveLogRequestPending = false; $('#log-dialog').close(); document.body.classList.remove('run-dialog-open'); };
$('#log-dialog').addEventListener('close', () => document.body.classList.remove('run-dialog-open'));
$('#close-entity-edit-dialog').onclick = () => closeEntityEditDialog();
$('#entity-edit-dialog').addEventListener('cancel', (event) => { event.preventDefault(); closeEntityEditDialog(); });
$('#entity-edit-dialog').addEventListener('close', (event) => {
  if (!event.currentTarget.open && state.entityEditForm) closeEntityEditDialog();
});
$('#stop-live-run').onclick = (event) => { const runId = Number(event.currentTarget.dataset.runId || state.liveRunId || 0); if (runId) cancelExecution(runId, event.currentTarget); };
$('#scan-host-key').onclick = async (event) => {
  const form = $('#host-form'); const address = form.elements.address.value.trim(); const port = +form.elements.port.value;
  if (!address) return form.elements.address.reportValidity();
  const release = markButtonBusy(event.currentTarget, 'Fingerprint wird gelesen …');
  form.elements.host_key.value = '';
  clearPendingHostKey('SSH-Fingerprint wird vom Gerät abgerufen …');
  const revision = hostScanRevision;
  const stillCurrent = () => revision === hostScanRevision && form.elements.address.value.trim() === address && +form.elements.port.value === port;
  $('#host-fingerprint-box').classList.add('pending');
  try {
    const result = await api('/hosts/scan-key', {method: 'POST', body: JSON.stringify({address, port})});
    if (stillCurrent()) showPendingHostKey(result.host_key, result.fingerprint);
  } catch (error) {
    if (!stillCurrent()) return;
    clearPendingHostKey(`Prüfung fehlgeschlagen: ${error.message}`);
    $('#host-fingerprint-box').classList.add('error');
    $('#host-fingerprint-box').scrollIntoView({block: 'nearest'});
  } finally { release(); }
};
$('#accept-host-key').onclick = acceptPendingHostKey;
$('#discard-host-key').onclick = () => { $('#host-form').elements.host_key.value = ''; clearPendingHostKey(); };
['address', 'port'].forEach((name) => $('#host-form').elements[name].addEventListener('input', () => {
  const form = $('#host-form');
  form.elements.host_key.value = '';
  if (form.elements.id.value) {
    clearPendingHostKey('Adresse oder Port geändert. Bitte SSH-Fingerprint erneut prüfen und bestätigen.');
    $('#host-fingerprint-box').classList.add('pending');
  } else clearPendingHostKey();
}));
$('#cancel-host-edit').onclick = () => state.entityEditForm === $('#host-form') ? closeEntityEditDialog() : resetHostForm();
$('#cancel-host-ssh-action-edit').onclick = resetHostSshActionForm;
$('#cancel-repo-edit').onclick = () => state.entityEditForm === $('#repo-form') ? closeEntityEditDialog() : resetRepositoryForm();
$('#repo-form').elements.managed.onchange = toggleRepositoryMode;
$('#repo-form').elements.encryption_mode.onchange = toggleRepositoryMode;
$('#repo-form').elements.generate_external_ssh_key.onchange = toggleRepositoryMode;
$('#repo-form').elements.scan_external_host_key.onchange = toggleRepositoryMode;
$('#cancel-job-edit').onclick = () => state.entityEditForm === $('#job-form') ? closeEntityEditDialog() : resetJobForm();
$('#cancel-schedule-edit').onclick = resetScheduleForm;
$('#schedule-target-mode').onchange = toggleScheduleTarget;
for (const list of $$('.schedule-options')) list.onchange = () => updateScheduleCount(list);
$('#job-form').elements.compression.onchange = toggleCompressionMode;
$('#backup-limits').addEventListener('input', () => syncBackupLimits($('#job-form')));
$('#backup-limits').addEventListener('invalid', () => { $('#backup-limits').open = true; }, true);
$('#schedule-mode').onchange = updateSchedulePreview;
$('#add-schedule-time').onclick = () => { addScheduleTime('02:00'); updateSchedulePreview(); };
$$('#schedule-weekdays input').forEach((input) => input.onchange = updateSchedulePreview);
$('#schedule-day').oninput = updateSchedulePreview;
$('#schedule-custom').oninput = updateSchedulePreview;
$('#refresh-repositories').onclick = () => refreshAreas(['repositories', 'jobs', 'dashboard'], 'Repository-Status wird aktualisiert …');
$('#discover-repositories').onclick = discoverRepositories;
$('#browse-repositories').onclick = () => browseRepositoryDirectories('');
$('#repository-browser-up').onclick = () => browseRepositoryDirectories($('#repository-browser-up').dataset.parent || '');
$('#close-repository-browser').onclick = () => $('#repository-folder-browser').classList.add('hidden');
$('#archive-repository').onchange = markArchivesStale;
$('#archive-device-filter').onchange = () => {
  if (!state.archiveData) return;
  localStorage.setItem(`bbm-archive-device-${state.archiveData.repository_id}`, $('#archive-device-filter').value);
  renderArchives();
};
$('#load-archives').onclick = () => loadArchives();
$('#refresh-archives').onclick = () => loadArchives({force: true});
$('#archive-select-visible').onchange = (event) => {
  const selectedDevice = $('#archive-device-filter').value;
  const visibleArchives = sortArchivesNewestFirst(state.archiveData?.archives || []).filter((archive) => {
    const device = archiveDevice(archive);
    return !selectedDevice || (selectedDevice === '__unassigned__' ? !device : device === selectedDevice);
  });
  visibleArchives.forEach((archive) => {
    if (event.target.checked) state.archiveSelection.add(archive.name);
    else state.archiveSelection.delete(archive.name);
  });
  renderArchives();
};
$('#delete-selected-archives').onclick = deleteSelectedArchives;
$('#compare-archives').onclick = compareArchives;
$('#browser-up').onclick = () => browseArchive($('#browser-up').dataset.parent || '');
$('#close-archive-browser').onclick = closeArchiveBrowser;
$('#export-browser-selection').onclick = exportBrowserSelection;
$('#use-browser-selection').onclick = () => {
  if (!state.activeBrowser?.job_id || !state.browserSelection.size) return;
  const job = state.jobs.find((item) => item.id === state.activeBrowser.job_id);
  const prefixes = job?.archive_prefixes?.length ? job.archive_prefixes : (job ? [job.archive_prefix] : []);
  const legacy = !job || !prefixes.some((prefix) => state.activeBrowser.archive.startsWith(prefix));
  const checkpoint = state.archiveData?.archives?.find((archive) => archive.name === state.activeBrowser.archive)?.checkpoint;
  prepareRestore(state.activeBrowser.job_id, state.activeBrowser.archive, legacy, [...state.browserSelection], checkpoint);
};
$('#restore-form').elements.job_id.onchange = () => {
  $('#restore-form').elements.dry_run.checked = true;
  delete $('#restore-form').dataset.destinationMode;
  toggleRestoreDestination();
  renderRestoreTargets();
  syncRestoreArchives(true);
};
$('#restore-form').elements.target_host_id.onchange = (event) => {
  renderRestoreTargets();
  const form = event.target.form;
  if (event.target.value) form.elements.restore_mode.value = 'target';
  delete form.dataset.destinationMode;
  form.elements.target_directory.value = '';
  form.elements.dry_run.checked = true;
  form.elements.overwrite_existing.checked = false;
  toggleRestoreDestination();
};
$('#restore-form').elements.allow_legacy_archive.onchange = () => syncRestoreArchives(true);
$('#restore-form').elements.consider_checkpoints.onchange = () => syncRestoreArchives(true);
$$('#restore-form input[name=restore_mode]').forEach((input) => input.onchange = toggleRestoreDestination);
$('#restore-form').elements.dry_run.onchange = toggleRestoreDestination;
$('#restore-form').elements.existing_files.onchange = toggleRestoreDestination;
$('#restore-form').addEventListener('input', (event) => {
  if (event.target.name !== 'overwrite_existing') event.currentTarget.elements.overwrite_existing.checked = false;
});

toggleRepositoryMode();
toggleCompressionMode();
resetScheduleForm();
resetUserForm();

function renderDiagnosticLog(name) {
  const selected = ['sshd', 'borg', 'debug', 'access'].includes(name) ? name : 'sshd';
  state.activeDiagnosticLog = selected;
  const viewer = document.getElementById('diagnostic-log-content');
  if (!viewer) return;
  const empty = {
    sshd: 'Noch keine SSH-Servermeldung protokolliert.',
    borg: 'Noch kein Start von borg serve protokolliert.',
    debug: 'Keine unerwarteten Tracebacks oder Hintergrundfehler protokolliert.',
    access: 'Noch kein Zugriffs- oder Authentifizierungsereignis protokolliert.',
  };
  viewer.textContent = state.diagnosticLogs[selected] || empty[selected];
  $$('[data-diagnostic-log]').forEach((button) => {
    const active = button.dataset.diagnosticLog === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
}

function resetSystemDiagnostics() {
  $('#system-diagnostics').className = 'empty';
  $('#system-diagnostics').textContent = 'Borg-Version, Repository-Speicher und Serverprotokoll bei Bedarf laden.';
  $('#load-diagnostics').textContent = 'Diagnose laden';
  $('#close-diagnostics').classList.add('hidden');
  state.diagnosticLogs = {};
  state.activeDiagnosticLog = 'sshd';
}

$('#load-diagnostics').onclick = async () => {
  const button = $('#load-diagnostics');
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = 'Diagnose wird geladen …';
  setSyncState('Systemdiagnose wird geladen …', 'pending', true);
  try {
    const diagnostics = await api('/system/diagnostics'); const storage = diagnostics.repository_storage; const checks = diagnostics.repository_server_checks || {};
    const filesystems = diagnostics.repository_storage_filesystems || (storage ? [storage] : []);
    state.externalFilesystemParallelGroups = filesystems
      .filter((item) => item.external && item.parallel_key)
      .map((item) => ({
        key: item.parallel_key,
        label: item.path,
        repositories: (item.repositories || []).map((repo) => repo.name),
      }));
    const filesystemRows = filesystems.map((item) => {
      const repositories = item.repositories?.length ? item.repositories.map((repo) => `${esc(repo.name)}${repo.external ? ' · extern' : ''} · ${repo.guard_enabled ? `Sperre ab ${repo.guard_threshold_percent} %${repo.guard_source === 'repository' ? ' (Repository)' : repo.guard_source === 'global' ? ' (global)' : ''}` : 'Sperre deaktiviert'}${repo.guard_blocked ? ' · BLOCKIERT' : ''}`).join('<br>') : `Keine direkte Repository-Zuordnung · globale Sperre ${item.guard_enabled ? 'ab ' + item.guard_threshold_percent + ' %' : 'deaktiviert'}`;
      const usageKnown = item.used != null && item.total != null && item.percent != null;
      const usage = usageKnown
        ? `${formatBytes(item.used)} / ${formatBytes(item.total)}<small>${Number(item.percent).toFixed(1)} % · ${formatBytes(item.free)} frei${item.checked_at ? ` · Stand ${esc(formatDate(item.checked_at))}` : ''}</small>`
        : `<span>nicht ermittelbar</span>${item.error ? `<small class="repository-error-summary">${esc(item.error)}</small>` : ''}`;
      const failed = Boolean(item.error && !usageKnown);
      const statusClass = item.guard_blocked ? 'failed' : failed ? 'warning' : 'success';
      const statusLabel = item.guard_blocked ? 'Backups blockiert' : failed ? 'Prüfung fehlgeschlagen' : 'OK';
      const parallel = item.parallel_limit == null
        ? '<span>nicht verfügbar</span><small>für externe Repositorys zuerst die Dateisystemprüfung erfolgreich ausführen</small>'
        : `<b>${Number(item.parallel_limit || 0) > 0 ? `max. ${Number(item.parallel_limit)} gleichzeitig` : 'unbegrenzt'}</b><small>aktiv ${Number(item.running_runs || 0)} · wartend ${Number(item.queued_runs || 0)} · wirksame Grenze für verschiedene Repositorys dieses Dateisystems</small>`;
      return `<tr><td data-label="Mount"><code>${esc(item.path)}</code>${item.external ? '<small>Externes Repository-Dateisystem</small>' : ''}</td><td data-label="Belegung">${usage}</td><td data-label="Parallelität">${parallel}</td><td data-label="Repositories">${repositories}</td><td data-label="Status"><span class="badge ${statusClass}">${statusLabel}</span>${item.error && usageKnown ? `<small class="repository-error-summary">Letzte Aktualisierung fehlgeschlagen: ${esc(item.error)}</small>` : ''}</td></tr>`;
    }).join('');
    const inactiveAccess = Number(checks.repository_access_inactive_rows || 0);
    const accessDetail = currentLanguage() === 'en'
      ? `${checks.authorized_device_keys ?? 0}/${checks.repository_access_rows ?? 0} active${inactiveAccess ? ` · ${inactiveAccess} inactive` : ''}`
      : `${checks.authorized_device_keys ?? 0}/${checks.repository_access_rows ?? 0} aktiv${inactiveAccess ? ` · ${inactiveAccess} deaktiviert` : ''}`;
    const diagnosticChecks = [
      ['Repository R/W/X', Boolean(checks.repository_readable_as_borg && checks.repository_writable_as_borg && checks.repository_searchable_as_borg)],
      ['sshd lauscht', Boolean(checks.repository_sshd_listening)],
      ['sshd-Konfiguration', Boolean(checks.sshd_configuration_valid)],
      ['authorized_keys lesbar', Boolean(checks.authorized_keys_readable_as_borg)],
      ['Forced Command', Boolean(checks.all_keys_use_forced_command)],
      ['Log schreibbar', Boolean(checks.log_writable_as_borg)],
      ['Wrapper ausführbar', Boolean(checks.serve_wrapper_executable)],
      ['Zugänge vollständig', Boolean(checks.repository_access_complete), accessDetail],
    ];
    const diagnosticGrid = diagnosticChecks.map(([label, ok, detail]) => `<div class="diagnostic-check"><span>${esc(label)}</span><b class="badge ${ok ? 'success' : 'failed'}">${ok ? 'OK' : 'FEHLER'}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</div>`).join('');
    const sharedRepositories = Number(checks.managed_repositories_shared_across_hosts ?? 0);
    $('#system-diagnostics').className = '';
    state.diagnosticLogs = {sshd: diagnostics.sshd_log || '', borg: diagnostics.borg_serve_log || '', debug: diagnostics.debug_log || '', access: diagnostics.access_log || ''};
    const globalParallel = Number(diagnostics.global_parallel_limit || 0) > 0 ? `max. ${Number(diagnostics.global_parallel_limit)}` : 'unbegrenzt';
    const sourceStatsParallel = Number(diagnostics.source_stats_parallel_limit || 1);
    $('#system-diagnostics').innerHTML = `<p class="diagnostic-server"><b>Repository-Server:</b> ${esc(diagnostics.borg_version)} · <b>Globale Parallelität:</b> ${globalParallel} · <b>Quellenstatistiken:</b> max. ${sourceStatsParallel}</p><h3>Repository-Dateisysteme</h3>${filesystemRows ? `<div class="table-scroll diagnostic-filesystems"><table class="data-table"><thead><tr><th>Mount</th><th>Belegung</th><th>Parallelität</th><th>Repositories / Sperre</th><th>Status</th></tr></thead><tbody>${filesystemRows}</tbody></table></div>` : '<p>Repository-Speicher konnte nicht ermittelt werden.</p>'}<h3>Serverprüfungen</h3><div class="diagnostic-check-grid">${diagnosticGrid}<div class="diagnostic-check diagnostic-info"><span>Gemeinsam genutzte Repositories</span><b class="badge inactive">${sharedRepositories}</b><small>Information</small></div></div><h3>Serverprotokolle</h3><div class="diagnostic-log-tabs" role="tablist"><button class="secondary" data-diagnostic-log="sshd" role="tab">sshd-Log</button><button class="secondary" data-diagnostic-log="borg" role="tab">borg-serve-Log</button><button class="secondary" data-diagnostic-log="debug" role="tab">Debug-/Fehlerlog</button><button class="secondary" data-diagnostic-log="access" role="tab">Zugriffs-/Authentifizierungslog</button></div><pre id="diagnostic-log-content" class="diagnostic-log-content"></pre>`;
    $$('[data-diagnostic-log]').forEach((tab) => tab.onclick = () => renderDiagnosticLog(tab.dataset.diagnosticLog));
    renderDiagnosticLog(state.activeDiagnosticLog);
    button.textContent = 'Diagnose neu laden';
    $('#close-diagnostics').classList.remove('hidden');
    setSyncState('Systemdiagnose aktualisiert', 'success');
  } catch (error) {
    button.textContent = originalText;
    setSyncState('Systemdiagnose konnte nicht geladen werden', 'error');
    toast(error.message, true);
  } finally { button.disabled = false; }
};
$('#close-diagnostics').onclick = () => {
  resetSystemDiagnostics();
  setSyncState('Systemdiagnose geschlossen', 'success');
};

function applyTheme(appearance, persist = true) {
  const preference = ['auto', 'light', 'dark'].includes(appearance) ? appearance : 'auto';
  const theme = effectiveTheme(preference);
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('bbm-theme', theme); } catch { /* optional browser storage */ }
  $('#theme-toggle').textContent = theme === 'dark' ? 'Hell' : 'Dunkel';
  if (state.currentUser) state.currentUser.appearance = preference;
  if (persist && state.currentUser) saveUserPreferences().catch((error) => toast(error.message, true));
}

function applyUserPreferences(persistLanguage = true) {
  loadSortPreferences();
  const language = state.currentUser?.language === 'en' ? 'en' : 'de';
  window.BBMI18n?.setLanguage?.(language, persistLanguage);
  dateFormatter = createDateFormatter();
  applyTheme(state.currentUser?.appearance || 'auto', false);
  loadHelpLanguage(language);
  renderSystemHealthStatus();
  const form = $('#profile-preferences-form');
  if (form) {
    form.elements.language.value = language;
    form.elements.appearance.value = state.currentUser?.appearance || 'auto';
  }
}

async function saveUserPreferences() {
  if (!state.currentUser) return;
  const result = await api('/auth/preferences', {
    method: 'PUT',
    body: JSON.stringify({language: state.currentUser.language || 'de', appearance: state.currentUser.appearance || 'auto'}),
  });
  state.currentUser.language = result.language;
  state.currentUser.appearance = result.appearance;
}

async function copyControllerKey() {
  try { await copyText(state.system.controller_public_key, 'Controller-Schlüssel kopiert', 'Controller-Schlüssel'); }
  catch (error) { toast(error.message, true); }
}
$('#copy-controller-key').onclick = copyControllerKey;
$('#settings-copy-controller-key').onclick = copyControllerKey;
$('#open-controller-key-settings').onclick = () => {
  goToView('settings');
  requestAnimationFrame(() => $('#settings-controller-key-section').scrollIntoView({behavior: 'smooth', block: 'start'}));
};
$('#rotate-controller-key').onclick = rotateControllerKey;
$('#close-controller-key-dialog').onclick = () => $('#controller-key-dialog').close();
$('#controller-key-confirm-form').onsubmit = async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, 'Schlüssel wird erneuert …');
  setSyncState('Controller-Schlüssel wird erneuert …', 'pending', true);
  const confirmation = event.target.elements.confirmation.value;
  try {
    const result = await api('/system/controller-key/rotate', {method: 'POST', body: JSON.stringify({confirmation})});
    state.system.controller_public_key = result.controller_public_key;
    $('#controller-key').textContent = result.controller_public_key;
    $('#settings-controller-key').textContent = result.controller_public_key;
    $('#settings-controller-key-status').textContent = 'Schlüssel erneuert. Der neue öffentliche Schlüssel muss jetzt auf allen Geräten hinterlegt werden.';
    $('#settings-controller-key-status').classList.add('warning-text');
    $('#controller-key-dialog').close();
    setSyncState('Controller-Schlüssel erneuert', 'success');
    toast('Controller-Schlüssel erneuert');
  } catch (error) { setSyncState('Schlüsselerneuerung fehlgeschlagen', 'error'); $('#controller-key-confirm-error').textContent = error.message; }
  finally { release(); }
};
$('#theme-toggle').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
async function loadProfilePage() {
  if (!state.currentUser) return;
  $('#profile-username').textContent = state.currentUser.username || '–';
  $('#profile-role').textContent = state.currentUser.role === 'admin' ? 'Administrator' : 'Benutzer';
  $('#profile-two-factor-status').textContent = 'Status wird geladen …';
  $('#profile-two-factor-detail').textContent = 'Status wird geladen …';
  const form = $('#profile-preferences-form');
  if (form) {
    form.elements.language.value = state.currentUser.language || 'de';
    form.elements.appearance.value = state.currentUser.appearance || 'auto';
  }
  try {
    const status = await api('/auth/2fa/status');
    const label = status.enabled ? 'Aktiv' : 'Nicht eingerichtet';
    $('#profile-two-factor-status').textContent = label;
    $('#profile-two-factor-detail').textContent = status.enabled
      ? 'Aktiv – bei jeder Anmeldung erforderlich'
      : 'Nicht eingerichtet';
  } catch (_error) {
    $('#profile-two-factor-status').textContent = 'Status nicht verfügbar';
    $('#profile-two-factor-detail').textContent = 'Status nicht verfügbar';
  }
}

$('#profile-settings')?.addEventListener('click', () => goToView('profile'));
$('#profile-open-two-factor')?.addEventListener('click', () => {
  renderTwoFactorDialog().catch((error) => toast(error.message, true));
});

$('#profile-preferences-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, currentLanguage() === 'en' ? 'Saving …' : 'Wird gespeichert …');
  $('#profile-preferences-error').textContent = '';
  try {
    const form = new FormData(event.target);
    state.currentUser.language = form.get('language') === 'en' ? 'en' : 'de';
    state.currentUser.appearance = ['auto', 'light', 'dark'].includes(form.get('appearance')) ? form.get('appearance') : 'auto';
    await saveUserPreferences();
    applyUserPreferences();
    await loadProfilePage();
    setSyncState(currentLanguage() === 'en' ? 'Personal preferences saved' : 'Persönliche Einstellungen gespeichert', 'success');
  } catch (error) { $('#profile-preferences-error').textContent = error.message; }
  finally { release(); }
});

$('#profile-password-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, 'Passwort wird geändert …');
  const form = new FormData(event.target);
  $('#profile-password-error').textContent = '';
  try {
    await api('/auth/change-password', {method: 'POST', body: JSON.stringify({
      current_password: form.get('current_password'),
      new_password: form.get('new_password'),
      new_password_confirm: form.get('new_password_confirm'),
    })});
    event.target.reset();
    await logout(false);
    $('#login-error').textContent = 'Passwort geändert. Bitte mit dem neuen Passwort erneut anmelden.';
  } catch (error) { $('#profile-password-error').textContent = error.message; }
  finally { release(); }
});

applyTheme(document.documentElement.dataset.theme || 'light', false);
window.BBMI18n?.setLanguage?.(currentLanguage(), false);

async function logout(callServer = true) {
  clearTimeout(activityTimer);
  activityTimer = null;
  lastActivitySent = -Infinity;
  resetDepartingView(null);
  closeArchiveBrowser();
  stopViewRefresh();
  refreshInitialized = false;
  refreshFailures = 0;
  dirtyViews.clear();
  state.restoreArchiveRequest = null;
  clearTimeout(state.systemHealthTimer);
  clearTimeout(state.headerNetworkTimer);
  state.systemHealth = null;
  state.headerNetwork = null;
  renderHeaderNetwork();
  renderSystemHealthStatus();
  for (const tracker of state.actionRuns.values()) clearTimeout(tracker.timer);
  state.actionRuns.clear();
  clearManagerBackupTaskPoll();
  state.managerBackupTask = null;
  state.currentUser = null; state.users = [];
  if (callServer) {
    try { await api('/auth/logout', {method: 'POST'}); } catch { /* Sitzung lokal trotzdem beenden. */ }
  }
  storeReloadSessionToken('');
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#login-password').value = '';
}

function openPasswordDialog(force = false) {
  const dialog = $('#password-dialog');
  $('#password-dialog-note').textContent = force
    ? 'Das temporäre Passwort muss vor der weiteren Nutzung geändert werden.'
    : 'Nach dem Wechsel ist eine erneute Anmeldung erforderlich.';
  $('#close-password-dialog').classList.toggle('hidden', force);
  dialog.dataset.force = force ? '1' : '0';
  dialog.showModal();
}

$('#close-user-password-dialog').onclick = () => $('#user-password-dialog').close();
$('#user-password-form').onsubmit = async (event) => {
  event.preventDefault(); const form = new FormData(event.target); $('#user-password-error').textContent = '';
  try {
    await api(`/users/${+form.get('user_id')}/password`, {method: 'POST', body: JSON.stringify({
      password: form.get('password'), password_confirm: form.get('password_confirm'),
      must_change_password: form.get('must_change_password') === 'on',
    })});
    $('#user-password-dialog').close(); event.target.reset();
    toast('Passwort gesetzt; bestehende Sitzungen wurden beendet'); await refreshAreas(['users', 'security']);
  } catch (error) { $('#user-password-error').textContent = error.message; }
};

$('#logout').onclick = () => logout(true);
$('#close-password-dialog').onclick = () => $('#password-dialog').close();
$('#password-dialog').addEventListener('cancel', (event) => { if ($('#password-dialog').dataset.force === '1') event.preventDefault(); });
$('#password-form').onsubmit = async (event) => {
  event.preventDefault(); const form = new FormData(event.target); $('#password-error').textContent = '';
  try {
    await api('/auth/change-password', {method: 'POST', body: JSON.stringify({current_password: form.get('current_password'), new_password: form.get('new_password'), new_password_confirm: form.get('new_password_confirm')})});
    $('#password-dialog').close(); event.target.reset();
    await logout(false); $('#login-error').textContent = 'Passwort geändert. Bitte mit dem neuen Passwort erneut anmelden.';
  } catch (error) { $('#password-error').textContent = error.message; }
};

$('#restore-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const dryRun = form.get('dry_run') === 'on';
  const restoreMode = form.get('restore_mode');
  const targetHostId = event.target.elements.target_host_id.value;
  const paths = lines(form.get('paths'));
  const revision = viewRevision;
  const status = $('#restore-status');
  status.classList.add('hidden');
  status.classList.remove('error-state');
  if (targetHostId && !restoreTargetAvailable(state.hosts.find((host) => host.id === +targetHostId))) {
    status.textContent = currentLanguage() === 'en' ? 'Select an available target device.' : 'Wähle ein verfügbares Zielgerät.';
    status.classList.remove('hidden'); status.classList.add('error-state'); return;
  }
  if (restoreMode === 'original' && !paths.length) {
    status.textContent = 'Für die Wiederherstellung am Originalpfad muss mindestens eine Datei oder ein Ordner ausgewählt sein.';
    status.classList.remove('hidden'); status.classList.add('error-state'); return;
  }
  const conflict = form.get('existing_files');
  if (!dryRun && conflict === 'overwrite' && form.get('overwrite_existing') !== 'on') {
    status.textContent = 'Bitte die mögliche Ersetzung vorhandener Dateien ausdrücklich bestätigen.';
    status.classList.remove('hidden'); status.classList.add('error-state'); return;
  }
  try {
    const payload = {
      archive: form.get('archive'), paths,
      target_host_id: targetHostId ? Number(targetHostId) : null,
      restore_mode: restoreMode,
      target_directory: restoreMode === 'target' ? form.get('target_directory') : null,
      target_layout: form.get('target_layout'),
      dry_run: dryRun,
      overwrite_existing: conflict === 'overwrite' && (dryRun || form.get('overwrite_existing') === 'on'),
      skip_existing: conflict === 'skip',
      allow_legacy_archive: form.get('allow_legacy_archive') === 'on',
    };
    event.target.elements.overwrite_existing.checked = false;
    const result = await api(`/jobs/${+form.get('job_id')}/restore`, {method: 'POST', body: JSON.stringify(payload)});
    if (revision !== viewRevision) {
      watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs']});
      return;
    }
    status.textContent = `${dryRun ? 'Restore-Test' : 'Wiederherstellung'} als Lauf #${result.run_id} gestartet.`;
    status.classList.remove('hidden');
    toast(`${dryRun ? 'Restore-Test' : 'Wiederherstellung'} #${result.run_id} gestartet`);
    await refreshAreas(['dashboard', 'runs'], `Lauf #${result.run_id} wurde angenommen …`);
    watchRunCompletion(result.run_id, {areas: ['dashboard', 'runs']});
    if (revision === viewRevision) showRun(result.run_id);
  } catch (error) {
    if (revision !== viewRevision) return;
    status.textContent = 'Restore konnte nicht gestartet werden: ' + error.message;
    status.classList.remove('hidden'); status.classList.add('error-state');
  }
};

toggleRestoreDestination();

$('#scan-borg-cache').onclick = scanBorgCache;
$('#cleanup-borg-cache').onclick = cleanupBorgCache;
$('#scan-client-borg-cache').onclick = scanClientBorgCache;
$('#cleanup-client-borg-cache').onclick = () => cleanupClientBorgCache('orphan');
$('#reset-client-borg-cache').onclick = () => cleanupClientBorgCache('reset');
$('#cleanup-client-user-borg-cache').onclick = () => cleanupClientBorgCache('user_cache');
$('#cleanup-client-borg-security').onclick = () => cleanupClientBorgCache('security');
$('#cleanup-client-cache-rollbacks').onclick = () => cleanupClientBorgCache('rollback');
$('#client-cache-scan-mode').onchange = renderClientCacheScanHostOptions;


function backupTaskNoun(task, english = currentLanguage() === 'en') {
  if (task?.backup_type === 'cache') return english ? 'Cache backup' : 'Cache-Backup';
  return english ? 'Manager backup' : 'Manager-Backup';
}

function managerBackupDisplayMessage(task) {
  const english = currentLanguage() === 'en';
  const noun = backupTaskNoun(task, english);
  if (!task) return noun;
  if (task.status === 'failed') return english ? `${noun} failed.` : `${noun} konnte nicht erstellt werden.`;
  if (task.status === 'finished') return english ? `${noun} created successfully.` : `${noun} wurde erfolgreich erstellt.`;
  if (task.status === 'warning') return english ? `${noun} created with warnings.` : `${noun} wurde mit Warnungen erstellt.`;
  const current = Number(task.current || 0);
  const total = Number(task.total || 0);
  const subject = [task.host_name, task.repository_name].filter(Boolean).join(' · ');
  const cacheTask = task.backup_type === 'cache';
  const labels = english ? {
    queued: cacheTask ? 'Cache backup is queued …' : 'Manager backup is queued …',
    prepare: cacheTask ? 'Preparing cache backup …' : 'Preparing manager backup …',
    database: 'Creating database snapshot …',
    manager_data: 'Packaging manager data and security settings …',
    manager_cache: 'Saving manager Borg cache and Borg security state …',
    finalize_archive: cacheTask ? 'Finalizing cache backup archive …' : 'Finalizing manager backup archive …',
    encrypt: cacheTask ? 'Encrypting cache backup with AES-256-GCM …' : 'Encrypting manager backup with AES-256-GCM …',
  } : {
    queued: cacheTask ? 'Cache-Backup wird vorbereitet …' : 'Manager-Backup wird vorbereitet …',
    prepare: cacheTask ? 'Cache-Backup wird vorbereitet …' : 'Manager-Backup wird vorbereitet …',
    database: 'Datenbank-Snapshot wird erstellt …',
    manager_data: 'Manager-Daten und Sicherheitseinstellungen werden verpackt …',
    manager_cache: 'Manager-Borg-Cache und Borg-Sicherheitsstatus werden gesichert …',
    finalize_archive: cacheTask ? 'Cache-Backup-Archiv wird abgeschlossen …' : 'Manager-Backup-Archiv wird abgeschlossen …',
    encrypt: cacheTask ? 'Cache-Backup wird mit AES-256-GCM verschlüsselt …' : 'Manager-Backup wird mit AES-256-GCM verschlüsselt …',
  };
  if (task.stage === 'client_cache') {
    const prefix = total > 0 ? `Client ${current}/${total}` : (english ? 'Client caches' : 'Client-Caches');
    return `${prefix}${subject ? `: ${subject}` : ''} – ${english ? 'cache is being processed …' : 'Cache wird verarbeitet …'}`;
  }
  return labels[task.stage] || task.message || (english ? `Creating ${noun.toLowerCase()} …` : `${noun} wird erstellt …`);
}

function managerBackupTaskDetail(task) {
  const english = currentLanguage() === 'en';
  const parts = [];
  const current = Number(task?.current || 0);
  const total = Number(task?.total || 0);
  if (task?.stage === 'client_cache' && total > 0) parts.push(`Client ${current}/${total}`);
  if (Number(task?.bytes_done || 0) > 0) {
    if (Number(task?.bytes_total || 0) > 0) parts.push(`${formatBytes(task.bytes_done)} / ${formatBytes(task.bytes_total)}`);
    else parts.push(`${formatBytes(task.bytes_done)} ${english ? 'transferred' : 'übertragen'}`);
  }
  if (task?.host_name || task?.repository_name) parts.push([task.host_name, task.repository_name].filter(Boolean).join(' · '));
  if (task?.status === 'failed' && task?.error) parts.push(task.error);
  if (task?.status === 'warning' && task?.warning) parts.push(translateMessage(task.warning));
  if (['finished', 'warning'].includes(task?.status)) {
    const artifacts = Array.isArray(task?.backups) ? task.backups : (task?.backup ? [task.backup] : []);
    if (artifacts.length > 1) parts.push(`${artifacts.length} ${english ? 'separate artifacts' : 'getrennte Archive'}`);
    const totalSize = artifacts.reduce((sum, item) => sum + Number(item?.size_bytes || 0), 0);
    if (totalSize > 0) parts.push(`${english ? 'Total size' : 'Gesamtgröße'}: ${formatBytes(totalSize)}`);
  }
  return parts.join(' · ') || (english ? 'Progress is updated automatically.' : 'Der Fortschritt wird automatisch aktualisiert.');
}

function renderManagerBackupTask() {
  const managerBox = $('#backup-create-status');
  const cacheBox = $('#cache-backup-create-status');
  const managerForm = $('#backup-form');
  const cacheForm = $('#cache-backup-form');
  if (!managerBox || !cacheBox || !managerForm || !cacheForm) return;
  const task = state.managerBackupTask;
  const managerSubmit = managerForm.querySelector('button[type="submit"]');
  const cacheSubmit = cacheForm.querySelector('button[type="submit"]');
  const active = Boolean(task && ['queued', 'running'].includes(task.status));
  const cacheTask = task?.backup_type === 'cache';
  const box = cacheTask ? cacheBox : managerBox;
  const prefix = cacheTask ? 'cache-backup-create' : 'backup-create';

  managerBox.classList.add('hidden');
  cacheBox.classList.add('hidden');
  managerBox.classList.remove('error-state', 'warning-state');
  cacheBox.classList.remove('error-state', 'warning-state');

  if (!task) {
    if (managerSubmit) { managerSubmit.disabled = false; managerSubmit.classList.remove('action-busy'); managerSubmit.textContent = 'Manager-Backup erstellen'; }
    if (cacheSubmit) { cacheSubmit.disabled = false; cacheSubmit.classList.remove('action-busy'); cacheSubmit.textContent = 'Cache-Backup erstellen'; }
    return;
  }

  box.classList.remove('hidden');
  box.classList.toggle('error-state', task.status === 'failed');
  box.classList.toggle('warning-state', task.status === 'warning');
  const percent = Math.max(0, Math.min(100, Number(task.percent || 0)));
  $(`#${prefix}-status-title`).textContent = managerBackupDisplayMessage(task);
  $(`#${prefix}-status-percent`).textContent = task.status === 'failed' ? 'Fehler' : (task.status === 'warning' ? 'Warnung' : `${Math.round(percent)} %`);
  $(`#${prefix}-progress-bar`).value = percent;
  $(`#${prefix}-status-detail`).textContent = managerBackupTaskDetail(task);
  const log = $(`#${prefix}-status-log`);
  if (log) {
    const events = Array.isArray(task.events) ? task.events.slice(-8) : [];
    log.innerHTML = events.map((item) => {
      const date = serverDate(item.at);
      const time = date ? date.toLocaleTimeString(currentLocale(), {timeZone: DISPLAY_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit'}) : '–';
      return `<div><time>${esc(time)}</time><span>${esc(translateMessage(item.message || ''))}</span></div>`;
    }).join('');
    log.scrollTop = log.scrollHeight;
  }

  if (managerSubmit) {
    managerSubmit.disabled = active;
    managerSubmit.classList.toggle('action-busy', active && !cacheTask);
    managerSubmit.textContent = active && !cacheTask ? 'Manager-Backup wird erstellt …' : 'Manager-Backup erstellen';
  }
  if (cacheSubmit) {
    cacheSubmit.disabled = active;
    cacheSubmit.classList.toggle('action-busy', active && cacheTask);
    cacheSubmit.textContent = active && cacheTask ? 'Cache-Backup wird erstellt …' : 'Cache-Backup erstellen';
  }
  const noun = backupTaskNoun(task, false);
  if (active) setSyncState(managerBackupDisplayMessage(task), 'pending', true);
  else if (task.status === 'failed') setSyncState(`${noun} konnte nicht erstellt werden`, 'error');
  else if (task.status === 'warning') setSyncState(`${noun} mit Warnungen erstellt`, 'warning');
  else if (task.status === 'finished') setSyncState(`${noun} erstellt`, 'success');
}

function clearManagerBackupTaskPoll() {
  if (state.managerBackupTimer) clearTimeout(state.managerBackupTimer);
  state.managerBackupTimer = null;
}

function scheduleManagerBackupTaskPoll(delay = 800) {
  clearManagerBackupTaskPoll();
  if (!state.managerBackupTask || !['queued', 'running'].includes(state.managerBackupTask.status)) return;
  state.managerBackupTimer = setTimeout(pollManagerBackupTask, delay);
}

async function pollManagerBackupTask() {
  const taskId = state.managerBackupTask?.id;
  if (!taskId || document.hidden || !state.currentUser) return;
  try {
    const task = await api(`/backups/tasks/${encodeURIComponent(taskId)}`);
    state.managerBackupTask = task;
    renderManagerBackupTask();
    if (['queued', 'running'].includes(task.status)) {
      scheduleManagerBackupTaskPoll(800);
      return;
    }
    clearManagerBackupTaskPoll();
    if (['finished', 'warning'].includes(task.status)) {
      const cacheTask = task.backup_type === 'cache';
      toast(task.status === 'warning'
        ? (task.warning || (cacheTask ? 'Cache-Backup mit Warnungen erstellt' : 'Manager-Backup mit Warnungen erstellt'))
        : (cacheTask ? 'Cache-Backup erstellt' : 'Manager-Backup erstellt'), task.status === 'warning');
      const form = cacheTask ? $('#cache-backup-form') : $('#backup-form');
      if (form) form.reset();
      if (cacheTask) { toggleCacheBackupEncryption(); renderCacheBackupHostOptions(); }
      await refreshAreas(['backups']);
    } else if (task.status === 'failed') {
      toast(task.error || `${backupTaskNoun(task, false)} konnte nicht erstellt werden`, true);
    }
  } catch (error) {
    clearManagerBackupTaskPoll();
    setSyncState('Backup-Status konnte nicht geladen werden', 'error');
    toast(error.message, true);
  }
}

$('#backup-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const payload = {
    label: form.get('label') || '',
    encrypted: true,
    compression: form.get('compression') || 'standard',
    passphrase: form.get('passphrase'),
    passphrase_confirm: form.get('passphrase_confirm'),
  };
  try {
    state.managerBackupTask = await api('/backups/start', {method: 'POST', body: JSON.stringify(payload)});
    renderManagerBackupTask();
    scheduleManagerBackupTaskPoll(250);
  } catch (error) {
    state.managerBackupTask = {backup_type: 'manager', status: 'failed', message: 'Manager-Backup konnte nicht gestartet werden.', error: error.message, percent: 0};
    renderManagerBackupTask();
    toast(error.message, true);
  }
};

function toggleCacheBackupEncryption() {
  const enabled = Boolean($('#cache-backup-encrypted')?.checked);
  const fields = $('#cache-backup-passphrase-fields');
  if (!fields) return;
  fields.classList.toggle('hidden', !enabled);
  fields.querySelectorAll('input').forEach((input) => {
    input.required = enabled;
    if (!enabled) input.value = '';
  });
}

$('#cache-backup-encrypted').onchange = toggleCacheBackupEncryption;
$('#cache-backup-form').elements.include_client_borg_cache.onchange = renderCacheBackupHostOptions;
$('#cache-backup-client-scope').onchange = renderCacheBackupHostOptions;
toggleCacheBackupEncryption();
renderCacheBackupHostOptions();

$('#cache-backup-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const encrypted = form.get('encrypted') === 'on';
  const payload = {
    label: form.get('label') || '',
    encrypted,
    include_manager_borg_cache: form.get('include_manager_borg_cache') === 'on',
    include_client_borg_cache: form.get('include_client_borg_cache') === 'on',
    client_scope: form.get('client_scope') || 'all',
    client_host_ids: form.get('client_scope') === 'selected'
      ? [...event.target.querySelectorAll('#cache-backup-client-hosts option:checked')].map((option) => Number(option.value))
      : null,
    compression: form.get('compression') || 'standard',
    passphrase: encrypted ? form.get('passphrase') : null,
    passphrase_confirm: encrypted ? form.get('passphrase_confirm') : null,
  };
  try {
    state.managerBackupTask = await api('/cache-backups/start', {method: 'POST', body: JSON.stringify(payload)});
    renderManagerBackupTask();
    scheduleManagerBackupTaskPoll(250);
  } catch (error) {
    state.managerBackupTask = {backup_type: 'cache', status: 'failed', message: 'Cache-Backup konnte nicht gestartet werden.', error: error.message, percent: 0};
    renderManagerBackupTask();
    toast(error.message, true);
  }
};

$('#backup-upload-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const file = form.get('backup_file');
  const status = $('#backup-upload-status');
  if (!(file instanceof File) || !file.name || !file.size) {
    status.textContent = 'Bitte eine nicht leere Manager- oder Cache-Backup-Datei auswählen.';
    status.classList.remove('hidden'); status.classList.add('error-state');
    return;
  }
  const release = markButtonBusy(event.submitter, 'Backup wird hochgeladen …');
  status.textContent = 'Backup wird übertragen und serverseitig geprüft …';
  status.classList.remove('hidden', 'error-state');
  try {
    await api('/backups/upload', {
      method: 'POST',
      headers: {'Content-Type': 'application/octet-stream', 'X-BBM-Backup-Name': file.name},
      body: file,
    });
    status.textContent = `Backup „${file.name}“ wurde geprüft und übernommen.`;
    toast('Backup hochgeladen');
    event.target.reset();
    await refreshAreas(['backups']);
  } catch (error) {
    status.textContent = 'Backup konnte nicht hochgeladen werden: ' + error.message;
    status.classList.add('error-state');
    toast(error.message, true);
  } finally { release(); }
};


async function waitForManagerAfterRestore() {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const response = await fetch('/api/ready', {credentials: 'same-origin', cache: 'no-store'});
      if (response.ok) { location.reload(); return; }
    } catch { /* Container startet neu. */ }
  }
  const status = $('#backup-restore-status');
  status.textContent = 'Der automatische Neustart dauert ungewöhnlich lange. Containerstatus und Logs prüfen.';
  status.classList.add('error-state');
}

function renderClientCacheRestoreInventory(data) {
  const list = $('#client-cache-restore-list');
  const status = $('#client-cache-restore-status');
  if (!list || !status) return;
  if (!data?.included) {
    status.textContent = 'Dieses Cache-Archiv enthält keine Client-Borg-Caches.';
    status.classList.remove('hidden', 'error-state');
    list.innerHTML = '';
    return;
  }
  const sourceLabel = data.source_host_name ? ` · Quelle: ${data.source_host_name}` : '';
  status.textContent = `${Number(data.saved_count || 0)} Cache(s) gesichert · ${Number(data.security_saved_count || 0)} Sicherheitsstände gesichert · ${Number(data.warning_count || 0)} Warnung(en)${sourceLabel}`;
  status.classList.remove('hidden', 'error-state');
  list.innerHTML = (data.entries || []).length ? data.entries.map((item) => {
    const saved = item.status === 'saved';
    const label = saved ? 'gesichert' : item.status === 'missing' ? 'nicht vorhanden' : item.status === 'warning' ? 'nicht gesichert' : 'übersprungen';
    const badge = saved ? 'success' : item.status === 'missing' ? 'inactive' : 'warning';
    const size = saved && item.tar_bytes ? ` · ${formatBytes(item.tar_bytes)}` : '';
    const reason = item.reason ? `<small>${esc(item.reason)}</small>` : '';
    const securityLabel = item.security_status === 'saved' ? 'Security gesichert' : item.security_status === 'missing' ? 'Security fehlt' : item.security_status === 'unresolved' ? 'Security nicht eindeutig zugeordnet' : item.security_status ? 'Security übersprungen' : 'kein Security-Stand';
    const securityInfo = `<p><small>${esc(securityLabel)}${item.borg_repository_id ? ` · Borg-ID ${esc(item.borg_repository_id)}` : ''}</small></p>`;
    const targetHosts = sortedHosts(state.hosts.filter((host) => host.enabled && state.jobs.some((job) => Number(job.host_id) === Number(host.id) && Number(job.repository_id) === Number(item.repository_id))));
    const preferredTarget = targetHosts.some((host) => Number(host.id) === Number(item.host_id)) ? Number(item.host_id) : Number(targetHosts[0]?.id || 0);
    const targetSelect = saved
      ? `<label>Zielgerät<select id="client-cache-target-${Number(item.host_id)}-${Number(item.repository_id)}">${targetHosts.map((host) => `<option value="${Number(host.id)}"${Number(host.id) === preferredTarget ? ' selected' : ''}>${esc(host.name)}${Number(host.id) === Number(item.host_id) ? ' · ursprüngliches Gerät' : ''}</option>`).join('')}</select><small>Es werden nur Geräte angeboten, die demselben Repository zugeordnet sind.</small></label>`
      : '';
    const action = saved
      ? `<button class="secondary" type="button" data-client-cache-restore="${Number(item.host_id)}:${Number(item.repository_id)}"${targetHosts.length ? '' : ' disabled'}>Wiederherstellen</button>`
      : '';
    return `<div class="entity"><div><div class="entity-title"><h3>${esc(item.host_name)} · ${esc(item.repository_name)}</h3><span class="badge ${badge}">${label}</span></div><p><code>${esc(item.cache_path)}</code>${size}</p>${securityInfo}${reason}${targetSelect}</div><div class="actions">${action}</div></div>`;
  }).join('') : '<div class="empty">Keine Repository-Caches im Gerätearchiv enthalten.</div>';
  $$('[data-client-cache-restore]').forEach((button) => button.onclick = () => {
    const [sourceHostId, repositoryId] = button.dataset.clientCacheRestore.split(':').map(Number);
    restoreClientCacheFromBackup(sourceHostId, repositoryId, button);
  });
}

async function restoreClientCacheFromBackup(sourceHostId, repositoryId, button) {
  const form = $('#client-cache-restore-form');
  const name = form.elements.name.value;
  const passphrase = form.elements.passphrase.value || null;
  const item = state.clientCacheInventory?.entries?.find((entry) => Number(entry.host_id) === sourceHostId && Number(entry.repository_id) === repositoryId);
  const targetSelect = $(`#client-cache-target-${sourceHostId}-${repositoryId}`);
  const targetHostId = Number(targetSelect?.value || 0);
  const targetHost = state.hosts.find((host) => Number(host.id) === targetHostId);
  if (!targetHostId || !targetHost) { toast('Bitte ein gültiges Zielgerät auswählen', true); return; }
  const source = item ? `${item.host_name} / ${item.repository_name}` : `Gerät #${sourceHostId} / Repository #${repositoryId}`;
  const prompt = currentLanguage() === 'en'
    ? `Restore the client Borg cache from ${source} to ${targetHost.name}?

An existing target cache is renamed first and kept as a safety copy.`
    : `Client-Borg-Cache von ${source} auf Zielgerät ${targetHost.name} wiederherstellen?

Ein vorhandener Cache auf dem Zielgerät wird vorher als Sicherheitskopie umbenannt.`;
  if (!confirm(prompt)) return;
  const release = markButtonBusy(button, 'Client-Cache wird wiederhergestellt …');
  const status = $('#client-cache-restore-status');
  status.textContent = `Client-Cache wird auf ${targetHost.name} übertragen …`;
  status.classList.remove('hidden', 'error-state');
  try {
    const result = await api(`/backups/${encodeURIComponent(name)}/client-caches/${sourceHostId}/${repositoryId}/restore`, {
      method: 'POST',
      body: JSON.stringify({passphrase, target_host_id: targetHostId, confirm: true}),
    });
    status.textContent = result.previous_cache ? `${result.message} Vorheriger Cache: ${result.previous_cache}` : result.message;
    toast('Client-Borg-Cache wiederhergestellt');
  } catch (error) {
    status.textContent = 'Client-Cache konnte nicht wiederhergestellt werden: ' + error.message;
    status.classList.add('error-state');
    toast(error.message, true);
  } finally { release(); }
}

function selectedCacheBackup() {
  const name = $('#client-cache-restore-form')?.elements.name?.value;
  return state.backups.find((backup) => backup.name === name) || null;
}

function updateCacheRestoreControls() {
  const form = $('#client-cache-restore-form');
  if (!form) return;
  const backup = selectedCacheBackup();
  const managerButton = $('#manager-cache-restore-submit');
  const clientButton = form.querySelector('button[type="submit"]');
  const passphrase = form.elements.passphrase;
  if (managerButton) managerButton.disabled = !backup?.manifest?.borg_cache_included;
  if (clientButton) clientButton.disabled = !backup?.manifest?.client_borg_cache_included;
  if (passphrase) {
    passphrase.required = Boolean(backup?.encrypted);
    passphrase.placeholder = backup?.encrypted ? 'Passphrase erforderlich' : 'Nicht erforderlich';
  }
}

async function restoreManagerCacheFromSelectedBackup() {
  const form = $('#client-cache-restore-form');
  const backup = selectedCacheBackup();
  const status = $('#client-cache-restore-status');
  if (!form || !backup || !backup.manifest?.borg_cache_included) return;
  const prompt = currentLanguage() === 'en'
    ? `Really restore the manager Borg cache from ${backup.name}?\n\nThe current manager cache and Borg security state are kept as local safety copies first.`
    : `Manager-Borg-Cache aus ${backup.name} wirklich wiederherstellen?\n\nDer aktuelle Manager-Cache und Borg-Sicherheitsstatus werden vorher als lokale Sicherheitskopien erhalten.`;
  if (!confirm(prompt)) return;
  const button = $('#manager-cache-restore-submit');
  const release = markButtonBusy(button, 'Manager-Cache wird wiederhergestellt …');
  status.textContent = 'Cache-Backup wird authentifiziert und Manager-Cache wird wiederhergestellt …';
  status.classList.remove('hidden', 'error-state');
  try {
    const result = await api(`/backups/${encodeURIComponent(backup.name)}/manager-cache/restore`, {
      method: 'POST',
      body: JSON.stringify({passphrase: form.elements.passphrase.value || null, confirm: true}),
    });
    const previous = [result.previous_cache, result.previous_security].filter(Boolean).join(' · ');
    status.textContent = previous ? `${result.message} Sicherheitskopien: ${previous}` : result.message;
    toast('Manager-Borg-Cache wiederhergestellt');
  } catch (error) {
    status.textContent = 'Manager-Cache konnte nicht wiederhergestellt werden: ' + error.message;
    status.classList.add('error-state');
    toast(error.message, true);
  } finally { release(); updateCacheRestoreControls(); }
}

$('#manager-cache-restore-submit').onclick = restoreManagerCacheFromSelectedBackup;

$('#client-cache-restore-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const name = form.get('name');
  const status = $('#client-cache-restore-status');
  const release = markButtonBusy(event.submitter, 'Client-Caches werden gelesen …');
  status.textContent = 'Backup wird authentifiziert und Client-Cache-Liste gelesen …';
  status.classList.remove('hidden', 'error-state');
  try {
    state.clientCacheInventory = await api(`/backups/${encodeURIComponent(name)}/client-caches/inspect`, {
      method: 'POST',
      body: JSON.stringify({passphrase: form.get('passphrase') || null}),
    });
    renderClientCacheRestoreInventory(state.clientCacheInventory);
  } catch (error) {
    state.clientCacheInventory = null;
    $('#client-cache-restore-list').innerHTML = '';
    status.textContent = 'Client-Caches konnten nicht gelesen werden: ' + error.message;
    status.classList.add('error-state');
  } finally { release(); }
};

$('#client-cache-restore-form').elements.name.onchange = () => {
  state.clientCacheInventory = null;
  $('#client-cache-restore-list').innerHTML = '';
  $('#client-cache-restore-status').classList.add('hidden');
  updateCacheRestoreControls();
};

$('#backup-restore-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const name = form.get('name');
  const status = $('#backup-restore-status');
  if (!confirm(`Manager-Backup ${name} wirklich wiederherstellen? Die WebUI startet anschließend neu.`)) return;
  status.textContent = 'Backup wird geprüft und für die Wiederherstellung vorbereitet …';
  status.classList.remove('hidden', 'error-state');
  try {
    const result = await api(`/backups/${encodeURIComponent(name)}/restore`, {
      method: 'POST',
      body: JSON.stringify({
        passphrase: form.get('passphrase'),
        confirm: form.get('confirm') === 'on',
      }),
    });
    status.textContent = `${result.message} Sicherheitsbackup: ${result.safety_backup}`;
    stopViewRefresh();
    refreshInitialized = false;
    waitForManagerAfterRestore();
  } catch (error) {
    status.textContent = 'Wiederherstellung konnte nicht gestartet werden: ' + error.message;
    status.classList.add('error-state');
  }
};
$('#cleanup-expired-runs')?.addEventListener('click', () => cleanupRunHistory('expired'));
$('#cleanup-all-runs')?.addEventListener('click', () => cleanupRunHistory('all_finished'));

$('#notification-form').onsubmit = async (event) => {
  event.preventDefault();
  const release = markButtonBusy(event.submitter, 'Konfiguration wird gespeichert …');
  const status = $('#notification-form-status');
  status.classList.add('hidden');
  try {
    state.notifications = await api('/notifications/settings', {method: 'PUT', body: JSON.stringify(notificationPayload(event.target))});
    dirtyViews.delete('notifications');
    renderNotifications();
    toast('Benachrichtigungskonfiguration gespeichert');
  } catch (error) {
    status.textContent = error.message; status.classList.remove('hidden'); toast(error.message, true);
  } finally { release(); }
};
$('#test-notification-email').onclick = (event) => testNotification('email', event.currentTarget);
$('#test-notification-webhook').onclick = (event) => testNotification('webhook', event.currentTarget);
$('#test-notification-telegram').onclick = (event) => testNotification('telegram', event.currentTarget);
$('#refresh-notification-deliveries').onclick = () => refreshAreas(['notifications']);
$('#clear-notification-deliveries').onclick = async (event) => {
  if (!confirm('Benachrichtigungsprotokoll wirklich vollständig leeren?')) return;
  const release = markButtonBusy(event.currentTarget, 'Wird gelöscht …');
  try { await api('/notifications/deliveries', {method: 'DELETE'}); await refreshAreas(['notifications']); toast('Benachrichtigungsprotokoll geleert'); }
  catch (error) { toast(error.message, true); } finally { release(); }
};

$('#settings-form').elements.update_check_enabled.onchange = (event) => {
  $('#settings-form').elements.update_check_interval_hours.disabled = !event.target.checked;
  $('#check-updates-now').disabled = !event.target.checked || !state.settings?.update_check_enabled;
};
$('#check-updates-now').onclick = async (event) => {
  const release = markButtonBusy(event.currentTarget, currentLanguage() === 'en' ? 'Checking …' : 'Prüfe …');
  try {
    const status = await api('/update-status/check', {method: 'POST'});
    state.system.update_status = status;
    renderSystem();
    renderUpdateCheckInfo();
    toast(status.update_available ? (currentLanguage() === 'en' ? 'Update available' : 'Update verfügbar') : (currentLanguage() === 'en' ? 'Version current' : 'Version aktuell'));
  } catch (error) { toast(error.message, true); }
  finally { release(); }
};
$('#settings-form').elements.density.onchange = (event) => {
  document.body.classList.toggle('compact', event.target.value === 'compact');
};
$('#settings-form').elements.list_max_height.oninput = (event) => {
  const value = Math.min(1200, Math.max(240, Number(event.target.value) || 520));
  document.documentElement.style.setProperty('--list-max-height', value + 'px');
};
$('#settings-form').elements.header_network_enabled.onchange = () => syncHeaderNetworkSettingsUi();
$('#settings-form').elements.header_network_source.onchange = async () => {
  $$('[data-header-network-interface]').forEach((input) => { input.checked = false; });
  syncHeaderNetworkSettingsUi();
  await refreshHeaderNetworkInterfaceOptions(false);
};
$('#settings-form').elements.header_network_host_id.onchange = async () => {
  $$('[data-header-network-interface]').forEach((input) => { input.checked = false; });
  syncHeaderNetworkSettingsUi();
  await refreshHeaderNetworkInterfaceOptions(false);
};
$('#header-network-auto').onchange = () => syncHeaderNetworkSettingsUi();
$('#refresh-header-network-interfaces').onclick = async (event) => {
  const release = markButtonBusy(event.currentTarget, currentLanguage() === 'en' ? 'Loading …' : 'Lade …');
  try { await refreshHeaderNetworkInterfaceOptions(true); } finally { release(); syncHeaderNetworkSettingsUi(); }
};
$('#header-network-interface-list').onchange = (event) => {
  const input = event.target.closest?.('[data-header-network-interface]');
  if (!input || !input.checked) return;
  const configuredLimit = Math.max(1, Math.min(5, Number($('#settings-form').elements.header_network_max_interfaces?.value) || 3));
  const checked = $$('[data-header-network-interface]:checked');
  if (checked.length > configuredLimit) {
    input.checked = false;
    toast(currentLanguage() === 'en' ? `A maximum of ${configuredLimit} interfaces can be selected` : `Es können maximal ${configuredLimit} Interfaces ausgewählt werden`, true);
  }
};
$('#settings-form').elements.header_network_max_interfaces.onchange = (event) => {
  const limit = Math.max(1, Math.min(5, Number(event.target.value) || 3));
  const checked = $$('[data-header-network-interface]:checked');
  checked.slice(limit).forEach((input) => { input.checked = false; });
};
$('#settings-form').onsubmit = async (event) => {
  event.preventDefault(); const release = markButtonBusy(event.submitter, 'Wird gespeichert …'); setSyncState('Einstellungen werden gespeichert …', 'pending', true); const form = new FormData(event.target);
  const headerNetworkEnabled = form.get('header_network_enabled') === 'on';
  const headerNetworkSource = String(form.get('header_network_source') || 'manager');
  const headerNetworkHostId = form.get('header_network_host_id') ? Number(form.get('header_network_host_id')) : null;
  const headerNetworkInterfaces = $('#header-network-auto')?.checked ? [] : selectedHeaderNetworkInterfaces();
  if (headerNetworkEnabled && headerNetworkSource === 'host' && !headerNetworkHostId) {
    setSyncState('Einstellungen konnten nicht gespeichert werden', 'error');
    toast('Für die Interface-Anzeige muss ein Gerät ausgewählt werden', true);
    release();
    return;
  }
  if (headerNetworkEnabled && !$('#header-network-auto')?.checked && !headerNetworkInterfaces.length) {
    setSyncState('Einstellungen konnten nicht gespeichert werden', 'error');
    toast('Mindestens ein Interface auswählen oder automatische Auswahl aktivieren', true);
    release();
    return;
  }
  const payload = {appearance: state.settings.appearance || 'auto', density: form.get('density'), dashboard_recent_runs_limit: +form.get('dashboard_recent_runs_limit'), runs_list_limit: +form.get('runs_list_limit'), auto_refresh_seconds: +form.get('auto_refresh_seconds'), list_max_height: +form.get('list_max_height'), run_retention_days: +form.get('run_retention_days'), run_log_max_mib: +form.get('run_log_max_mib'), run_log_view_kib: +form.get('run_log_view_kib'), session_idle_timeout_seconds: Math.max(60, Number(form.get('session_idle_timeout_minutes') || 60) * 60), max_parallel_runs: +form.get('max_parallel_runs'), source_stats_parallel_limit: +form.get('source_stats_parallel_limit'), update_check_enabled: form.get('update_check_enabled') === 'on', update_check_interval_hours: +form.get('update_check_interval_hours'), mount_parallel_limits: collectMountParallelLimits(), external_storage_parallel_limits: collectExternalStorageParallelLimits(), repository_size_after_run: form.get('repository_size_after_run') === 'on', compact_after_prune: form.get('compact_after_prune') === 'on', storage_guard_enabled: form.get('storage_guard_enabled') === 'on', storage_guard_threshold_percent: +form.get('storage_guard_threshold_percent'), header_network_enabled: headerNetworkEnabled, header_network_source: headerNetworkSource, header_network_host_id: headerNetworkHostId, header_network_interfaces: headerNetworkInterfaces, header_network_max_interfaces: Number(event.target.elements.header_network_max_interfaces.value) || 3, header_network_interval_seconds: Number(event.target.elements.header_network_interval_seconds.value) || 5, exclude_templates: collectExcludeTemplates()};
  try { state.settings = await api('/settings', {method: 'PUT', body: JSON.stringify(payload)}); dirtyViews.delete('settings'); if (state.system) state.system.update_status = await api('/update-status'); state.headerNetwork = null; renderSettings(); renderSystem(); scheduleRefresh(); scheduleHeaderNetworkPoll(0); setSyncState('Einstellungen übernommen', 'success'); toast('Einstellungen gespeichert'); }
  catch (error) { setSyncState('Einstellungen konnten nicht gespeichert werden', 'error'); toast(error.message, true); }
  finally { release(); }
};
$('#runs-limit').onchange = async (event) => {
  if (!state.settings) return; state.settings.runs_list_limit = +event.target.value;
  try { state.settings = await api('/settings', {method: 'PUT', body: JSON.stringify(state.settings)}); loadRunsOnly(); }
  catch (error) { toast(error.message, true); }
};

const SORT_CONTROL_BINDINGS = [
  ['#dashboard-job-sort', 'dashboardJobs', () => renderDashboard(state.dashboard)],
  ['#job-sort', 'jobs', renderJobs], ['#repo-sort', 'repositories', renderRepos], ['#host-sort', 'hosts', renderHosts],
];
for (const [selector, key, render] of SORT_CONTROL_BINDINGS) {
  const control = $(selector);
  if (control) control.onchange = (event) => { saveSortPreference(key, event.target.value); render(); };
}

document.addEventListener('bbm-language-changed', (event) => {
  dateFormatter = createDateFormatter();
  loadHelpLanguage(event.detail?.language || currentLanguage());
  if (state.archiveData) renderArchives();
  if (hashView() === 'repositories') renderRepos();
  if (hashView() === 'releases') loadReleaseNotes();
});


async function resetUserTwoFactor(id) {
  const user = state.users.find((item) => Number(item.id) === Number(id));
  if (!user || !confirm(`Zwei-Faktor-Authentifizierung für ${user.username} wirklich zurücksetzen? Alle Sitzungen dieses Benutzers werden beendet.`)) return;
  await api(`/users/${id}/2fa/reset`, {method: 'POST'});
  toast('Zwei-Faktor-Authentifizierung zurückgesetzt');
  await refreshAreas(['users', 'security']);
}

async function renderTwoFactorDialog() {
  const dialog = $('#two-factor-dialog');
  const status = await api('/auth/2fa/status');
  $('#two-factor-dialog-status').textContent = status.enabled ? '2FA ist aktiv' : '2FA ist nicht eingerichtet';
  $('#two-factor-disabled-actions').classList.toggle('hidden', Boolean(status.enabled));
  $('#two-factor-enabled-actions').classList.toggle('hidden', !status.enabled);
  $('#two-factor-setup-details').classList.add('hidden');
  const qrCode = $('#two-factor-qr-code');
  if (qrCode) qrCode.removeAttribute('src');
  $('#two-factor-regenerated')?.classList.add('hidden');
  $('#two-factor-error').textContent = '';
  dialog.showModal();
}

$('#close-two-factor-dialog')?.addEventListener('click', () => $('#two-factor-dialog').close());
$('#start-two-factor-setup')?.addEventListener('click', async () => {
  const password = $('#two-factor-form').elements.current_password.value;
  $('#two-factor-error').textContent = '';
  try {
    const result = await api('/auth/2fa/setup', {method: 'POST', body: JSON.stringify({current_password: password})});
    $('#two-factor-secret').value = result.secret;
    $('#two-factor-uri').value = result.provisioning_uri;
    const qrCode = $('#two-factor-qr-code');
    if (!result.qr_code_data_uri || !String(result.qr_code_data_uri).startsWith('data:image/svg+xml;base64,')) {
      throw new Error('QR-Code konnte nicht erzeugt werden');
    }
    qrCode.src = result.qr_code_data_uri;
    $('#two-factor-recovery-codes').textContent = (result.recovery_codes || []).join('\n');
    $('#two-factor-setup-details').classList.remove('hidden');
    $('#two-factor-disabled-actions').classList.add('hidden');
    $('#two-factor-dialog-status').textContent = 'Authenticator einrichten und Code bestätigen';
  } catch (error) { $('#two-factor-error').textContent = error.message; }
});
$('#copy-two-factor-secret')?.addEventListener('click', () => {
  copyText($('#two-factor-secret').value, 'Authenticator-Schlüssel kopiert', 'Authenticator-Schlüssel').catch((error) => toast(error.message, true));
});
$('#copy-two-factor-recovery-codes')?.addEventListener('click', () => {
  copyText($('#two-factor-recovery-codes').textContent, 'Wiederherstellungscodes kopiert', 'Wiederherstellungscodes').catch((error) => toast(error.message, true));
});
$('#copy-two-factor-new-recovery-codes')?.addEventListener('click', () => {
  copyText($('#two-factor-new-recovery-codes').textContent, 'Wiederherstellungscodes kopiert', 'Neue Wiederherstellungscodes').catch((error) => toast(error.message, true));
});
$('#confirm-two-factor-setup')?.addEventListener('click', async () => {
  try {
    await api('/auth/2fa/confirm', {method: 'POST', body: JSON.stringify({code: $('#two-factor-confirm-code').value})});
    toast('Zwei-Faktor-Authentifizierung aktiviert. Bitte erneut anmelden.');
    await logout(false);
  } catch (error) { $('#two-factor-error').textContent = error.message; }
});
$('#regenerate-two-factor-codes')?.addEventListener('click', async () => {
  $('#two-factor-error').textContent = '';
  try {
    const result = await api('/auth/2fa/recovery-codes', {method: 'POST', body: JSON.stringify({
      current_password: $('#two-factor-disable-password').value,
      code: $('#two-factor-regenerate-code').value,
    })});
    $('#two-factor-new-recovery-codes').textContent = (result.recovery_codes || []).join('\n');
    $('#two-factor-regenerated').classList.remove('hidden');
    $('#two-factor-regenerate-code').value = '';
    toast('Neue Wiederherstellungscodes erstellt');
  } catch (error) { $('#two-factor-error').textContent = error.message; }
});
$('#disable-two-factor')?.addEventListener('click', async () => {
  if (!confirm('Zwei-Faktor-Authentifizierung wirklich deaktivieren?')) return;
  try {
    await api('/auth/2fa/disable', {method: 'POST', body: JSON.stringify({current_password: $('#two-factor-disable-password').value})});
    toast('Zwei-Faktor-Authentifizierung deaktiviert. Bitte erneut anmelden.');
    await logout(false);
  } catch (error) { $('#two-factor-error').textContent = error.message; }
});

function renderDatabaseMaintenance(data) {
  const status = $('#database-maintenance-status');
  const details = $('#database-maintenance-details');
  const cleanup = $('#cleanup-manager-database');
  if (!data?.supported) {
    status.textContent = 'Die Datenbankbereinigung ist nur für SQLite verfügbar.';
    cleanup.disabled = true;
    details.innerHTML = '';
    return;
  }
  const items = [
    ['Veraltete aktive Läufe', data.stale_active_runs],
    ['Verwaiste Mount-Einträge', data.stale_mount_rows],
    ['Verwaiste Repository-Zugänge', data.orphan_repository_access_rows],
    ['Verwaiste Geräteaktionen', data.orphan_host_action_rows],
    ['Verwaiste Benachrichtigungszustellungen', data.orphan_notification_deliveries],
    ['Zeitpläne mit ungültigen Zielen', data.schedule_rows_with_invalid_targets],
    ['Freie SQLite-Seiten', data.freelist_pages],
  ];
  status.textContent = data.vacuum_pending
    ? 'Die logische Bereinigung ist abgeschlossen. Der ausstehende SQLite-Neuaufbau wird beim nächsten Manager-Start vor Freigabe der WebUI ausgeführt.'
    : (data.changes_available ? 'Bereinigbare Einträge wurden gefunden.' : 'Keine verwaisten oder veralteten Einträge gefunden.');
  status.classList.toggle('warning-state', Boolean(data.changes_available));
  details.innerHTML = `<div class="table-scroll"><table class="data-table"><tbody>${items.map(([label, value]) => `<tr><th>${esc(label)}</th><td>${Number(value || 0)}</td></tr>`).join('')}<tr><th>Geschätzt freigebbarer Speicher</th><td>${formatBytes(Number(data.reclaimable_bytes_estimate || 0))}</td></tr></tbody></table></div>`;
  cleanup.disabled = !data.changes_available;
}

$('#inspect-manager-database')?.addEventListener('click', async (event) => {
  const release = markButtonBusy(event.currentTarget, 'Wird geprüft …');
  try { renderDatabaseMaintenance(await api('/system/database-maintenance')); }
  catch (error) { toast(error.message, true); }
  finally { release(); }
});
$('#cleanup-manager-database')?.addEventListener('click', async (event) => {
  if (!confirm('Manager-Datenbank sicher bereinigen? Vorher wird eine lokale SQLite-Sicherheitskopie erstellt.')) return;
  const release = markButtonBusy(event.currentTarget, 'Wird bereinigt …');
  try {
    const result = await api('/system/database-maintenance', {method: 'POST', body: JSON.stringify({confirm: true, create_safety_copy: true, vacuum: true})});
    renderDatabaseMaintenance(result.after);
    $('#database-maintenance-status').textContent = result.restart_required
      ? `Logische Bereinigung abgeschlossen. Sicherheitskopie: ${result.safety_copy || 'nicht erstellt'}. SQLite-Neuaufbau wird beim nächsten Manager-Start ausgeführt.`
      : `Bereinigung abgeschlossen. Sicherheitskopie: ${result.safety_copy || 'nicht erstellt'}`;
    toast(result.restart_required ? 'Bereinigt; Neustart für SQLite-Neuaufbau erforderlich' : 'Manager-Datenbank bereinigt');
  } catch (error) { toast(error.message, true); }
  finally { release(); }
});

const BBM_ACTION_HANDLERS = Object.freeze({
  removeEntity, action, showRun, resetRepositoryState, initRepository, compactRepository, goToView, goToRuns,
  toggleJobActions, cancelExecution, retryExecution, deleteExecution, refreshRepoSize, testRepository,
  clearRepositoryCache, setRepositoryEnabled, editHost, checkHostVersion, setHostEnabled, editHostSshAction, runHostSshAction, deleteHostSshAction, editRepository, copyRepositoryPublicKey, editJob, setJobEnabled,
  bootstrapJob, confirmRepositoryLocation, editSchedule, deleteSchedule, openRepositoryArchives,
  editUser, resetUserPassword, resetUserTwoFactor, deleteUser, showRepositoryDiagnostic, showRepositoryStatusDetails,
});

document.addEventListener('click', (event) => {
  const source = event.target instanceof Element ? event.target : null;
  const control = source?.closest('[data-bbm-action]');
  if (!control || control.disabled) return;
  const handler = BBM_ACTION_HANDLERS[control.dataset.bbmAction];
  if (typeof handler !== 'function') {
    console.error('Unbekannte BBM-Oberflächenaktion', control.dataset.bbmAction);
    return;
  }
  event.preventDefault();
  let args = [];
  try {
    args = JSON.parse(control.dataset.bbmArgs || '[]');
    if (!Array.isArray(args)) throw new TypeError('Aktionsargumente sind keine Liste');
  } catch (error) {
    console.error('Ungültige BBM-Oberflächenaktion', error);
    toast('Die Oberflächenaktion enthält ungültige Daten.', true);
    return;
  }
  try {
    const result = handler(...args);
    if (result && typeof result.catch === 'function') {
      result.catch((error) => {
        console.error('BBM-Oberflächenaktion fehlgeschlagen', error);
        toast(error?.message || 'Oberflächenaktion fehlgeschlagen', true);
      });
    }
  } catch (error) {
    console.error('BBM-Oberflächenaktion fehlgeschlagen', error);
    toast(error?.message || 'Oberflächenaktion fehlgeschlagen', true);
  }
});

Object.assign(window, {
  removeEntity, action, showRun, openActiveRun, resetRepositoryState, initRepository, compactRepository, goToView, goToRuns, toggleJobActions, cancelExecution, retryExecution, deleteExecution, cleanupRunHistory,
  refreshRepoSize, testRepository, clearRepositoryCache, setRepositoryEnabled, downloadBackup, deleteBackup, rotateControllerKey, editHost, setHostEnabled, editHostSshAction, runHostSshAction, deleteHostSshAction, editRepository, editJob, setJobEnabled, editSchedule, deleteSchedule, prepareRepositoryImport,
  openRepositoryArchives, archiveInfo, renameArchive, deleteArchive, deleteSelectedArchives, openArchiveBrowser, prepareRestore, exportBrowserSelection, editUser, resetUserPassword, resetUserTwoFactor, deleteUser,
  showRepositoryDiagnostic, showRepositoryStatusDetails,
});

state.runFilter = parseHashState().status;
goToView(hashView(), false);
scrollToHelpSection(parseHashState().section);
async function restoreBrowserSession() {
  try {
    const current = await verifyBrowserSession();
    if (loginInProgress || state.currentUser) return;
    state.currentUser = current;
    applyUserPreferences(false);
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
    applyUserPermissions();
    goToView(hashView(), false);
    if (current.must_change_password) { openPasswordDialog(true); return; }
    await loadAll();
    scheduleSystemHealthPoll(0);
    scheduleHeaderNetworkPoll(0);
  } catch (error) {
    if (!loginInProgress && !state.currentUser) {
      // Ohne Cookie und Reload-Token ist die Loginseite der normale Startzustand.
      // Ungültige Sitzungen und Fehler nach einem Login bleiben sichtbar.
      const detail = error instanceof ApiError && error.status === 401 && error.sessionState !== 'missing'
        ? `Sitzung konnte nicht wiederhergestellt werden: ${error.message}` : '';
      if (error instanceof ApiError && error.status === 401) storeReloadSessionToken('');
      showLoginScreen(detail);
    }
  }
}
restoreBrowserSession();

function syncManualMaintenanceOptions() { const form = $('#job-form'); if (!form) return; const prune = form.elements.manual_prune_after_backup; const compact = form.elements.manual_compact_after_prune; if (!prune || !compact) return; compact.disabled = !prune.checked; if (!prune.checked) compact.checked = false; }
$('#job-form').elements.manual_prune_after_backup.addEventListener('change', syncManualMaintenanceOptions);
syncManualMaintenanceOptions();
