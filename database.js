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

const DB_KEY = 'vienna_people_db_v2';

function seedDatabase(){
  return {
    employees: EMPLOYEES.map(e => ({ ...e })),
    changeLogs: CHANGELOGS.map(l => ({ ...l })),
    batches: BATCHES.map(b => ({ ...b, employees: b.employees.map(e => ({ ...e })) })),
    unbatched: UNBATCHED.map(e => ({ ...e })),
    funnel: FUNNEL.map(f => ({ ...f })),
    stops: STOPS.map(s => ({ ...s })),
    partners: PARTNERS.map(p => ({ ...p })),
    pendingRequests: [],
    attendance: {},
    logSeq: 2000,
    stopSeq: Math.max(...STOPS.map(s => s.id)),
    partnerSeq: PARTNERS.length ? Math.max(...PARTNERS.map(p => p.id)) : 0
  };
}

function loadDatabase(){
  try {
    const raw = localStorage.getItem(DB_KEY);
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
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
  } catch (err) {
    console.warn('Could not save to this browser\'s local storage', err);
  }
}

async function exportDatabase(){
  const ok = await saveFile('database.json', JSON.stringify(DB, null, 2));
  if (ok) toast('database.json saved — keep it next to index.html, app.js and data.js');
}

function importDatabaseFile(file){
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      ['employees','changeLogs','batches','unbatched','funnel','stops','partners','pendingRequests','attendance']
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
