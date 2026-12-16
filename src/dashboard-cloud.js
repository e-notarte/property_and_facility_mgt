import { supabase, supabaseConfigurationError } from './supabaseClient.js';

const STORAGE_KEYS = {
  readings: 'pm_soa_readings_v1',
  companies: 'pm_soa_companies_v1',
  meters: 'pm_soa_meters_v1',
  tariffs: 'pm_soa_tariffs_v1',
  spaces: 'pm_soa_spaces_v1',
  recycleBin: 'pm_soa_recycle_bin_v1',
  jobOrders: 'pm_jo_records_v1',
  buildingMaintenance: 'pm_building_maintenance_v1',
};
const PENDING_SYNC_KEY = 'pm_soa_cloud_sync_pending_v1';
const LAST_SYNCED_STATE_KEY = 'pm_soa_last_synced_cloud_state_v1';
const TABLE_NAME = 'property_management_state';
const WORKSPACE_ID = 'shared';
const dashboardReady = document.readyState === 'loading'
  ? new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
  : Promise.resolve();
const APPROVED_DOMAINS = new Set([
  'riibuilders.com',
  'riibuilders.com.ph',
  'rmrriibuilders.com',
  'rmrriibuilders.com.ph',
]);

let currentUser = null;
let cloudVersion = 0;
let saveTimer = null;
let saveQueue = Promise.resolve();
let writesBlocked = false;
let saveInProgress = false;
let deferredRemoteRecord = null;
let lastSaveError = '';
let startupOverlay = null;
let cloudErrorBanner = null;
let cloudSaveErrorMessage = '';
let realtimeErrorMessage = '';

function isApprovedEmail(email) {
  const domain = String(email || '').toLowerCase().split('@').pop();
  return APPROVED_DOMAINS.has(domain);
}

function notify(message, type) {
  if (typeof window.showToast === 'function') {
    window.showToast(message, type);
  } else {
    console.error(message);
  }
}

function getStartupOverlay() {
  if (!startupOverlay) {
    startupOverlay = document.createElement('div');
    startupOverlay.setAttribute('role', 'status');
    startupOverlay.setAttribute('aria-label', 'Loading dashboard');
    startupOverlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:10000',
      'display:grid',
      'place-content:center',
      'padding:32px',
      'background:#f8fafc',
      'color:#1e355f',
      'font:600 16px/1.5 Arial,sans-serif',
      'text-align:center',
    ].join(';');
    const spinner = document.createElement('span');
    spinner.setAttribute('aria-hidden', 'true');
    spinner.style.cssText = [
      'width:32px',
      'height:32px',
      'border:3px solid #dbeafe',
      'border-top-color:#1e355f',
      'border-radius:50%',
      'animation:pm-cloud-spin .8s linear infinite',
    ].join(';');
    const spinnerStyle = document.createElement('style');
    spinnerStyle.textContent = '@keyframes pm-cloud-spin { to { transform: rotate(360deg); } }';
    document.head.appendChild(spinnerStyle);
    startupOverlay.appendChild(spinner);
    document.body.appendChild(startupOverlay);
  }
  return startupOverlay;
}

function showStartupError(message) {
  const overlay = getStartupOverlay();
  overlay.setAttribute('role', 'alert');
  overlay.style.color = '#991b1b';
  overlay.textContent = message;
}

function clearStartupOverlay() {
  startupOverlay?.remove();
  startupOverlay = null;
}

function updateCloudErrorBanner() {
  const message = [cloudSaveErrorMessage, realtimeErrorMessage].filter(Boolean).join(' ');
  if (!message) {
    cloudErrorBanner?.remove();
    cloudErrorBanner = null;
    return;
  }

  if (!cloudErrorBanner) {
    cloudErrorBanner = document.createElement('div');
    cloudErrorBanner.setAttribute('role', 'alert');
    cloudErrorBanner.style.cssText = [
      'position:fixed',
      'top:12px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:9999',
      'max-width:min(720px,calc(100vw - 24px))',
      'padding:12px 16px',
      'border:1px solid #fca5a5',
      'border-radius:8px',
      'background:#fef2f2',
      'color:#991b1b',
      'font:600 14px/1.45 Arial,sans-serif',
      'box-shadow:0 4px 16px rgba(15,23,42,.16)',
    ].join(';');
    document.body.appendChild(cloudErrorBanner);
  }
  cloudErrorBanner.textContent = message;
}

function showCloudError(message) {
  cloudSaveErrorMessage = message;
  updateCloudErrorBanner();
}

function clearCloudError() {
  cloudSaveErrorMessage = '';
  updateCloudErrorBanner();
}

function showRealtimeError(message) {
  realtimeErrorMessage = message;
  updateCloudErrorBanner();
}

function clearRealtimeError() {
  realtimeErrorMessage = '';
  updateCloudErrorBanner();
}

function isValidWorkspaceState(state) {
  return state
    && Array.isArray(state.readings)
    && state.companies && typeof state.companies === 'object' && !Array.isArray(state.companies)
    && Array.isArray(state.meters)
    && state.tariffs && typeof state.tariffs === 'object' && !Array.isArray(state.tariffs)
    && Array.isArray(state.spaces)
    && (state.recycleBin === undefined || Array.isArray(state.recycleBin))
    && (state.jobOrders === undefined || (
      Array.isArray(state.jobOrders)
      && state.jobOrders.every((record) =>
        record
        && typeof record === 'object'
        && !Array.isArray(record)
        && typeof record.id === 'string'
        && typeof record.job_order_no === 'string'
        && (record.materials === undefined || (
          Array.isArray(record.materials)
          && record.materials.every((material) =>
            material && typeof material === 'object' && !Array.isArray(material)
          )
        ))
      )
    ))
    && (state.buildingMaintenance === undefined || (
      Array.isArray(state.buildingMaintenance)
      && state.buildingMaintenance.every((record) =>
        record
        && typeof record === 'object'
        && !Array.isArray(record)
        && typeof record.id === 'string'
        && Number.isInteger(record.source_row)
        && typeof record.department === 'string'
        && typeof record.maintenance_item === 'string'
        && typeof record.frequency === 'string'
        && typeof record.activity === 'string'
        && typeof record.service_approach === 'string'
        && (record.planned_date === null || typeof record.planned_date === 'string')
        && (record.actual_date === null || typeof record.actual_date === 'string')
        && typeof record.responsible_personnel === 'string'
        && typeof record.status === 'string'
        && typeof record.evaluation_rate === 'string'
        && typeof record.remarks === 'string'
      )
    ));
}

function normalizeWorkspaceState(state) {
  if (!isValidWorkspaceState(state)) {
    throw new Error('Supabase returned an invalid property-management data record.');
  }
  return {
    ...state,
    recycleBin: Array.isArray(state.recycleBin) ? state.recycleBin : [],
    jobOrders: Array.isArray(state.jobOrders) ? state.jobOrders : [],
  };
}

function cacheWorkspaceState(state) {
  const normalizedState = normalizeWorkspaceState(state);

  localStorage.setItem(STORAGE_KEYS.readings, JSON.stringify(normalizedState.readings));
  localStorage.setItem(STORAGE_KEYS.companies, JSON.stringify(normalizedState.companies));
  localStorage.setItem(STORAGE_KEYS.meters, JSON.stringify(normalizedState.meters));
  localStorage.setItem(STORAGE_KEYS.tariffs, JSON.stringify(normalizedState.tariffs));
  localStorage.setItem(STORAGE_KEYS.spaces, JSON.stringify(normalizedState.spaces));
  localStorage.setItem(STORAGE_KEYS.recycleBin, JSON.stringify(normalizedState.recycleBin));
  localStorage.setItem(STORAGE_KEYS.jobOrders, JSON.stringify(normalizedState.jobOrders));
  if (Array.isArray(normalizedState.buildingMaintenance)) {
    localStorage.setItem(STORAGE_KEYS.buildingMaintenance, JSON.stringify(normalizedState.buildingMaintenance));
  } else {
    localStorage.removeItem(STORAGE_KEYS.buildingMaintenance);
  }
}

function hasCachedWorkspaceState() {
  return Object.values(STORAGE_KEYS).some((key) => localStorage.getItem(key) !== null);
}

function hasPendingLocalChanges() {
  return localStorage.getItem(PENDING_SYNC_KEY) === 'true' && hasCachedWorkspaceState();
}

function readLastSyncedWorkspaceState() {
  const serialized = localStorage.getItem(LAST_SYNCED_STATE_KEY);
  if (!serialized) return null;

  let cached;
  try {
    cached = JSON.parse(serialized);
  } catch {
    throw new Error('The saved offline cloud snapshot is corrupted and cannot be used.');
  }

  const version = Number(cached?.version);
  if (!Number.isInteger(version) || version < 1 || !isValidWorkspaceState(cached.state)) {
    throw new Error('The saved offline cloud snapshot is invalid and cannot be used.');
  }
  return { version, state: normalizeWorkspaceState(cached.state) };
}

function persistLastSyncedWorkspaceState(state, version) {
  if (!Number.isInteger(Number(version)) || Number(version) < 1) {
    throw new Error('Unable to cache an invalid Supabase workspace snapshot.');
  }
  localStorage.setItem(LAST_SYNCED_STATE_KEY, JSON.stringify({
    version: Number(version),
    state: normalizeWorkspaceState(state),
  }));
}

function clearWorkspaceCache(savedRevision) {
  window.pmCloudNeedsInitialSave = false;
  window.pmCloudNeedsSync = false;
  if ((Number(window.pmBusinessDataRevision) || 0) !== savedRevision) return;

  Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
  localStorage.removeItem(PENDING_SYNC_KEY);
}

async function fetchWorkspaceState() {
  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('id, state, version')
    .eq('id', WORKSPACE_ID)
    .maybeSingle();

  if (error) throw new Error(`Unable to load Supabase data: ${error.message}`);
  return data;
}

async function saveWorkspaceState() {
  if (!window.pmCloudReady || writesBlocked) return;
  if (typeof window.pmCollectBusinessState !== 'function') {
    throw new Error('The dashboard data is not ready to sync.');
  }

  const savedRevision = Number(window.pmBusinessDataRevision) || 0;
  const state = window.pmCollectBusinessState();
  if (!isValidWorkspaceState(state)) {
    throw new Error('The dashboard data is invalid and was not synced.');
  }

  const updatedAt = new Date().toISOString();
  saveInProgress = true;
  try {
    if (cloudVersion === 0) {
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .insert({
          id: WORKSPACE_ID,
          state,
          version: 1,
          updated_at: updatedAt,
          updated_by: currentUser.id,
        })
        .select('version')
        .single();

      if (error) {
        if (error.code === '23505') {
          writesBlocked = true;
          throw new Error('Another user initialized the shared workspace. Reload the page to load their data.');
        }
        throw new Error(`Unable to save to Supabase: ${error.message}`);
      }
      cloudVersion = Number(data.version);
      persistLastSyncedWorkspaceState(state, cloudVersion);
      clearWorkspaceCache(savedRevision);
      return;
    }

    const { data, error } = await supabase
      .from(TABLE_NAME)
      .update({
        state,
        version: cloudVersion + 1,
        updated_at: updatedAt,
        updated_by: currentUser.id,
      })
      .eq('id', WORKSPACE_ID)
      .eq('version', cloudVersion)
      .select('version')
      .maybeSingle();

    if (error) throw new Error(`Unable to save to Supabase: ${error.message}`);
    if (!data) {
      writesBlocked = true;
      throw new Error('The shared data changed in another session. Reload to sync the latest version before editing further.');
    }
    cloudVersion = Number(data.version);
    persistLastSyncedWorkspaceState(state, cloudVersion);
    clearWorkspaceCache(savedRevision);
  } finally {
    saveInProgress = false;
    if (deferredRemoteRecord) {
      const record = deferredRemoteRecord;
      deferredRemoteRecord = null;
      handleRemoteWorkspaceRecord(record);
    }
  }
}

function applyRemoteWorkspaceRecord(record) {
  if (!record || record.id !== WORKSPACE_ID) return;

  const remoteVersion = Number(record.version);
  if (!Number.isInteger(remoteVersion) || remoteVersion < 1) {
    throw new Error('Supabase sent an invalid shared workspace version.');
  }
  if (remoteVersion <= cloudVersion) return;
  if (!isValidWorkspaceState(record.state)) {
    throw new Error('Supabase sent an invalid property-management data record.');
  }
  if (hasPendingLocalChanges()) {
    const alreadyBlocked = writesBlocked;
    writesBlocked = true;
    const message = 'Shared data changed on another PC while this device has unsynced edits. Export a registry backup before reloading.';
    showCloudError(message);
    if (!alreadyBlocked) notify(message, 'danger');
    return;
  }

  persistLastSyncedWorkspaceState(record.state, remoteVersion);
  cacheWorkspaceState(record.state);
  if (window.pmDashboardReady) {
    if (typeof window.pmApplyBusinessState !== 'function') {
      throw new Error('The dashboard could not apply the shared Supabase data.');
    }
    window.pmApplyBusinessState(record.state);
    clearWorkspaceCache(Number(window.pmBusinessDataRevision) || 0);
  }

  cloudVersion = remoteVersion;
  writesBlocked = false;
  lastSaveError = '';
  clearCloudError();
  notify('Shared data updated from another PC.', 'info');
}

function handleRemoteWorkspaceRecord(record) {
  if (saveInProgress) {
    if (!deferredRemoteRecord || Number(record?.version) > Number(deferredRemoteRecord.version)) {
      deferredRemoteRecord = record;
    }
    return;
  }

  try {
    applyRemoteWorkspaceRecord(record);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Unable to apply a Supabase update.', error);
    showRealtimeError(`Live update could not be applied. ${message}`);
  }
}

function refreshWorkspaceFromCloud() {
  if (!navigator.onLine) return Promise.resolve();
  fetchWorkspaceState()
    .then(handleRemoteWorkspaceRecord)
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Unable to refresh Supabase data.', error);
      showRealtimeError(`Unable to check for shared updates. ${message}`);
    });
}

function subscribeToWorkspaceChanges() {
  try {
    supabase
      .channel(`property-management-${WORKSPACE_ID}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: TABLE_NAME,
        filter: `id=eq.${WORKSPACE_ID}`,
      }, (payload) => {
        if (payload.eventType === 'DELETE') {
          showRealtimeError('The shared workspace row was deleted. Contact your Supabase administrator.');
          return;
        }
        handleRemoteWorkspaceRecord(payload.new);
      })
      .subscribe((status, error) => {
        if (status === 'SUBSCRIBED') {
          clearRealtimeError();
          refreshWorkspaceFromCloud();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          const detail = error?.message ? ` ${error.message}` : '';
          showRealtimeError(`Live updates are disconnected; reload to check for newer shared data.${detail}`);
          if (error) console.error('Supabase Realtime subscription failed.', error);
        }
      });

    window.setInterval(() => {
      if (!navigator.onLine) return;
      if (hasPendingLocalChanges() || window.pmCloudNeedsInitialSave || window.pmCloudNeedsSync) {
        handleOnline();
      } else {
        refreshWorkspaceFromCloud();
      }
    }, 30000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Unable to subscribe to Supabase Realtime.', error);
    showRealtimeError(`Live updates could not be started. ${message}`);
  }
}

function reportSaveError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message === lastSaveError) return;
  lastSaveError = message;
  console.error('Supabase save failed.', error);
  const statusMessage = writesBlocked
    ? `${message} Changes on this device were not uploaded; export a registry backup before reloading.`
    : `Unable to save to Supabase. Changes remain on this device and will retry after reconnect or your next edit. ${message}`;
  showCloudError(statusMessage);
  notify(statusMessage, 'danger');
}

function queueCloudSave() {
  if (!window.pmCloudReady || writesBlocked) return;
  if (!hasPendingLocalChanges() && !window.pmCloudNeedsInitialSave && !window.pmCloudNeedsSync) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveQueue = saveQueue
      .then(saveWorkspaceState)
      .then(() => {
        lastSaveError = '';
        clearCloudError();
        notify('Changes saved to Supabase.', 'success');
      })
      .catch(reportSaveError);
  }, 600);
}

function blockWritesForCloudConflict(message) {
  writesBlocked = true;
  const statusMessage = `${message} Local edits were not uploaded; export a registry backup before reloading.`;
  showCloudError(statusMessage);
  notify(statusMessage, 'danger');
}

async function handleOnline() {
  if (!window.pmCloudReady || !currentUser || writesBlocked || saveInProgress) return;

  try {
    const record = await fetchWorkspaceState();
    const pendingLocalChanges = hasPendingLocalChanges();
    const baseline = readLastSyncedWorkspaceState();
    clearRealtimeError();

    if (pendingLocalChanges) {
      if (record && (!baseline || Number(record.version) !== baseline.version)) {
        blockWritesForCloudConflict('Shared data changed while this device was offline.');
        return;
      }
      if (!record && baseline) {
        blockWritesForCloudConflict('The shared workspace was deleted while this device was offline.');
        return;
      }

      cloudVersion = record ? Number(record.version) : 0;
      window.pmCloudNeedsSync = Boolean(record);
      window.pmCloudNeedsInitialSave = !record;
      queueCloudSave();
      return;
    }

    if (record) {
      handleRemoteWorkspaceRecord(record);
    } else {
      cloudVersion = 0;
      window.pmCloudNeedsInitialSave = true;
      queueCloudSave();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Unable to reconcile offline changes with Supabase.', error);
    showRealtimeError(`Cloud sync is still unavailable. Local edits remain saved on this device. ${message}`);
  }
}

function clearLocalSensitiveCache() {
  Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
  localStorage.removeItem(PENDING_SYNC_KEY);
  localStorage.removeItem(LAST_SYNCED_STATE_KEY);
  sessionStorage.removeItem('property-management-authenticated');
  sessionStorage.removeItem('property-management-auth-mode');
  sessionStorage.removeItem('property-management-email');
}

window.pmClearLocalSensitiveCache = clearLocalSensitiveCache;

async function initializeCloudWorkspace() {
  // Remove legacy insecure local-auth session flags; require a verified Supabase session
  sessionStorage.removeItem('property-management-authenticated');
  sessionStorage.removeItem('property-management-auth-mode');

  getStartupOverlay();
  if (!supabase) throw new Error(supabaseConfigurationError);

  window.pmSupabaseClient = supabase;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(`Unable to verify your Supabase session: ${sessionError.message}`);

  const session = sessionData.session;
  if (!session) {
    clearLocalSensitiveCache();
    clearStartupOverlay();
    window.location.replace('./index.html');
    return;
  }

  let verifiedUser = session.user;
  if (navigator.onLine) {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user) {
      await supabase.auth.signOut().catch(() => {});
      clearLocalSensitiveCache();
      clearStartupOverlay();
      window.location.replace('./index.html');
      return;
    }
    verifiedUser = userData.user;
  }

  if (!isApprovedEmail(verifiedUser.email)) {
    const { error } = await supabase.auth.signOut();
    clearLocalSensitiveCache();
    if (error) throw new Error(`Unable to sign out this unauthorized account: ${error.message}`);
    clearStartupOverlay();
    window.location.replace('./index.html');
    return;
  }

  currentUser = verifiedUser;
  window.pmUserEmail = currentUser.email;
  sessionStorage.setItem('property-management-email', currentUser.email);
  document.documentElement.classList.add('pm-auth-verified');

  supabase.auth.onAuthStateChange((event, nextSession) => {
    if (event === 'SIGNED_OUT' || !nextSession) {
      document.documentElement.classList.remove('pm-auth-verified');
      clearLocalSensitiveCache();
      window.location.replace('./index.html');
    }
  });

  await dashboardReady;
  const pendingLocalChanges = hasPendingLocalChanges();
  let record = null;
  let cloudUnavailable = false;
  try {
    record = await fetchWorkspaceState();
  } catch (error) {
    const baseline = readLastSyncedWorkspaceState();
    cloudUnavailable = true;
    cloudVersion = baseline ? baseline.version : 0;

    if (baseline && !pendingLocalChanges) {
      window.pmApplyBusinessState(baseline.state);
      if (!Array.isArray(baseline.state.buildingMaintenance)) {
        window.pmCloudNeedsSync = true;
        localStorage.setItem(PENDING_SYNC_KEY, 'true');
      }
    } else if (pendingLocalChanges) {
      window.pmCloudNeedsSync = Boolean(baseline);
      window.pmCloudNeedsInitialSave = false;
    }
    console.warn('Supabase is unavailable; continuing with local property data.', error);
  }

  if (!cloudUnavailable) {
    if (record) {
      cloudVersion = Number(record.version);
      if (!Number.isInteger(cloudVersion) || cloudVersion < 1) {
        throw new Error('The Supabase workspace has an invalid version.');
      }
      if (pendingLocalChanges) {
        const baseline = readLastSyncedWorkspaceState();
        if (!baseline || baseline.version !== cloudVersion) {
          blockWritesForCloudConflict('Shared data changed or has no known local baseline.');
        } else {
          window.pmCloudNeedsSync = true;
          window.pmCloudNeedsInitialSave = false;
        }
      } else {
        persistLastSyncedWorkspaceState(record.state, cloudVersion);
        cacheWorkspaceState(record.state);
        if (typeof window.pmApplyBusinessState !== 'function') {
          throw new Error('The dashboard could not apply the shared Supabase data.');
        }
        window.pmApplyBusinessState(record.state);
        window.pmCloudNeedsSync = !Array.isArray(record.state.buildingMaintenance);
        window.pmCloudNeedsInitialSave = false;
      }
    } else {
      const baseline = readLastSyncedWorkspaceState();
      if (pendingLocalChanges && baseline) {
        blockWritesForCloudConflict('The shared workspace was deleted while this device had unsynced edits.');
      } else {
        window.pmCloudNeedsInitialSave = true;
        window.pmCloudNeedsSync = false;
        window.pmCloudHadLocalData = hasCachedWorkspaceState();
      }
    }
  }

  window.pmCloudReady = true;
  window.queuePropertyManagementCloudSave = queueCloudSave;
  window.addEventListener('online', handleOnline);

  if (window.pmCloudNeedsInitialSave || window.pmCloudNeedsSync) {
    const syncingPendingChanges = window.pmCloudNeedsSync;
    const importingLocalData = window.pmCloudNeedsInitialSave && window.pmCloudHadLocalData;
    try {
      await saveWorkspaceState();
      notify(
        syncingPendingChanges
          ? 'Pending browser changes were synchronized to Supabase.'
          : importingLocalData
            ? 'Existing browser data was imported into Supabase.'
            : 'Initial property-management data was saved to Supabase.',
        'success',
      );
    } catch (error) {
      reportSaveError(error);
    }
  } else if (cloudUnavailable) {
    const message = 'Supabase is unavailable. The dashboard is using its last local snapshot; edits will sync when the connection returns.';
    showRealtimeError(message);
    notify(message, 'warning');
  } else {
    clearWorkspaceCache(Number(window.pmBusinessDataRevision) || 0);
  }
  clearStartupOverlay();
  subscribeToWorkspaceChanges();
}

initializeCloudWorkspace().catch((error) => {
  console.error('Supabase initialization failed.', error);
  showStartupError(`Unable to connect to Supabase. ${error.message} Reload after fixing the configuration or database setup.`);
});
