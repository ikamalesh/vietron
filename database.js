/* ======================================================================
   Vienna people systems — local database file
   ------------------------------------------------------------------
   This is the "database" for the prototype. It's a static site (plain
   HTML/CSS/JS), so there's no server — this file is what makes it
   remember changes.

   How it works:
   - The first time anyone opens the page in a given browser, it seeds
     itself from the real data in data.js (285 onboarded employees).
   - After that, every change (edits, new rosters, new stops,
     attendance, requests...) is saved automatically into THAT
     BROWSER's local storage, so closing and reopening the page keeps
     the data.
   - "Export DB" (top bar) downloads the current data as database.json —
     send that to the dev team as a real example of the data shape, or
     use it to carry data to another computer/browser.
   - "Import DB" loads a database.json file back in (overwrites what's
     currently saved in that browser).

   Local storage is per-browser, per-computer/device — it does NOT sync
   between visitors to the GitHub Pages site, and does NOT sync between
   your laptop and a colleague's. Everyone who opens the page starts
   from the same real seed data in data.js; from there, use Export/
   Import to move data around until there's a real backend.
   ====================================================================== */

const DB_BASE_KEY = 'vienna_people_db_v2';
const DB_POINTER_KEY = 'vienna_people_db_pointer';
// The database can be rotated onto a brand-new storage key (keeping the
// old one untouched) whenever a bulk delete needs to clear the working
// copy without erasing what a browser already holds under an older key.
function getCurrentDbKey(){
  try { return localStorage.getItem(DB_POINTER_KEY) || DB_BASE_KEY; } catch(err){ return DB_BASE_KEY; }
}
function rotateDbKey(){
  const rand = Math.random().toString(36).slice(2,8);
  const newKey = DB_BASE_KEY + '_' + rand;
  try { localStorage.setItem(DB_POINTER_KEY, newKey); } catch(err){}
  return newKey;
}

function seedDatabase(){
  return {
    employees: EMPLOYEES.map(e => ({ ...e })),
    changeLogs: CHANGELOGS.map(l => ({ ...l })),
    batches: BATCHES.map(b => ({ ...b, employees: b.employees.map(e => ({ ...e })) })),
    unbatched: UNBATCHED.map(e => ({ ...e })),
    funnel: FUNNEL.map(f => ({ ...f })),
    stops: STOPS.map(s => ({ ...s })),
    partners: PARTNERS.map(p => ({ ...p })),
    categories: [...CATEGORIES],
    shifts: [...SHIFTS],
    statuses: [...STATUSES],
    pendingRequests: [],
    attendance: {},
    logSeq: 2000,
    stopSeq: Math.max(...STOPS.map(s => s.id)),
    partnerSeq: PARTNERS.length ? Math.max(...PARTNERS.map(p => p.id)) : 0
  };
}

function loadDatabase(){
  try {
    const raw = localStorage.getItem(getCurrentDbKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      // Fill in anything a newer version of this prototype added (like
      // "partners") that isn't in an older saved database yet, without
      // touching what's already there.
      const fresh = seedDatabase();
      Object.keys(fresh).forEach(k => { if (parsed[k] === undefined) parsed[k] = fresh[k]; });
      return parsed;
    }
  } catch (err) {
    console.warn('Could not read the saved database, starting from the real seed data', err);
  }
  return seedDatabase();
}

let DB = loadDatabase();

function persist(){
  try {
    localStorage.setItem(getCurrentDbKey(), JSON.stringify(DB));
  } catch (err) {
    console.warn('Could not save to this browser\'s local storage', err);
  }
  scheduleGithubPush();
}

/* ======================================================================
   GitHub shared database
   ------------------------------------------------------------------
   Optional layer on top of the local copy above. When connected, this
   mirrors the local database to a database.json file in the same GitHub
   repo this site is hosted from, so everyone who opens the page sees the
   same data instead of each browser keeping its own private copy.

   Reading database.json needs no credentials — this repo is public, so
   anyone's browser can fetch the shared file directly.

   WRITING needs a GitHub token (Contents: Read and write, scoped to only
   this one repo). That token is never stored in any file in this
   repository — it is entered once per browser via "Connect GitHub" in the
   top bar and kept only in that browser's local storage. A browser with
   no token can still see everyone else's shared data; it just can't push
   its own changes until one is entered.
   ====================================================================== */
const GH_OWNER = 'ikamalesh';
const GH_REPO = 'vietron';
const GH_BRANCH = 'main';
const GH_DB_PATH = 'database.json';
const GH_TOKEN_KEY = 'vienna_github_write_token';
const GH_SHA_KEY = 'vienna_github_last_sha';

function ghGetToken(){ try { return localStorage.getItem(GH_TOKEN_KEY) || ''; } catch(err){ return ''; } }
function ghSetToken(t){
  try { if (t) localStorage.setItem(GH_TOKEN_KEY, t); else localStorage.removeItem(GH_TOKEN_KEY); } catch(err){}
}
function ghGetLastSha(){ try { return localStorage.getItem(GH_SHA_KEY) || ''; } catch(err){ return ''; } }
function ghSetLastSha(sha){
  try { if (sha) localStorage.setItem(GH_SHA_KEY, sha); else localStorage.removeItem(GH_SHA_KEY); } catch(err){}
}

// UTF-8 safe base64 helpers (GitHub's API moves file content as base64).
function ghEncodeBase64(str){ return btoa(unescape(encodeURIComponent(str))); }
function ghDecodeBase64(b64){ return decodeURIComponent(escape(atob(b64.replace(/\n/g, '')))); }

let githubSync = { state: 'idle', message: 'Starting…', dirty: false };
function setGithubStatus(state, message){
  githubSync.state = state;
  githubSync.message = message;
  if (typeof renderGithubStatus === 'function') { try { renderGithubStatus(githubSync); } catch(err){} }
}

function ghApiHeaders(){
  const h = { 'Accept': 'application/vnd.github+json' };
  const t = ghGetToken();
  if (t) h['Authorization'] = 'Bearer ' + t;
  return h;
}

async function ghFetchRemote(){
  const url = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${GH_DB_PATH}?ref=${GH_BRANCH}&_=${Date.now()}`;
  const res = await fetch(url, { headers: ghApiHeaders(), cache: 'no-store' });
  if (res.status === 404) return { notFound: true };
  if (!res.ok) throw new Error('GitHub read failed: ' + res.status);
  const json = await res.json();
  return { data: JSON.parse(ghDecodeBase64(json.content)), sha: json.sha };
}

async function ghPushRemote(dbObject, baseSha){
  const token = ghGetToken();
  if (!token) return { ok:false, reason:'no-token' };
  const url = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${GH_DB_PATH}`;
  const body = {
    message: 'Update database.json from Vienna dashboard',
    content: ghEncodeBase64(JSON.stringify(dbObject, null, 2)),
    branch: GH_BRANCH
  };
  if (baseSha) body.sha = baseSha;
  let res;
  try {
    res = await fetch(url, {
      method: 'PUT',
      headers: { ...ghApiHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch(err) {
    return { ok:false, reason:'network' };
  }
  if (res.status === 409 || res.status === 422) return { ok:false, reason:'conflict' };
  if (res.status === 401 || res.status === 403) return { ok:false, reason:'auth' };
  if (!res.ok) return { ok:false, reason:'error', status: res.status };
  const json = await res.json();
  return { ok:true, sha: json.content.sha };
}

let ghPushTimer = null;
function scheduleGithubPush(){
  githubSync.dirty = true;
  if (!ghGetToken()) { setGithubStatus('no-token', 'Not connected — saved to this browser only'); return; }
  setGithubStatus('pending', 'Unsaved changes…');
  if (ghPushTimer) clearTimeout(ghPushTimer);
  ghPushTimer = setTimeout(runGithubPush, 3000);
}

async function runGithubPush(){
  if (!ghGetToken()) { setGithubStatus('no-token', 'Not connected — saved to this browser only'); return; }
  setGithubStatus('saving', 'Saving to GitHub…');
  try {
    // Always re-check the latest sha right before writing, so a save made
    // elsewhere since we last looked doesn't get silently overwritten.
    const latest = await ghFetchRemote();
    const remoteSha = latest.notFound ? null : latest.sha;
    const knownSha = ghGetLastSha();
    if (remoteSha && knownSha && remoteSha !== knownSha) {
      setGithubStatus('conflict', 'Someone else saved changes — resolve to continue');
      if (typeof showGithubConflict === 'function') showGithubConflict(latest.data, remoteSha);
      return;
    }
    const result = await ghPushRemote(DB, remoteSha);
    if (result.ok) {
      ghSetLastSha(result.sha);
      githubSync.dirty = false;
      setGithubStatus('saved', 'Saved to GitHub');
    } else if (result.reason === 'conflict') {
      try {
        const fresh = await ghFetchRemote();
        setGithubStatus('conflict', 'Someone else saved changes — resolve to continue');
        if (typeof showGithubConflict === 'function') showGithubConflict(fresh.data, fresh.sha);
      } catch(err) { setGithubStatus('error', 'Could not reach GitHub to resolve a conflict'); }
    } else if (result.reason === 'auth') {
      setGithubStatus('error', 'GitHub token rejected — reconnect in GitHub settings');
    } else {
      setGithubStatus('error', 'Could not save to GitHub — will retry');
      ghPushTimer = setTimeout(runGithubPush, 15000);
    }
  } catch (err) {
    setGithubStatus('offline', 'Offline — saved to this browser only, will retry');
    ghPushTimer = setTimeout(runGithubPush, 15000);
  }
}

function adoptRemoteDatabase(remoteData, sha){
  try { localStorage.setItem(getCurrentDbKey(), JSON.stringify(remoteData)); } catch(err){}
  ghSetLastSha(sha);
  location.reload();
}

function loadTheirsFromConflict(remoteData, sha){ adoptRemoteDatabase(remoteData, sha); }

async function keepMineFromConflict(remoteSha){
  setGithubStatus('saving', 'Saving your version…');
  const result = await ghPushRemote(DB, remoteSha);
  if (result.ok) {
    ghSetLastSha(result.sha);
    githubSync.dirty = false;
    setGithubStatus('saved', 'Saved to GitHub');
  } else {
    setGithubStatus('error', 'Could not save — try again');
  }
}

async function githubBootSync(){
  setGithubStatus('loading', 'Checking GitHub for the latest data…');
  try {
    const remote = await ghFetchRemote();
    if (remote.notFound) {
      setGithubStatus(ghGetToken() ? 'no-remote' : 'no-token', 'No shared database on GitHub yet');
      return;
    }
    const knownSha = ghGetLastSha();
    if (!knownSha) {
      // First time this browser has ever synced — adopt the shared copy.
      adoptRemoteDatabase(remote.data, remote.sha);
      return;
    }
    if (remote.sha === knownSha) {
      setGithubStatus(ghGetToken() ? 'saved' : 'no-token',
        ghGetToken() ? 'Up to date with GitHub' : 'Viewing shared data (connect to save changes)');
      return;
    }
    // The shared copy moved on since this browser last saw it.
    if (!githubSync.dirty) {
      adoptRemoteDatabase(remote.data, remote.sha);
    } else if (typeof showGithubConflict === 'function') {
      setGithubStatus('conflict', 'Someone else saved changes — resolve to continue');
      showGithubConflict(remote.data, remote.sha);
    }
  } catch (err) {
    setGithubStatus('offline', "Could not reach GitHub — showing this browser's saved copy");
  }
}

githubBootSync();

async function exportDatabase(){
  const ok = await saveFile('database.json', JSON.stringify(DB, null, 2));
  if (ok) toast('database.json saved — keep it next to index.html, app.js and data.js');
}

function importDatabaseFile(file){
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      ['employees','changeLogs','batches','unbatched','funnel','stops','partners','categories','shifts','statuses','pendingRequests','attendance']
        .forEach(k => { if (parsed[k] !== undefined) DB[k] = parsed[k]; });
      if (typeof parsed.logSeq === 'number') DB.logSeq = parsed.logSeq;
      if (typeof parsed.stopSeq === 'number') DB.stopSeq = parsed.stopSeq;
      if (typeof parsed.partnerSeq === 'number') DB.partnerSeq = parsed.partnerSeq;
      persist();
      toast('Database imported — reloading…');
      setTimeout(() => location.reload(), 700);
    } catch (err) {
      toast("That didn't look like a database.json file");
    }
  };
  reader.readAsText(file);
}
