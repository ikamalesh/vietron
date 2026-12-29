/* ======================================================================
   Vienna people systems — click-through prototype
   State now lives in DB (see database.js), which is saved to this
   browser's local storage after every change, and can be exported to /
   imported from a database.json file.
   Data below is sampled from the Onboarded Employees workbook.
   ====================================================================== */

let logs = DB.changeLogs;
let employees = DB.employees;
let batches = DB.batches;
let unbatched = DB.unbatched;
let pendingRequests = DB.pendingRequests;
let transSelected = new Set();
let transSortKey = null, transSortDir = 1;
let opsSortKey = null, opsSortDir = 1;
let lastTransClickIdx = null;
let currentTransRows = [];
let currentEmployee = null;
let logSeq = DB.logSeq;
let funnel = DB.funnel;
let funnelSelected = new Set();
let lastFunnelClickIdx = null;
let currentFunnelRows = [];
let rosterViewMode = 'card';
let stops = DB.stops;
let stopSeq = DB.stopSeq;
let attendance = DB.attendance;
let partners = DB.partners;
let partnerSeq = DB.partnerSeq;
let currentPartner = null;
const ATT_STATUSES = ['Present','Absent','Late','On leave'];

function parseDoj(d){
  if(!d) return new Date(0);
  const [dd,mm,yyyy] = d.split('/');
  return new Date(+yyyy, (mm||1)-1, dd||1);
}

function formatDojToday(){
  const d = new Date();
  const dd = String(d.getDate()).padStart(2,'0');
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._tm);
  t._tm = setTimeout(()=>t.classList.remove('show'),2600);
}

function statusPillClass(s){
  s = (s||'').toLowerCase();
  if(s==='active') return 'active';
  if(s==='in-active'||s==='inactive') return 'inactive';
  if(s==='quit') return 'quit';
  if(s==='terminated') return 'terminated';
  return 'pending';
}

function catBadge(cat){
  const cls = cat==='Shiftleads' ? 'cat-badge lead' : 'cat-badge';
  return `<span class="${cls}">${cat}</span>`;
}

function addLog({candidateNo,name,changeType,previous,newVal,reason,user}){
  logSeq++;
  DB.logSeq = logSeq;
  const now = new Date();
  const d = now.toISOString().slice(0,10);
  const t = now.toTimeString().slice(0,5);
  logs.unshift({
    logId:'L'+logSeq, datetime:`${d} ${t}`, candidateNo, name,
    changeType, previous, new:newVal, effectiveDate:d, reason, user
  });
  persist();
}

/* ---------------- file saving (artifact "downloads" capability, with a plain-browser fallback) ---------------- */
async function saveFile(filename, data){
  try{
    if(window.claude && window.claude.use){
      const downloads = await window.claude.use('downloads');
      if(downloads){
        await downloads.save({filename, data});
        return true;
      }
    }
  }catch(err){
    // not running inside the artifact frame, or the viewer declined/this view can't use it — fall through
  }
  try{
    const blob = data instanceof Blob ? data : new Blob([data]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 4000);
    return true;
  }catch(err2){
    toast("Couldn't save the file in this browser");
    return false;
  }
}

/* ---------------- prototype switcher ---------------- */
document.querySelectorAll('#protobar .swbtn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('#protobar .swbtn').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    const app = btn.dataset.app;
    // set inline style directly (beats the #app-ops/#app-portal id rules' own display property)
    document.getElementById('app-ops').style.display = app==='ops' ? 'flex' : 'none';
    document.getElementById('app-portal').style.display = app==='portal' ? 'flex' : 'none';
  });
});

/* ====================================================================
   OPS DASHBOARD — All people
   ==================================================================== */
function populateFilterOptions(selectEl, values, labelAll){
  values.forEach(v=>{
    const o = document.createElement('option');
    o.value = v; o.textContent = v;
    selectEl.appendChild(o);
  });
}
populateFilterOptions(document.getElementById('opsCatFilter'), CATEGORIES);
populateFilterOptions(document.getElementById('opsShiftFilter'), SHIFTS);
populateFilterOptions(document.getElementById('opsStatusFilter'), ['Active','In-Active','Quit','Terminated','New Onboarding']);
populateFilterOptions(document.getElementById('logTypeFilter'), CHANGE_TYPES);
populateFilterOptions(document.getElementById('rosterShiftFilter'), SHIFTS);

document.querySelectorAll('[data-ops-tab]').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('[data-ops-tab]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('ops-allpeople').style.display = btn.dataset.opsTab==='allpeople' ? '' : 'none';
    document.getElementById('ops-masterlog').style.display = btn.dataset.opsTab==='masterlog' ? '' : 'none';
    document.getElementById('ops-partners').style.display = btn.dataset.opsTab==='partners' ? '' : 'none';
    if(btn.dataset.opsTab==='masterlog') renderMasterLog();
    if(btn.dataset.opsTab==='partners') renderPartners();
  });
});

function renderOpsTiles(){
  const el = document.getElementById('opsTiles');
  const total = employees.length;
  const counts = {};
  CATEGORIES.forEach(c=>counts[c]=0);
  let active=0;
  employees.forEach(e=>{ if(counts[e.category]!==undefined) counts[e.category]++; if(e.status==='Active') active++; });
  const tiles = [
    ['Total people', total],
    ['Active', active],
    ['Shift operators', counts['Shift Operators']],
    ['Shiftleads', counts['Shiftleads']],
    ['Technicians', counts['Technicians']],
    ['Trainers', counts['Trainers']],
    ['Training operators', counts['Training Operators']],
  ];
  el.innerHTML = tiles.map(([l,n])=>`<div class="tile"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
}

function matchesOpsFilters(e){
  const q = document.getElementById('opsSearch').value.trim().toLowerCase();
  const cat = document.getElementById('opsCatFilter').value;
  const shift = document.getElementById('opsShiftFilter').value;
  const status = document.getElementById('opsStatusFilter').value;
  if(cat && e.category!==cat) return false;
  if(shift && e.shift!==shift) return false;
  if(status && e.status!==status) return false;
  if(q){
    const hay = `${e.candidateNo} ${e.gsNo} ${e.name} ${e.phone}`.toLowerCase();
    if(!hay.includes(q)) return false;
  }
  return true;
}

function renderOpsTable(){
  const body = document.getElementById('opsTableBody');
  let rows = employees.filter(matchesOpsFilters);
  if(opsSortKey){
    rows = rows.slice().sort((a,b)=>{
      if(opsSortKey==='candidateNo') return (a.candidateNo-b.candidateNo)*opsSortDir;
      if(opsSortKey==='doj') return (parseDoj(a.doj)-parseDoj(b.doj))*opsSortDir;
      const av = (a[opsSortKey]??'').toString().toLowerCase();
      const bv = (b[opsSortKey]??'').toString().toLowerCase();
      return av.localeCompare(bv)*opsSortDir;
    });
  }
  document.querySelectorAll('#ops-allpeople th.sortable').forEach(th=>{
    th.classList.toggle('sorted', th.dataset.sort===opsSortKey);
    const ar = th.querySelector('.arrow');
    if(ar) ar.textContent = th.dataset.sort===opsSortKey ? (opsSortDir===1?'\u2191':'\u2193') : '';
  });
  document.getElementById('opsCount').textContent = `${rows.length} of ${employees.length} people`;
  body.innerHTML = rows.map(e=>`
    <tr onclick="openProfileDrawer(${JSON.stringify(e.candidateNo)})">
      <td>${e.candidateNo}</td><td>${e.gsNo}</td><td>${e.name}</td>
      <td>${catBadge(e.category)}</td><td>${e.shift||'—'}</td><td>${e.doj||'—'}</td><td>${e.phone||'—'}</td>
      <td>${e.boardingStop||'—'}</td><td>${e.droppingStop||'—'}</td><td>${e.station||'—'}</td>
      <td><span class="pill ${statusPillClass(e.status)}">${e.status}</span></td>
    </tr>`).join('') || `<tr><td colspan="11" class="empty-note">No matches</td></tr>`;
}
['opsSearch','opsCatFilter','opsShiftFilter','opsStatusFilter'].forEach(id=>{
  document.getElementById(id).addEventListener('input', renderOpsTable);
});
document.querySelectorAll('#ops-allpeople th.sortable').forEach(th=>{
  th.innerHTML = th.textContent + ' <span class="arrow"></span>';
  th.addEventListener('click', ()=>{
    const key = th.dataset.sort;
    if(opsSortKey===key) opsSortDir *= -1; else { opsSortKey = key; opsSortDir = 1; }
    renderOpsTable();
  });
});

function matchesLogFilters(l){
  const q = document.getElementById('logSearch').value.trim().toLowerCase();
  const ct = document.getElementById('logTypeFilter').value;
  if(ct && l.changeType!==ct) return false;
  if(q && !(`${l.candidateNo} ${l.name}`.toLowerCase().includes(q))) return false;
  return true;
}
function renderMasterLog(){
  const body = document.getElementById('logTableBody');
  const rows = logs.filter(matchesLogFilters);
  document.getElementById('logCount').textContent = `${rows.length} of ${logs.length} entries`;
  body.innerHTML = rows.map(l=>`
    <tr onclick="openProfileDrawer(${JSON.stringify(l.candidateNo)})">
      <td>${l.datetime}</td><td>${l.name} (#${l.candidateNo})</td><td>${l.changeType}</td>
      <td>${l.previous}</td><td>${l.new}</td><td>${l.effectiveDate}</td><td>${l.reason}</td><td>${l.user}</td>
    </tr>`).join('') || `<tr><td colspan="8" class="empty-note">No matches</td></tr>`;
}
['logSearch','logTypeFilter'].forEach(id=>document.getElementById(id).addEventListener('input', renderMasterLog));

/* ---------------- profile drawer ---------------- */
function openProfileDrawer(candidateNo){
  const e = employees.find(x=>x.candidateNo===candidateNo);
  if(!e) return;
  const myLogs = logs.filter(l=>l.candidateNo===candidateNo).slice(0,8);
  document.getElementById('profileDrawer').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;">
      <div><h2>${e.name}</h2><div class="sub">Candidate #${e.candidateNo} · ${e.gsNo}</div></div>
      <button class="btn-ghost" onclick="closeDrawer()">Close</button>
    </div>
    <span class="pill ${statusPillClass(e.status)}">${e.status}</span>
    <div class="kv" style="margin-top:16px;">
      <div class="k">Category</div><div>${catBadge(e.category)}</div>
      <div class="k">Shift</div><div>${e.shift||'—'}</div>
      <div class="k">Date of joining</div><div>${e.doj||'—'}</div>
      <div class="k">Phone</div><div>${e.phone||'—'}</div>
      <div class="k">Boarding stop</div><div>${e.boardingStop||'—'}</div>
      <div class="k">Dropping stop</div><div>${e.droppingStop||'—'}</div>
      <div class="k">Route / town</div><div>${e.town||'—'}</div>
      <div class="k">Station</div><div>${e.station||'—'}</div>
      <div class="k">Notes</div><div>${e.notes||'—'}</div>
    </div>
    <div style="display:flex;gap:8px;">
      <button class="btn-secondary" onclick="openEditDrawer(${JSON.stringify(e.candidateNo)})">Edit details</button>
    </div>
    <div class="section-title">Change log</div>
    <div class="minilog">
      ${myLogs.map(l=>`<div class="item"><div class="t1">${l.changeType}: ${l.previous} → ${l.new}</div>
        <div class="t2">${l.datetime} · ${l.reason} · by ${l.user}</div></div>`).join('') || '<div class="empty-note">No changes logged yet</div>'}
    </div>`;
  document.getElementById('drawerOverlay').classList.add('show');
  document.getElementById('profileDrawer').classList.add('show');
}
function closeDrawer(){
  document.getElementById('drawerOverlay').classList.remove('show');
  document.getElementById('profileDrawer').classList.remove('show');
}

/* ---------------- edit / add person (HR capability shown inside ops too) ---------------- */
function openEditDrawer(candidateNo){
  const e = candidateNo ? employees.find(x=>x.candidateNo===candidateNo) : null;
  const isNew = !e;
  document.getElementById('modalBody').innerHTML = `
    <h3>${isNew?'Add person':'Edit '+e.name}</h3>
    <div class="msub">${isNew?'Creates a new employee master record':'Changes are written to the master log automatically'}</div>
    <div class="field"><label for="edName">Name</label><input id="edName" value="${e?e.name:''}"></div>
    <div class="field"><label for="edGsNo">GS number</label><input id="edGsNo" value="${e?e.gsNo:''}"></div>
    <div class="field"><label for="edCategory">Category</label>
      <select id="edCategory">${CATEGORIES.map(c=>`<option ${e&&e.category===c?'selected':''}>${c}</option>`).join('')}</select></div>
    <div class="field"><label for="edShift">Shift</label>
      <select id="edShift">${SHIFTS.map(s=>`<option ${e&&e.shift===s?'selected':''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label for="edStatus">Status</label>
      <select id="edStatus">${['Active','In-Active','Quit','Terminated','New Onboarding'].map(s=>`<option ${e&&e.status===s?'selected':''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label for="edDoj">Date of joining</label><input id="edDoj" value="${e?e.doj:formatDojToday()}"></div>
    <div class="field"><label for="edPhone">Phone</label><input id="edPhone" value="${e?e.phone:''}"></div>
    <div class="field"><label for="edBoardingStop">Boarding stop</label>
      <select id="edBoardingStop">
        <option value="">— none —</option>
        ${stops.map(s=>`<option value="${s.stop}" ${e&&e.boardingStop===s.stop?'selected':''}>${s.route} — ${s.stop}</option>`).join('')}
      </select></div>
    <div class="field"><label for="edDroppingStop">Dropping stop</label>
      <select id="edDroppingStop">
        <option value="">— none —</option>
        ${stops.map(s=>`<option value="${s.stop}" ${e&&e.droppingStop===s.stop?'selected':''}>${s.route} — ${s.stop}</option>`).join('')}
      </select></div>
    <div class="field"><label for="edTown">Route / town</label><input id="edTown" value="${e?e.town:''}"></div>
    <div class="field"><label for="edStation">Station</label><input id="edStation" value="${e?e.station:''}"></div>
    <div class="field"><label for="edOpted">Opted into transport</label>
      <select id="edOpted"><option value="true" ${e&&e.optedTransport?'selected':''}>Yes</option><option value="false" ${e&&!e.optedTransport?'selected':''}>No</option></select></div>
    <div class="field"><label for="edNotes">Notes</label><textarea id="edNotes">${e?e.notes:''}</textarea></div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="saveEdit(${candidateNo||'null'})">Save</button>
    </div>`;
  openModal();
}
function removeFromBatchIfStopChanged(candidateNo){
  const b = batches.find(x=>x.employees.some(e=>e.candidateNo===candidateNo));
  if(!b) return;
  const idx = b.employees.findIndex(e=>e.candidateNo===candidateNo);
  if(idx===-1) return;
  const [emp] = b.employees.splice(idx,1);
  const e = employees.find(x=>x.candidateNo===candidateNo);
  if(e && e.optedTransport && !unbatched.some(u=>u.candidateNo===candidateNo)) unbatched.push(e);
  toast(`${emp.name} removed from ${b.vehicleNo} — stop changed, back in Opted-in employees`);
}
function saveEdit(candidateNo){
  const name = document.getElementById('edName').value.trim();
  const gsNo = document.getElementById('edGsNo').value.trim();
  const category = document.getElementById('edCategory').value;
  const shift = document.getElementById('edShift').value;
  const status = document.getElementById('edStatus').value;
  const doj = document.getElementById('edDoj').value.trim();
  const phone = document.getElementById('edPhone').value.trim();
  const boardingStop = document.getElementById('edBoardingStop').value.trim();
  const boardingCode = candidateNo ? (employees.find(x=>x.candidateNo===candidateNo)||{}).boardingCode||'' : '';
  const droppingStop = document.getElementById('edDroppingStop').value.trim();
  const droppingCode = candidateNo ? (employees.find(x=>x.candidateNo===candidateNo)||{}).droppingCode||'' : '';
  const town = document.getElementById('edTown').value.trim();
  const station = document.getElementById('edStation').value.trim();
  const optedTransport = document.getElementById('edOpted').value==='true';
  const notes = document.getElementById('edNotes').value.trim();
  if(!name){ toast('Name is required'); return; }
  if(candidateNo){
    const e = employees.find(x=>x.candidateNo===candidateNo);
    if(e.category!==category) addLog({candidateNo,name:e.name,changeType:'Category Upgrade',previous:e.category,newVal:category,reason:'HR edit',user:'HR admin'});
    if(e.shift!==shift) addLog({candidateNo,name:e.name,changeType:'Shift Change',previous:e.shift,newVal:shift,reason:'HR edit',user:'HR admin'});
    if(e.status!==status) addLog({candidateNo,name:e.name,changeType:'Station Reassignment',previous:e.status,newVal:status,reason:'HR edit',user:'HR admin'});
    const stopChanged = e.boardingStop!==boardingStop;
    if(stopChanged) addLog({candidateNo,name:e.name,changeType:'Stop/Route Change',previous:e.boardingStop||'—',newVal:boardingStop||'—',reason:'HR edit',user:'HR admin'});
    if(e.optedTransport!==optedTransport) addLog({candidateNo,name:e.name,changeType: optedTransport?'Transport Opt-In':'Transport Opt-Out',previous:e.optedTransport?'Opted in':'Opted out',newVal:optedTransport?'Opted in':'Opted out',reason:'HR edit',user:'HR admin'});
    Object.assign(e,{name,gsNo,category,shift,status,doj,phone,boardingStop,boardingCode,droppingStop,droppingCode,town,station,optedTransport,notes});
    if(stopChanged) removeFromBatchIfStopChanged(candidateNo);
    toast('Saved — change log updated');
    renderTransporter(); renderBatches();
  } else {
    const newNo = Math.max(0, ...employees.map(x=>x.candidateNo).filter(n=>typeof n==='number'))+1;
    employees.push({candidateNo:newNo,gsNo:gsNo||'GS'+(20000000+newNo),name,doj:doj||formatDojToday(),
      shift,category,phone,boardingCode,boardingStop,droppingCode,droppingStop,town,station,notes,status,optedTransport});
    addLog({candidateNo:newNo,name,changeType:'Transport Opt-In',previous:'—',newVal:'Onboarded',reason:'New hire',user:'HR admin'});
    toast('Person added');
  }
  closeModal();
  persist();
  renderOpsTiles(); renderOpsTable(); renderHrAll();
}

function openFunnelModal(keepSelection){
  const sorted = funnel.slice().sort((a,b)=>parseDoj(a.doj)-parseDoj(b.doj));
  currentFunnelRows = sorted;
  document.getElementById('modalBody').classList.add('modal-wide');
  document.getElementById('modalBody').innerHTML = `
    <h3>Pull from funnel</h3>
    <div class="msub">Selected / offer-accepted candidates, sorted by date of joining (earliest first). Shift-click a checkbox to select the range.</div>
    <div class="field"><input type="text" id="funnelSearch" placeholder="Search by token no, name or phone…"></div>
    <div id="funnelTableWrap" style="max-height:380px;overflow-y:auto;margin-bottom:14px;"></div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="onboardSelected()">Onboard selected</button>
    </div>`;
  if(!keepSelection){ funnelSelected.clear(); lastFunnelClickIdx = null; }
  document.getElementById('funnelSearch').addEventListener('input', renderFunnelTable);
  renderFunnelTable();
  openModal();
}
function renderFunnelTable(){
  const q = (document.getElementById('funnelSearch')?.value||'').trim().toLowerCase();
  const rows = currentFunnelRows.filter(f=>!q || `${f.funnelId} ${f.name} ${f.phone||''}`.toLowerCase().includes(q));
  document.getElementById('funnelTableWrap').innerHTML = `
    <table class="data" style="width:100%;">
      <thead><tr><th></th><th>Token #</th><th>GS number</th><th>Full name</th><th>Category</th><th>Phone</th><th>DOJ</th><th>Status</th></tr></thead>
      <tbody>
      ${rows.map(f=>{
        const idx = currentFunnelRows.indexOf(f);
        return `<tr>
          <td><input type="checkbox" data-fid="${f.funnelId}" ${funnelSelected.has(f.funnelId)?'checked':''} onclick="toggleFunnelSel(${f.funnelId},this.checked,${idx},event)"></td>
          <td>${f.funnelId}</td><td>Pending</td><td>${f.name}</td><td>${f.category}</td><td>${f.phone||'—'}</td><td>${f.doj}</td><td>${f.stage}</td>
        </tr>`;
      }).join('') || `<tr><td colspan="8" class="empty-note">No candidates found</td></tr>`}
      </tbody>
    </table>`;
}
function toggleFunnelSel(id, checked, idx, ev){
  if(ev && ev.shiftKey && lastFunnelClickIdx!=null && currentFunnelRows.length){
    const lo = Math.min(lastFunnelClickIdx, idx), hi = Math.max(lastFunnelClickIdx, idx);
    for(let i=lo;i<=hi;i++){
      if(currentFunnelRows[i]){
        if(checked) funnelSelected.add(currentFunnelRows[i].funnelId); else funnelSelected.delete(currentFunnelRows[i].funnelId);
      }
    }
  } else {
    if(checked) funnelSelected.add(id); else funnelSelected.delete(id);
  }
  lastFunnelClickIdx = idx;
  renderFunnelTable();
}
function onboardSelected(){
  if(!funnelSelected.size){ toast('Select at least one candidate'); return; }
  const picks = funnel.filter(f=>funnelSelected.has(f.funnelId));
  const todayDoj = formatDojToday();
  picks.forEach(f=>{
    const newNo = Math.max(0, ...employees.map(x=>x.candidateNo).filter(n=>typeof n==='number'))+1;
    employees.push({candidateNo:newNo,gsNo:'GS'+(20000000+newNo),name:f.name,doj:todayDoj,shift:f.shift||'',
      category:f.category,phone:f.phone||'',boardingCode:'',boardingStop:'',droppingCode:'',droppingStop:'',
      town:'',station:'',notes:'Onboarded from funnel',status:'Active',optedTransport:false});
    addLog({candidateNo:newNo,name:f.name,changeType:'Transport Opt-In',previous:'—',newVal:'Onboarded',reason:'Pulled from hiring funnel',user:'HR admin'});
  });
  funnel = DB.funnel = funnel.filter(f=>!funnelSelected.has(f.funnelId));
  funnelSelected.clear();
  lastFunnelClickIdx = null;
  closeModal();
  persist();
  toast(`${picks.length} onboarded from funnel · DOJ set to ${todayDoj}`);
  renderOpsTiles(); renderOpsTable(); renderHrAll();
}

function openModal(){ document.getElementById('modalBg').classList.add('show'); }
function closeModal(){ document.getElementById('modalBg').classList.remove('show'); document.getElementById('modalBody').classList.remove('modal-wide'); }
document.getElementById('modalBg').addEventListener('click', e=>{ if(e.target.id==='modalBg') closeModal(); });

/* ====================================================================
   PEOPLE PORTAL
   ==================================================================== */
function loginAs(role){
  if(role==='employee'){
    document.getElementById('portal-login').style.display='none';
    const idStr = document.getElementById('empIdInput').value.trim();
    const id = parseInt(idStr,10);
    currentEmployee = employees.find(e=>e.candidateNo===id) || employees.find(e=>e.candidateNo===149);
    document.getElementById('portal-employee').style.display='';
    document.getElementById('empHeaderName').textContent = `${currentEmployee.name} · #${currentEmployee.candidateNo}`;
    renderEmployeeDashboard();
  } else {
    const username = document.getElementById('transUserInput').value.trim();
    const password = document.getElementById('transPassInput').value;
    const partner = partners.find(p=>p.transporterAccess && p.username.toLowerCase()===username.toLowerCase() && p.password===password);
    if(!partner){
      toast(partners.some(p=>p.transporterAccess)
        ? 'Incorrect username or password'
        : 'No partners set up yet — add one under Manage partners in the dashboard');
      return;
    }
    currentPartner = partner;
    document.getElementById('portal-login').style.display='none';
    document.getElementById('portal-transporter').style.display='';
    document.getElementById('transHeaderName').textContent = partner.username;
    renderTransporter();
  }
}
function logout(){
  document.querySelectorAll('#app-portal .portalview').forEach(v=>v.style.display='none');
  document.getElementById('portal-login').style.display='';
  currentEmployee = null; currentPartner = null; transSelected.clear();
  document.getElementById('empIdInput').value=''; document.getElementById('empPassInput').value='';
  document.getElementById('transUserInput').value=''; document.getElementById('transPassInput').value='';
}

/* ---- employee dashboard ---- */
function renderEmployeeDashboard(){
  const e = currentEmployee;
  document.getElementById('empProfileCards').innerHTML = `
    <div class="infocard"><div class="lbl">Candidate no</div><div class="big">${e.candidateNo}</div><div class="row2"><span>GS no</span><span>${e.gsNo}</span></div></div>
    <div class="infocard"><div class="lbl">Category</div><div class="big">${e.category}</div><div class="row2"><span>Shift</span><span>${e.shift||'—'}</span></div></div>
    <div class="infocard"><div class="lbl">Status</div><div class="big"><span class="pill ${statusPillClass(e.status)}">${e.status}</span></div><div class="row2"><span>Joined</span><span>${e.doj||'—'}</span></div></div>
    <div class="infocard"><div class="lbl">Phone on file</div><div class="big">${e.phone||'—'}</div><div class="row2"><span>Station</span><span>${e.station||'—'}</span></div></div>`;

  const batch = batches.find(b=>b.employees.some(x=>x.candidateNo===e.candidateNo));
  document.getElementById('empTransportCards').innerHTML = e.optedTransport ? `
    <div class="infocard"><div class="lbl">Boarding stop</div><div class="big">${e.boardingStop||'—'}</div><div class="row2"><span>Route</span><span>${e.town||'—'}</span></div>${findStopLink(e.boardingStop)?`<div class="row2"><a href="${findStopLink(e.boardingStop)}" target="_blank" rel="noopener">View on map</a></div>`:''}</div>
    <div class="infocard"><div class="lbl">Dropping stop</div><div class="big">${e.droppingStop||'—'}</div>${findStopLink(e.droppingStop)?`<div class="row2"><a href="${findStopLink(e.droppingStop)}" target="_blank" rel="noopener">View on map</a></div>`:''}</div>
    <div class="infocard"><div class="lbl">Vehicle</div><div class="big">${batch?batch.vehicleNo:'Not yet assigned'}</div><div class="row2"><span>Boarding time</span><span>${batch?batch.boardingTime:'—'}</span></div></div>
    <div class="infocard"><div class="lbl">Driver</div><div class="big">${batch?batch.driverName:'—'}</div><div class="row2"><span>Phone</span><span>${batch?batch.driverPhone:'—'}</span></div></div>`
    : `<div class="infocard"><div class="lbl">Transport</div><div class="big">Not opted in</div></div>`;

  const days=['Monday','Tuesday','Wednesday','Thursday','Friday'];
  document.getElementById('empRosterBody').innerHTML = days.map(d=>`
    <tr><td>${d}</td><td>${e.shift||'—'}</td><td>${batch?batch.boardingTime:'—'}</td><td>${e.boardingStop||'—'}</td></tr>`).join('');

  renderEmpRequests();
  const myLogs = logs.filter(l=>l.candidateNo===e.candidateNo);
  document.getElementById('empLogBody').innerHTML = myLogs.map(l=>`
    <tr><td>${l.datetime}</td><td>${l.changeType}</td><td>${l.previous}</td><td>${l.new}</td><td>${l.reason}</td></tr>`).join('')
    || `<tr><td colspan="5" class="empty-note">No changes on record yet</td></tr>`;
}

function renderEmpRequests(){
  const mine = pendingRequests.filter(r=>r.candidateNo===currentEmployee.candidateNo);
  const el = document.getElementById('empRequestsList');
  el.innerHTML = mine.length ? mine.map(r=>`
    <div class="reqcard"><div class="info"><div class="t1">${r.changeType} → ${r.newValue}</div>
    <div class="t2">${r.reason} · submitted ${r.submittedAt}</div></div>
    <span class="pill ${r.status==='Pending'?'pending':(r.status==='Approved'?'active':'quit')}">${r.status}</span></div>`).join('')
    : '<div class="empty-note">No requests submitted yet</div>';
}

function openRequestModal(){
  document.getElementById('modalBody').innerHTML = `
    <h3>Request a change</h3>
    <div class="msub">Sent to HR for review — this won't update your profile until approved</div>
    <div class="field"><label for="reqType">Change type</label>
      <select id="reqType">
        <option>Stop/Route Change</option><option>Shift Change</option>
        <option>Temporary Transport Hold</option><option>Transport Opt-Out</option><option>Transport Opt-In</option>
      </select></div>
    <div class="field"><label for="reqValue">Requested value</label><input id="reqValue" placeholder="e.g. new boarding stop name"></div>
    <div class="field"><label for="reqReason">Reason</label><textarea id="reqReason" placeholder="Why do you need this change?"></textarea></div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="submitRequest()">Submit request</button>
    </div>`;
  openModal();
}
function submitRequest(){
  const changeType = document.getElementById('reqType').value;
  const newValue = document.getElementById('reqValue').value.trim();
  const reason = document.getElementById('reqReason').value.trim();
  if(!newValue){ toast('Please fill in the requested value'); return; }
  pendingRequests.push({
    reqId:'REQ'+(pendingRequests.length+1), candidateNo:currentEmployee.candidateNo, name:currentEmployee.name,
    changeType, previousValue: currentEmployee.boardingStop || currentEmployee.shift || '—',
    newValue, reason, status:'Pending', submittedAt:new Date().toISOString().slice(0,16).replace('T',' ')
  });
  persist();
  closeModal();
  toast('Request submitted to HR');
  renderEmpRequests();
  renderHrRequests();
}

/* ---- transporter dashboard ---- */
document.querySelectorAll('[data-ptab]').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const group = btn.closest('.portalview');
    group.querySelectorAll('[data-ptab]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    group.querySelectorAll('[id^="ptab-"]').forEach(p=>p.style.display='none');
    const target = group.querySelector('#ptab-'+btn.dataset.ptab);
    if(target) target.style.display='';
    if(btn.dataset.ptab==='roster') renderBatches();
    if(btn.dataset.ptab==='hrReq') renderHrRequests();
    if(btn.dataset.ptab==='hrLog') renderHrLog();
          if(btn.dataset.ptab==='hrAttendance') renderAttendance();
    if(btn.dataset.ptab==='hrStops') renderStopsMaster();
  });
});

function townOptionsOnce(){
  const sel = document.getElementById('transTownFilter');
  if(sel.options.length<=1){
    const towns = [...new Set(unbatched.map(e=>e.town).filter(Boolean))];
    populateFilterOptions(sel, towns);
  }
  const shiftSel = document.getElementById('transShiftFilter');
  if(shiftSel.options.length<=1) populateFilterOptions(shiftSel, SHIFTS);
}
function matchesTransFilters(e){
  const q = document.getElementById('transSearch').value.trim().toLowerCase();
  const town = document.getElementById('transTownFilter').value;
  const shift = document.getElementById('transShiftFilter').value;
  if(town && e.town!==town) return false;
  if(shift && e.shift!==shift) return false;
  if(q && !(`${e.candidateNo} ${e.name}`.toLowerCase().includes(q))) return false;
  return true;
}
function renderTransporter(){
  townOptionsOnce();
  const body = document.getElementById('transTableBody');
  let rows = unbatched.filter(matchesTransFilters);
  if(transSortKey){
    rows = rows.slice().sort((a,b)=>{
      const av = (a[transSortKey]??'').toString().toLowerCase();
      const bv = (b[transSortKey]??'').toString().toLowerCase();
      if(transSortKey==='candidateNo') return (a.candidateNo-b.candidateNo)*transSortDir;
      return av.localeCompare(bv)*transSortDir;
    });
  }
  document.querySelectorAll('#ptab-unassigned th.sortable').forEach(th=>{
    th.classList.toggle('sorted', th.dataset.sort===transSortKey);
    const ar = th.querySelector('.arrow');
    if(ar) ar.textContent = th.dataset.sort===transSortKey ? (transSortDir===1?'\u2191':'\u2193') : '';
  });
  document.getElementById('transCount').textContent = `${rows.length} awaiting a batch`;
  currentTransRows = rows;
  body.innerHTML = rows.map((e,idx)=>`
    <tr>
      <td class="checkbox-cell" onclick="event.stopPropagation()"><input type="checkbox" data-cno="${e.candidateNo}" ${transSelected.has(e.candidateNo)?'checked':''} onclick="toggleTransSel(${JSON.stringify(e.candidateNo)},this.checked,${idx},event)"></td>
      <td>${e.candidateNo}</td><td>${e.name}</td><td>${catBadge(e.category)}</td><td>${e.shift||'—'}</td><td>${e.town||'—'}</td><td>${e.boardingStop||'—'}</td>
    </tr>`).join('') || `<tr><td colspan="7" class="empty-note">Everyone opted-in has a batch assigned</td></tr>`;
  updateTransSelToolbar();
}
['transSearch','transTownFilter','transShiftFilter'].forEach(id=>document.getElementById(id).addEventListener('input', renderTransporter));
document.querySelectorAll('#ptab-unassigned th.sortable').forEach(th=>{
  th.innerHTML = th.textContent + ' <span class="arrow"></span>';
  th.addEventListener('click', ()=>{
    const key = th.dataset.sort;
    if(transSortKey===key) transSortDir *= -1; else { transSortKey = key; transSortDir = 1; }
    renderTransporter();
  });
});
document.getElementById('transSelectAll').addEventListener('change', (e)=>{
  unbatched.forEach(x=>{ if(e.target.checked) transSelected.add(x.candidateNo); else transSelected.delete(x.candidateNo); });
  renderTransporter();
});
function toggleTransSel(cno, checked, idx, ev){
  if(ev && ev.shiftKey && lastTransClickIdx!=null && currentTransRows.length){
    const lo = Math.min(lastTransClickIdx, idx), hi = Math.max(lastTransClickIdx, idx);
    for(let i=lo;i<=hi;i++){
      if(currentTransRows[i]){
        if(checked) transSelected.add(currentTransRows[i].candidateNo); else transSelected.delete(currentTransRows[i].candidateNo);
      }
    }
  } else {
    if(checked) transSelected.add(cno); else transSelected.delete(cno);
  }
  lastTransClickIdx = idx;
  renderTransporter();
}
function updateTransSelToolbar(){
  const bar = document.getElementById('transSelToolbar');
  bar.style.display = transSelected.size ? 'flex' : 'none';
  document.getElementById('transSelCount').textContent = `${transSelected.size} selected`;
}

function openBatchModal(){
  const sel = unbatched.filter(e=>transSelected.has(e.candidateNo));
  document.getElementById('modalBody').innerHTML = `
    <h3>Add to vehicle</h3>
    <div class="msub">${sel.length} employee${sel.length===1?'':'s'} selected</div>
    <div class="field"><label for="bTarget">Vehicle</label>
      <select id="bTarget" onchange="toggleBatchFields()">
        <option value="new">+ Create new vehicle</option>
        ${batches.map(b=>`<option value="${b.batchId}">${b.vehicleNo} — ${b.route} (${b.employees.length} people)</option>`).join('')}
      </select></div>
    <div id="bNewFields">
      <div class="field"><label for="bVeh">Vehicle number</label><input id="bVeh" placeholder="KA06 AF 2200"></div>
      <div class="field"><label for="bTime">Boarding time</label><input id="bTime" placeholder="06:30 AM"></div>
      <div class="field"><label for="bRoute">Route / town</label><input id="bRoute" value="${sel[0]?sel[0].town:''}"></div>
      <div class="field"><label for="bDriver">Driver name</label><input id="bDriver" placeholder="Driver name"></div>
      <div class="field"><label for="bDriverPhone">Driver phone</label><input id="bDriverPhone" placeholder="98XXXXXXXX"></div>
    </div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="saveBatch()">Save</button>
    </div>`;
  openModal();
}
function toggleBatchFields(){
  const isNew = document.getElementById('bTarget').value==='new';
  document.getElementById('bNewFields').style.display = isNew ? '' : 'none';
}
function saveBatch(){
  const sel = unbatched.filter(e=>transSelected.has(e.candidateNo));
  const target = document.getElementById('bTarget').value;
  if(target==='new'){
    const vehicleNo = document.getElementById('bVeh').value.trim();
    const boardingTime = document.getElementById('bTime').value.trim();
    const route = document.getElementById('bRoute').value.trim();
    const driverName = document.getElementById('bDriver').value.trim();
    const driverPhone = document.getElementById('bDriverPhone').value.trim();
    if(!vehicleNo || !boardingTime){ toast('Vehicle number and boarding time are required'); return; }
    batches.push({
      batchId:'B-'+(batches.length+1).toString().padStart(2,'0'), vehicleNo, route, boardingTime, driverName, driverPhone,
      employees: sel.map(e=>({candidateNo:e.candidateNo,name:e.name,stop:e.boardingStop}))
    });
    sel.forEach(e=>addLog({candidateNo:e.candidateNo,name:e.name,changeType:'Stop/Route Change',previous:'Unassigned',newVal:vehicleNo,reason:'Batch created by transporter',user:'Transporter'}));
  } else {
    const b = batches.find(x=>x.batchId===target);
    if(!b) return;
    b.employees.push(...sel.map(e=>({candidateNo:e.candidateNo,name:e.name,stop:e.boardingStop})));
    sel.forEach(e=>addLog({candidateNo:e.candidateNo,name:e.name,changeType:'Stop/Route Change',previous:'Unassigned',newVal:b.vehicleNo,reason:'Added to existing batch by transporter',user:'Transporter'}));
  }
  unbatched = DB.unbatched = unbatched.filter(e=>!transSelected.has(e.candidateNo));
  transSelected.clear();
  persist();
  closeModal();
  toast('Saved');
  renderTransporter(); renderBatches();
}
function empPhone(cno){
  const e = employees.find(x=>x.candidateNo===cno);
  return e ? e.phone : '';
}
function empShift(cno){
  const e = employees.find(x=>x.candidateNo===cno);
  return e ? e.shift : '';
}
function matchesRosterFilters(emp){
  const q = document.getElementById('rosterSearch').value.trim().toLowerCase();
  const shift = document.getElementById('rosterShiftFilter').value;
  if(shift && empShift(emp.candidateNo)!==shift) return false;
  if(q && !(`${emp.candidateNo} ${emp.name}`.toLowerCase().includes(q))) return false;
  return true;
}
function setRosterView(mode){
  rosterViewMode = mode;
  document.getElementById('rviewCardBtn').classList.toggle('active', mode==='card');
  document.getElementById('rviewTableBtn').classList.toggle('active', mode==='table');
  renderBatches();
}
document.getElementById('rviewCardBtn').addEventListener('click', ()=>setRosterView('card'));
document.getElementById('rviewTableBtn').addEventListener('click', ()=>setRosterView('table'));
['rosterSearch','rosterShiftFilter'].forEach(id=>document.getElementById(id).addEventListener('input', renderBatches));
function renderBatches(){
  document.getElementById('batchGrid').style.display = rosterViewMode==='card' ? '' : 'none';
  document.getElementById('rosterTableWrap').style.display = rosterViewMode==='table' ? '' : 'none';
  const filteredBatches = batches.map(b=>({ ...b, employees: b.employees.filter(matchesRosterFilters) }));
  if(rosterViewMode==='card'){
    document.getElementById('batchGrid').innerHTML = filteredBatches.map(b=>{
      const sorted = b.employees.slice().sort((a,c)=>(a.stop||'').localeCompare(c.stop||''));
      return `
      <div class="batchcard" data-batch-id="${b.batchId}" ondragover="allowDrop(event)" ondragenter="this.classList.add('dragover')" ondragleave="this.classList.remove('dragover')" ondrop="dropEmp(event,'${b.batchId}')">
        <div class="bhead"><div><div class="vno">${b.vehicleNo}</div><div class="meta">${b.route} · ${b.boardingTime} · ${b.driverName}</div></div>
        <div style="display:flex;align-items:center;gap:8px;"><span class="count-pill">${b.employees.length} people</span><button class="btn-ghost" onclick="event.stopPropagation();openEditVehicleModal('${b.batchId}')" title="Edit vehicle details">Edit vehicle</button><button class="btn-ghost" style="color:var(--red-dark);" onclick="event.stopPropagation();openDeleteBatchModal('${b.batchId}')" title="Delete roster">Delete</button></div></div>
        <div class="emplist">${sorted.map(e=>`
          <div class="e" draggable="true" ondragstart="dragEmp(event,${e.candidateNo},'${b.batchId}')">
            <span class="nm">${e.name}</span><span class="ph">${empPhone(e.candidateNo)||'—'}</span><span class="st">${e.stop||''}</span>
          </div>`).join('') || '<div class="empty-note">Drag people here</div>'}</div>
      </div>`;
    }).join('') || '<div class="empty-note">No batches yet — select employees in the other tab and add them to a vehicle</div>';
  } else {
    const batchesWithRows = filteredBatches.filter(b=>b.employees.length);
    document.getElementById('rosterTableWrap').innerHTML = `<table class="data">
      <thead><tr><th>S.No</th><th>Name</th><th>Candidate no</th><th>Shift</th><th>Phone</th><th>Stop</th><th></th></tr></thead>
      <tbody>
      ${batchesWithRows.length ? batchesWithRows.map((b,vIdx)=>{
        const sorted = b.employees.slice().sort((a,c)=>(a.stop||'').localeCompare(c.stop||''));
        return `<tr class="roster-break"><td>${vIdx+1}</td><td colspan="4">${b.vehicleNo} · ${b.route} · ${b.boardingTime} · ${b.driverName}</td><td><button class="btn-secondary manifest-btn" onclick="openManifestModal('${b.batchId}')">Manifest</button> <button class="btn-secondary manifest-btn" onclick="openEditVehicleModal('${b.batchId}')">Edit vehicle</button> <button class="btn-secondary manifest-btn" style="color:var(--red-dark);" onclick="openDeleteBatchModal('${b.batchId}')">Delete</button></td></tr>` +
          sorted.map((e,i)=>`<tr><td>${vIdx+1}.${i+1}</td><td>${e.name}</td><td>${e.candidateNo}</td><td>${empShift(e.candidateNo)||'—'}</td><td>${empPhone(e.candidateNo)||'—'}</td><td>${e.stop||''}</td><td></td></tr>`).join('');
      }).join('') : `<tr><td colspan="7" class="empty-note">No matches</td></tr>`}
      </tbody></table>`;
  }
}
function openEditVehicleModal(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  if(!b) return;
  document.getElementById('modalBody').innerHTML = `
    <h3>Edit vehicle details</h3>
    <div class="msub">${b.employees.length} ${b.employees.length===1?'person stays':'people stay'} assigned to this vehicle — only the vehicle/driver details change</div>
    <div class="field"><label for="evVeh">Vehicle number</label><input id="evVeh" value="${b.vehicleNo}"></div>
    <div class="field"><label for="evTime">Boarding time</label><input id="evTime" value="${b.boardingTime}"></div>
    <div class="field"><label for="evRoute">Route / town</label><input id="evRoute" value="${b.route||''}"></div>
    <div class="field"><label for="evDriver">Driver name</label><input id="evDriver" value="${b.driverName||''}"></div>
    <div class="field"><label for="evDriverPhone">Driver phone</label><input id="evDriverPhone" value="${b.driverPhone||''}"></div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="saveVehicleEdit('${batchId}')">Save</button>
    </div>`;
  openModal();
}
function saveVehicleEdit(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  if(!b) return;
  const vehicleNo = document.getElementById('evVeh').value.trim();
  const boardingTime = document.getElementById('evTime').value.trim();
  const route = document.getElementById('evRoute').value.trim();
  const driverName = document.getElementById('evDriver').value.trim();
  const driverPhone = document.getElementById('evDriverPhone').value.trim();
  if(!vehicleNo || !boardingTime){ toast('Vehicle number and boarding time are required'); return; }
  const oldVehicleNo = b.vehicleNo;
  const changes = [];
  if(oldVehicleNo!==vehicleNo) changes.push(['Vehicle number', oldVehicleNo, vehicleNo]);
  if(b.boardingTime!==boardingTime) changes.push(['Boarding time', b.boardingTime, boardingTime]);
  if(b.route!==route) changes.push(['Route', b.route, route]);
  if(b.driverName!==driverName) changes.push(['Driver', b.driverName, driverName]);
  Object.assign(b,{vehicleNo,boardingTime,route,driverName,driverPhone});
  if(changes.length){
    b.employees.forEach(be=>{
      changes.forEach(([field,prev,now])=>{
        addLog({candidateNo:be.candidateNo,name:be.name,changeType:'Stop/Route Change',previous:`${field}: ${prev||'—'}`,newVal:`${field}: ${now||'—'}`,reason:'Vehicle details updated by transporter',user:'Transporter'});
      });
    });
  }
  persist();
  closeModal();
  toast('Vehicle details updated');
  renderBatches();
  if(currentEmployee) renderEmployeeDashboard();
}
function openDeleteBatchModal(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  if(!b) return;
  document.getElementById('modalBody').innerHTML = `
    <h3>Delete ${b.vehicleNo}?</h3>
    <div class="msub">${b.employees.length} ${b.employees.length===1?'person':'people'} will move back to Opted-in employees, awaiting a new batch.</div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-reject" onclick="deleteBatch('${batchId}')">Delete roster</button>
    </div>`;
  openModal();
}
function deleteBatch(batchId){
  const idx = batches.findIndex(x=>x.batchId===batchId);
  if(idx===-1) return;
  const b = batches[idx];
  b.employees.forEach(be=>{
    const e = employees.find(x=>x.candidateNo===be.candidateNo);
    if(e && !unbatched.some(u=>u.candidateNo===e.candidateNo)) unbatched.push(e);
    addLog({candidateNo:be.candidateNo,name:be.name,changeType:'Stop/Route Change',previous:b.vehicleNo,newVal:'Unassigned',reason:'Roster deleted by transporter',user:'Transporter'});
  });
  batches.splice(idx,1);
  persist();
  closeModal();
  toast(`${b.vehicleNo} deleted — people moved back to Opted-in employees`);
  renderBatches(); renderTransporter();
}
function allowDrop(ev){ ev.preventDefault(); }
function dragEmp(ev, candidateNo, fromBatchId){
  ev.dataTransfer.setData('text/plain', JSON.stringify({candidateNo, fromBatchId}));
}
function dropEmp(ev, toBatchId){
  ev.preventDefault();
  ev.currentTarget.classList.remove('dragover');
  const data = JSON.parse(ev.dataTransfer.getData('text/plain')||'{}');
  if(!data.candidateNo || data.fromBatchId===toBatchId) return;
  const from = batches.find(x=>x.batchId===data.fromBatchId);
  const to = batches.find(x=>x.batchId===toBatchId);
  if(!from || !to) return;
  const idx = from.employees.findIndex(e=>e.candidateNo===data.candidateNo);
  if(idx===-1) return;
  const [emp] = from.employees.splice(idx,1);
  to.employees.push(emp);
  addLog({candidateNo:emp.candidateNo,name:emp.name,changeType:'Stop/Route Change',previous:from.vehicleNo,newVal:to.vehicleNo,reason:'Moved to different vehicle by transporter',user:'Transporter'});
  toast(`Moved ${emp.name} to ${to.vehicleNo}`);
  renderBatches();
}

/* ---- manifest (download as CSV / PNG) ---- */
function csvCell(v){
  const s = String(v??'');
  return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
}
function buildManifestRows(b){
  const sorted = b.employees.slice().sort((a,c)=>(a.stop||'').localeCompare(c.stop||''));
  return sorted.map((e,i)=>({
    sno: i+1, name: e.name, candidateNo: e.candidateNo,
    shift: empShift(e.candidateNo)||'—', phone: empPhone(e.candidateNo)||'—', stop: e.stop||''
  }));
}
function buildManifestCsv(b){
  const rows = [
    ['Vehicle number', b.vehicleNo],
    ['Route / town', b.route],
    ['Boarding time', b.boardingTime],
    ['Driver name', b.driverName||''],
    ['Driver phone', b.driverPhone||''],
    [],
    ['S.No','Name','Candidate no','Shift','Phone','Stop'],
  ];
  buildManifestRows(b).forEach(r=>rows.push([r.sno, r.name, r.candidateNo, r.shift, r.phone, r.stop]));
  return rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
function manifestFileBase(b){
  return `manifest-${(b.vehicleNo||b.batchId).replace(/[^a-z0-9]+/gi,'_')}`;
}
function openManifestModal(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  if(!b) return;
  const rows = buildManifestRows(b);
  document.getElementById('modalBody').classList.add('modal-wide');
  document.getElementById('modalBody').innerHTML = `
    <h3>Manifest</h3>
    <div class="msub">${b.vehicleNo} · ${rows.length} ${rows.length===1?'person':'people'}</div>
    <div id="manifestCapture" style="background:#fff;padding:4px 2px;">
      <div class="kv" style="grid-template-columns:140px 1fr;margin-bottom:18px;">
        <div class="k">Vehicle number</div><div>${b.vehicleNo}</div>
        <div class="k">Route / town</div><div>${b.route||'—'}</div>
        <div class="k">Boarding time</div><div>${b.boardingTime||'—'}</div>
        <div class="k">Driver</div><div>${b.driverName||'—'}</div>
        <div class="k">Driver phone</div><div>${b.driverPhone||'—'}</div>
      </div>
      <table class="data" style="width:100%;">
        <thead><tr><th>S.No</th><th>Name</th><th>Candidate no</th><th>Shift</th><th>Phone</th><th>Stop</th></tr></thead>
        <tbody>
          ${rows.map(r=>`<tr><td>${r.sno}</td><td>${r.name}</td><td>${r.candidateNo}</td><td>${r.shift}</td><td>${r.phone}</td><td>${r.stop}</td></tr>`).join('')
            || `<tr><td colspan="6" class="empty-note">No one assigned to this vehicle yet</td></tr>`}
        </tbody>
      </table>
    </div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Close</button>
      <button class="btn-secondary" onclick="downloadManifestCsv('${batchId}')">Download CSV</button>
      <button class="btn-primary" onclick="downloadManifestPng('${batchId}')">Download PNG</button>
    </div>`;
  openModal();
}
async function downloadManifestCsv(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  if(!b) return;
  const ok = await saveFile(`${manifestFileBase(b)}.csv`, buildManifestCsv(b));
  if(ok) toast('Manifest CSV saved');
}
async function downloadManifestPng(batchId){
  const b = batches.find(x=>x.batchId===batchId);
  const node = document.getElementById('manifestCapture');
  if(!b || !node) return;
  if(typeof html2canvas==='undefined'){ toast("Couldn't generate the image — the image library didn't load"); return; }
  try{
    const canvas = await html2canvas(node, {backgroundColor:'#ffffff', scale:2});
    canvas.toBlob(async blob=>{
      if(!blob){ toast("Couldn't generate the image"); return; }
      const ok = await saveFile(`${manifestFileBase(b)}.png`, blob);
      if(ok) toast('Manifest image saved');
    }, 'image/png');
  }catch(err){
    toast("Couldn't generate the image");
  }
}

/* ---- HR dashboard ---- */
function matchesHrFilters(e){
  const q = document.getElementById('hrSearch').value.trim().toLowerCase();
  const cat = document.getElementById('hrCatFilter').value;
  const status = document.getElementById('hrStatusFilter').value;
  if(cat && e.category!==cat) return false;
  if(status && e.status!==status) return false;
  if(q && !(`${e.candidateNo} ${e.gsNo} ${e.name} ${e.phone}`.toLowerCase().includes(q))) return false;
  return true;
}
function renderHrAll(){
  const body = document.getElementById('hrTableBody');
  if(!body) return;
  const rows = employees.filter(matchesHrFilters);
  document.getElementById('hrCount').textContent = `${rows.length} of ${employees.length} people`;
  body.innerHTML = rows.map(e=>`
    <tr onclick="openEditDrawer(${JSON.stringify(e.candidateNo)})">
      <td>${e.candidateNo}</td><td>${e.gsNo}</td><td>${e.name}</td><td>${catBadge(e.category)}</td>
      <td>${e.shift||'—'}</td><td>${e.phone||'—'}</td><td>${e.boardingStop||'—'}</td>
      <td><span class="pill ${statusPillClass(e.status)}">${e.status}</span></td>
    </tr>`).join('') || `<tr><td colspan="8" class="empty-note">No matches</td></tr>`;
}
['hrSearch','hrCatFilter','hrStatusFilter'].forEach(id=>{ const el=document.getElementById(id); if(el) el.addEventListener('input', renderHrAll); });

function renderHrRequests(){
  const el = document.getElementById('hrRequestsList');
  if(!el) return;
  const open = pendingRequests.filter(r=>r.status==='Pending');
  document.getElementById('hrReqBadge').style.display = open.length? '' : 'none';
  document.getElementById('hrReqBadge').textContent = open.length;
  el.innerHTML = pendingRequests.length ? pendingRequests.slice().reverse().map(r=>`
    <div class="reqcard">
      <div class="info"><div class="t1">${r.name} (#${r.candidateNo}) — ${r.changeType}</div>
      <div class="t2">${r.previousValue} → ${r.newValue} · "${r.reason}" · ${r.submittedAt}</div></div>
      ${r.status==='Pending' ? `
        <div class="actions">
          <button class="btn-approve" onclick="decideRequest('${r.reqId}', true)">Approve</button>
          <button class="btn-reject" onclick="decideRequest('${r.reqId}', false)">Reject</button>
        </div>` : `<span class="pill ${r.status==='Approved'?'active':'quit'}">${r.status}</span>`}
    </div>`).join('') : '<div class="empty-note">No change requests yet — try submitting one from the employee login</div>';
}
function decideRequest(reqId, approve){
  const r = pendingRequests.find(x=>x.reqId===reqId);
  if(!r) return;
  r.status = approve ? 'Approved' : 'Rejected';
  persist();
  if(approve){
    const e = employees.find(x=>x.candidateNo===r.candidateNo);
    if(e){
      if(r.changeType==='Stop/Route Change'){ e.boardingStop = r.newValue; removeFromBatchIfStopChanged(r.candidateNo); }
      if(r.changeType==='Shift Change') e.shift = r.newValue;
      if(r.changeType==='Transport Opt-Out') e.optedTransport = false;
      if(r.changeType==='Transport Opt-In') e.optedTransport = true;
    }
    addLog({candidateNo:r.candidateNo,name:r.name,changeType:r.changeType,previous:r.previousValue,newVal:r.newValue,reason:r.reason+' (employee request)',user:'HR admin'});
    toast('Request approved — profile & log updated');
  } else {
    toast('Request rejected');
  }
  renderHrRequests(); renderHrAll(); renderHrLog();
  if(currentEmployee) renderEmployeeDashboard();
}

function matchesHrLogFilters(l){
  const q = document.getElementById('hrLogSearch').value.trim().toLowerCase();
  const ct = document.getElementById('hrLogTypeFilter').value;
  if(ct && l.changeType!==ct) return false;
  if(q && !(`${l.candidateNo} ${l.name}`.toLowerCase().includes(q))) return false;
  return true;
}
function renderHrLog(){
  const body = document.getElementById('hrLogTableBody');
  if(!body) return;
  const rows = logs.filter(matchesHrLogFilters);
  document.getElementById('hrLogCount').textContent = `${rows.length} of ${logs.length} entries`;
  body.innerHTML = rows.map(l=>`
    <tr><td>${l.datetime}</td><td>${l.name} (#${l.candidateNo})</td><td>${l.changeType}</td>
    <td>${l.previous}</td><td>${l.new}</td><td>${l.effectiveDate}</td><td>${l.reason}</td><td>${l.user}</td></tr>`).join('')
    || `<tr><td colspan="8" class="empty-note">No matches</td></tr>`;
}
['hrLogSearch','hrLogTypeFilter'].forEach(id=>{ const el=document.getElementById(id); if(el) el.addEventListener('input', renderHrLog); });

/* ---- HR attendance ---- */
function todayISO(){
  const d = new Date();
  return d.toISOString().slice(0,10);
}
function getAttStatus(date, cno){
  return (attendance[date] && attendance[date][cno]) || 'Not marked';
}
function setAttStatus(date, cno, status, user){
  if(!attendance[date]) attendance[date] = {};
  const prev = getAttStatus(date, cno);
  if(prev===status) return;
  attendance[date][cno] = status;
  persist();
  const e = employees.find(x=>x.candidateNo===cno);
  if(e) addLog({candidateNo:cno,name:e.name,changeType:'Attendance',previous:prev,newVal:status,reason:'Marked by HR',user:user||'HR admin'});
}
function attFilterOptionsOnce(){
  if(!document.getElementById('attCatFilter')) return;
  const cat = document.getElementById('attCatFilter');
  if(cat.options.length<=1) populateFilterOptions(cat, CATEGORIES);
  const sh = document.getElementById('attShiftFilter');
  if(sh.options.length<=1) populateFilterOptions(sh, SHIFTS);
}
function matchesAttFilters(e){
  const q = document.getElementById('attSearch').value.trim().toLowerCase();
  const cat = document.getElementById('attCatFilter').value;
  const shift = document.getElementById('attShiftFilter').value;
  if(cat && e.category!==cat) return false;
  if(shift && e.shift!==shift) return false;
  if(q && !(`${e.candidateNo} ${e.name}`.toLowerCase().includes(q))) return false;
  return true;
}
function renderAttendance(){
  if(!document.getElementById('attDate')) return;
  attFilterOptionsOnce();
  const dateInput = document.getElementById('attDate');
  if(!dateInput.value) dateInput.value = todayISO();
  const date = dateInput.value;
  const rows = employees.filter(e=>e.status==='Active').filter(matchesAttFilters);
  const counts = {Present:0,Absent:0,Late:0,'On leave':0,'Not marked':0};
  rows.forEach(e=>{ counts[getAttStatus(date,e.candidateNo)]++; });
  document.getElementById('attTiles').innerHTML = Object.entries(counts).map(([l,n])=>`<div class="tile"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
     document.getElementById('attTableBody').innerHTML = rows.map(e=>{
     const st = getAttStatus(date,e.candidateNo);
     return `<tr>
       <td>${e.candidateNo}</td><td>${e.name}</td><td>${catBadge(e.category)}</td><td>${e.shift||'—'}</td>
       <td onclick="event.stopPropagation()">
         <div class="att-btns">
           <button class="att-btn present ${st==='Present'?'active':''}" onclick="setAttStatus('${date}',${e.candidateNo},'Present');renderAttendance();">Present</button>
           <button class="att-btn absent ${st==='Absent'?'active':''}" onclick="setAttStatus('${date}',${e.candidateNo},'Absent');renderAttendance();">Absent</button>
           <select class="att-more" onchange="setAttStatus('${date}',${e.candidateNo},this.value);renderAttendance();">
             <option value="" disabled ${['Present','Absent'].includes(st)?'selected':''}>More…</option>
             ${['Not marked','Late','On leave'].map(s=>`<option ${s===st?'selected':''}>${s}</option>`).join('')}
           </select>
         </div>
       </td>
     </tr>`;
   }).join('') || `<tr><td colspan="5" class="empty-note">No matches</td></tr>`;
}
function markAllPresent(){
  const date = document.getElementById('attDate').value || todayISO();
  const rows = employees.filter(e=>e.status==='Active').filter(matchesAttFilters);
  rows.forEach(e=>{ if(getAttStatus(date,e.candidateNo)==='Not marked') setAttStatus(date,e.candidateNo,'Present'); });
  toast('Marked everyone unmarked as Present');
  renderAttendance();
}
if(document.getElementById('attDate')) document.getElementById('attDate').addEventListener('change', renderAttendance);
['attSearch','attCatFilter','attShiftFilter'].forEach(id=>{ const el=document.getElementById(id); if(el) el.addEventListener('input', renderAttendance); });

/* ---- HR stops master ---- */
function renderStopsMaster(){
  const body = document.getElementById('stopsTableBody');
  const sorted = stops.slice().sort((a,b)=> a.route.localeCompare(b.route) || a.stop.localeCompare(b.stop));
  document.getElementById('stopsCount').textContent = `${stops.length} stop${stops.length===1?'':'s'}`;
  body.innerHTML = sorted.map(s=>`
    <tr onclick="openEditStopModal(${s.id})"><td>${s.route}</td><td>${s.stop}</td>
      <td onclick="event.stopPropagation()">${s.mapsLink?`<a href="${s.mapsLink}" target="_blank" rel="noopener">View map</a>`:'—'}</td>
      <td onclick="event.stopPropagation()"><button class="btn-ghost" onclick="openEditStopModal(${s.id})">Edit</button> <button class="btn-ghost" style="color:var(--red-dark);" onclick="openDeleteStopModal(${s.id})">Delete</button></td></tr>`).join('')
    || `<tr><td colspan="4" class="empty-note">No stops yet</td></tr>`;
}
function addStop(){
  const route = document.getElementById('newStopRoute').value.trim();
  const stop = document.getElementById('newStopName').value.trim();
  const mapsLink = document.getElementById('newStopMaps').value.trim();
  if(!route || !stop){ toast('Enter both a route/town and a stop name'); return; }
  if(stops.some(s=>s.route.toLowerCase()===route.toLowerCase() && s.stop.toLowerCase()===stop.toLowerCase())){ toast('That stop already exists'); return; }
  stopSeq++;
  DB.stopSeq = stopSeq;
  stops.push({id:stopSeq, route, stop, mapsLink});
  persist();
  document.getElementById('newStopRoute').value='';
  document.getElementById('newStopName').value='';
  document.getElementById('newStopMaps').value='';
  toast('Stop added');
  renderStopsMaster();
}
function openEditStopModal(id){
  const s = stops.find(x=>x.id===id);
  if(!s) return;
  document.getElementById('modalBody').innerHTML = `
    <h3>Edit stop</h3>
    <div class="field"><label for="editStopRoute">Route / town</label><input id="editStopRoute" value="${s.route}"></div>
    <div class="field"><label for="editStopName">Stop name</label><input id="editStopName" value="${s.stop}"></div>
    <div class="field"><label for="editStopMaps">Google Maps link</label><input id="editStopMaps" value="${s.mapsLink||''}"></div>
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="saveStopEdit(${id})">Save</button>
    </div>`;
  openModal();
}
function saveStopEdit(id){
  const s = stops.find(x=>x.id===id);
  if(!s) return;
  const route = document.getElementById('editStopRoute').value.trim();
  const stop = document.getElementById('editStopName').value.trim();
  const mapsLink = document.getElementById('editStopMaps').value.trim();
  if(!route || !stop){ toast('Enter both a route/town and a stop name'); return; }
  const oldStopName = s.stop;
  Object.assign(s,{route,stop,mapsLink});
  if(oldStopName!==stop){
    employees.forEach(e=>{
      if(e.boardingStop===oldStopName) e.boardingStop = stop;
      if(e.droppingStop===oldStopName) e.droppingStop = stop;
    });
    batches.forEach(b=>b.employees.forEach(be=>{ if(be.stop===oldStopName) be.stop = stop; }));
  }
  persist();
  closeModal();
  toast('Stop updated');
  renderStopsMaster(); renderOpsTable(); renderHrAll();
  if(currentEmployee) renderEmployeeDashboard();
}
function findStopLink(stopName){
  const s = stops.find(x=>x.stop===stopName);
  return s ? s.mapsLink : '';
}
function deleteStop(id){
  stops = DB.stops = stops.filter(s=>s.id!==id);
  persist();
  toast('Stop deleted');
  renderStopsMaster();
}

/* ====================================================================
   OPS DASHBOARD — Manage partners
   Logins for people.viennatechnologies.com held by external partners
   (e.g. a transport vendor), separate from an employee's own ID-based
   login. Each partner has one username/password and a flag for which
   portal(s) they're allowed into.
   ==================================================================== */
function renderPartners(){
  const body = document.getElementById('partnersTableBody');
  const sorted = partners.slice().sort((a,b)=>a.username.localeCompare(b.username));
  document.getElementById('partnersCount').textContent = `${partners.length} partner${partners.length===1?'':'s'}`;
  body.innerHTML = sorted.map(p=>`
    <tr>
      <td>${p.username}</td>
      <td>${p.password}</td>
      <td>${[p.employeeAccess?'Employee login':null, p.transporterAccess?'Transporter login':null].filter(Boolean).map(a=>`<span class="cat-badge">${a}</span>`).join(' ') || '—'}</td>
      <td><button class="btn-ghost" onclick="openEditPartnerModal(${p.id})">Edit</button> <button class="btn-ghost" style="color:var(--red-dark);" onclick="deletePartner(${p.id})">Delete</button></td>
    </tr>`).join('')
    || `<tr><td colspan="4" class="empty-note">No partners added yet</td></tr>`;
}
function partnerAccessFields(p){
  return `
    <div class="field"><label>Portal access</label>
      <div style="display:flex;gap:18px;margin-top:4px;">
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:var(--ink);font-weight:400;">
          <input type="checkbox" id="pEmpAccess" ${p&&p.employeeAccess?'checked':''}> Employee login
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:var(--ink);font-weight:400;">
          <input type="checkbox" id="pTransAccess" ${p&&p.transporterAccess?'checked':''}> Transporter login
        </label>
      </div>
    </div>`;
}
function openAddPartnerModal(){
  document.getElementById('modalBody').innerHTML = `
    <h3>Add partner</h3>
    <div class="msub">Creates a login for people.viennatechnologies.com</div>
    <div class="field"><label for="pUsername">Username</label><input id="pUsername" placeholder="e.g. transporter1"></div>
    <div class="field"><label for="pPassword">Password</label><input id="pPassword" placeholder="password"></div>
    ${partnerAccessFields(null)}
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="savePartner()">Save</button>
    </div>`;
  openModal();
}
function openEditPartnerModal(id){
  const p = partners.find(x=>x.id===id);
  if(!p) return;
  document.getElementById('modalBody').innerHTML = `
    <h3>Edit partner</h3>
    <div class="field"><label for="pUsername">Username</label><input id="pUsername" value="${p.username}"></div>
    <div class="field"><label for="pPassword">Password</label><input id="pPassword" value="${p.password}"></div>
    ${partnerAccessFields(p)}
    <div class="modalactions">
      <button class="btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn-primary" onclick="savePartner(${id})">Save</button>
    </div>`;
  openModal();
}
function savePartner(id){
  const username = document.getElementById('pUsername').value.trim();
  const password = document.getElementById('pPassword').value.trim();
  const employeeAccess = document.getElementById('pEmpAccess').checked;
  const transporterAccess = document.getElementById('pTransAccess').checked;
  if(!username || !password){ toast('Enter a username and password'); return; }
  if(!employeeAccess && !transporterAccess){ toast('Give this partner access to at least one portal'); return; }
  const dupe = partners.find(p=>p.username.toLowerCase()===username.toLowerCase() && p.id!==id);
  if(dupe){ toast('That username is already in use'); return; }
  if(id){
    const p = partners.find(x=>x.id===id);
    if(!p) return;
    Object.assign(p,{username,password,employeeAccess,transporterAccess});
  } else {
    partnerSeq++;
    DB.partnerSeq = partnerSeq;
    partners.push({id:partnerSeq, username, password, employeeAccess, transporterAccess});
  }
  persist();
  closeModal();
  toast(id?'Partner updated':'Partner added');
  renderPartners();
}
function deletePartner(id){
  partners = DB.partners = partners.filter(p=>p.id!==id);
  persist();
  toast('Partner deleted');
  renderPartners();
}

/* ---------------- resizable columns ---------------- */
function applyColumnResize(table){
  const ths = table.querySelectorAll('th');
  ths.forEach(th=>{ th.style.width = th.offsetWidth+'px'; });
  table.style.tableLayout = 'fixed';
  ths.forEach(th=>{
    if(th.querySelector('.col-resizer')) return;
    const resizer = document.createElement('span');
    resizer.className = 'col-resizer';
    resizer.addEventListener('click', e=>e.stopPropagation());
    resizer.addEventListener('mousedown', e=>{
      e.preventDefault(); e.stopPropagation();
      resizer.classList.add('active');
      const startX = e.pageX;
      const startWidth = th.offsetWidth;
      function onMove(ev){
        th.style.width = Math.max(60, startWidth + (ev.pageX - startX)) + 'px';
      }
      function onUp(){
        resizer.classList.remove('active');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    th.appendChild(resizer);
  });
}
function initResizableTables(){
  document.querySelectorAll('table.data').forEach(table=>{
    if(table._colResizeObs) return;
    const ro = new ResizeObserver(entries=>{
      for(const entry of entries){
        if(entry.contentRect.width>0 && !table.dataset.colsInit){
          applyColumnResize(table);
          table.dataset.colsInit = '1';
        }
      }
    });
    ro.observe(table);
    table._colResizeObs = ro;
  });
}

/* ---------------- init ---------------- */
renderOpsTiles();
renderOpsTable();
renderMasterLog();
initResizableTables();
