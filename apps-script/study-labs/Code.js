/**
 * Chuka Comrades Study Labs library backend.
 * Google Sheets stores the unit catalogue and material metadata; Drive stores
 * uploaded documents. Student identity and class profiles remain in the app's
 * existing Firebase/Supabase services.
 *
 * First run setupStudyLabs() from the Apps Script editor as the owner. Then
 * configure FIREBASE_WEB_API_KEY and STUDY_LABS_ADMIN_EMAILS in Script
 * Properties before deploying as a Web App (execute as you; access: anyone).
 */
const SL = {
  spreadsheet: 'STUDY_LABS_SPREADSHEET_ID',
  folder: 'STUDY_LABS_DRIVE_FOLDER_ID',
  firebaseKey: 'FIREBASE_WEB_API_KEY',
  admins: 'STUDY_LABS_ADMIN_EMAILS',
  sheets: {
    Units: ['id', 'programmeId', 'programmeName', 'faculty', 'code', 'name', 'year', 'semester', 'active', 'createdAt', 'updatedAt'],
    Materials: ['id', 'unitId', 'type', 'title', 'examType', 'academicYear', 'description', 'status', 'uploaderUid', 'uploaderName', 'createdAt', 'reviewedBy', 'rejectReason', 'link'],
    Files: ['id', 'materialId', 'driveFileId', 'name', 'mime', 'sizeBytes', 'createdAt'],
    Reports: ['id', 'materialId', 'reporterUid', 'reason', 'status', 'createdAt', 'resolution'],
  },
};
let SL_HEADERS_READY = false;

/** Creates the library spreadsheet, tabs and Drive folder. Safe to rerun. */
function setupStudyLabs() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  const id = props.getProperty(SL.spreadsheet);
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (_) {} }
  if (!ss) {
    ss = SpreadsheetApp.create('Chuka Comrades Study Labs Library');
    props.setProperty(SL.spreadsheet, ss.getId());
  }
  Object.keys(SL.sheets).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const headers = SL.sheets[name];
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#153c2c').setFontColor('#ffffff');
  });
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > Object.keys(SL.sheets).length) ss.deleteSheet(defaultSheet);
  let folder;
  const folderId = props.getProperty(SL.folder);
  if (folderId) { try { folder = DriveApp.getFolderById(folderId); } catch (_) {} }
  if (!folder) {
    folder = DriveApp.createFolder('Chuka Comrades Study Labs Materials');
    props.setProperty(SL.folder, folder.getId());
  }
  const result = { spreadsheetUrl: ss.getUrl(), driveFolderUrl: folder.getUrl() };
  console.log('Study Labs spreadsheet: ' + result.spreadsheetUrl);
  console.log('Study Labs Drive folder: ' + result.driveFolderUrl);
  return result;
}

/** One-time seed for the Electrical & Electronics Engineering units discussed. */
function seedElectricalEngineeringUnits() {
  const programmeId = 'bsc-electrical-electronics-engineering';
  const programmeName = 'Bachelor of Science in Electrical and Electronics Engineering';
  const faculty = 'Faculty of Engineering';
  const groups = [
    [1, 1, [['CHEM 110','Inorganic Chemistry I'],['COMS 101','Communication Skills'],['COSC 121','Introduction to Computers and Programming'],['EENG 111','Workshop Practice I'],['EENG 112','Engineering Drawing I'],['MATH 121','Calculus I'],['MATH 122','Basic Mathematics'],['MATH 124','Geometry and Linear Algebra'],['PHYS 112','Physics I'],['PHYS 121','Physics Practicals I']]],
    [1, 2, [['COSC 113','Computers for Engineering Applications'],['EENG 113','Engineering Drawing II'],['EENG 114','Workshop Practice II'],['MATH 141','Introduction to Statistics'],['PHIL 100','Introduction to Philosophy'],['PHYS 113','Physics II'],['PHYS 122','Physics Practicals II'],['ZOOL 143','HIV/AIDS and Society']]],
    [2, 1, [['EENG 215','Workshop Practice III'],['EENG 231','Electrical Engineering Materials'],['EENG 232','Electromagnetic Field Theory'],['EENG 271','Transducers and Sensors'],['EENG 291','Physical Electronics I'],['MATH 221','Calculus II'],['MATH 241','Probability and Statistics I']]],
    [2, 2, [['EENG 222','Technical Report Writing and Presentation Skills'],['EENG 241','Electrical Machines I'],['EENG 251','Circuit and Network Analysis I'],['EENG 272','Control Systems I'],['EENG 292','Physical Electronics II'],['MATH 203','Introduction to Analysis'],['MATH 222','Vector Analysis']]],
  ];
  const existing = rows_('Units');
  let added = 0;
  groups.forEach(g => g[2].forEach(item => {
    const code = item[0];
    if (existing.some(u => u.programmeId === programmeId && Number(u.year) === g[0] && Number(u.semester) === g[1] && String(u.code).toUpperCase() === code)) return;
    const now = new Date().toISOString();
    append_('Units', { id: Utilities.getUuid(), programmeId: programmeId, programmeName: programmeName, faculty: faculty, code: code, name: item[1], year: g[0], semester: g[1], active: true, createdAt: now, updatedAt: now });
    added++;
  }));
  console.log('Electrical Engineering units added: ' + added + '. CHEM 120 was excluded as requested.');
  return { added: added, total: existing.length + added };
}

function doGet() { return json_({ ok: true, data: { service: 'Chuka Study Labs', status: 'ready' } }); }

/** JSON API called by the PWA. */
function doPost(e) {
  try {
    const b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const user = b.action === 'config' || b.action === 'units' || b.action === 'programmes' || b.action === 'resources' || b.action === 'search' || b.action === 'resource'
      ? null : requireUser_(b.idToken);
    const data = dispatch_(String(b.action || ''), b, user);
    return json_({ ok: true, data: data });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function json_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function props_() {
  const p = PropertiesService.getScriptProperties();
  const sid = p.getProperty(SL.spreadsheet);
  const fid = p.getProperty(SL.folder);
  if (!sid || !fid) throw new Error('Study Labs is not initialized. Run setupStudyLabs() once in Apps Script.');
  const ss = SpreadsheetApp.openById(sid);
  if (!SL_HEADERS_READY) { ensureSheetHeaders_(ss); SL_HEADERS_READY = true; }
  return { p: p, ss: ss, folder: DriveApp.getFolderById(fid) };
}
function ensureSheetHeaders_(ss) {
  Object.keys(SL.sheets).forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() === 0) return;
    const existing = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String).filter(Boolean);
    const missing = SL.sheets[name].filter(h => existing.indexOf(h) < 0);
    if (missing.length) sh.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
  });
}
function sheet_(name) {
  const sh = props_().ss.getSheetByName(name);
  if (!sh) throw new Error('Missing library sheet: ' + name);
  return sh;
}
function rows_(name) {
  const sh = sheet_(name), values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1).filter(r => r.some(v => v !== '')).map(r => {
    const o = {}; headers.forEach((h, i) => o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]); return o;
  });
}
function append_(name, row) {
  const sh = sheet_(name), headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  sh.appendRow(headers.map(h => row[h] === undefined ? '' : row[h]));
}
function update_(name, id, patch) {
  const sh = sheet_(name), values = sh.getDataRange().getValues(), headers = values[0].map(String);
  const idCol = headers.indexOf('id');
  for (let i = 1; i < values.length; i++) if (String(values[i][idCol]) === String(id)) {
    Object.keys(patch).forEach(k => { const c = headers.indexOf(k); if (c >= 0) sh.getRange(i + 1, c + 1).setValue(patch[k]); });
    return true;
  }
  return false;
}
function requireUser_(token) {
  if (!token) throw new Error('Sign in to access Study Labs.');
  const key = PropertiesService.getScriptProperties().getProperty(SL.firebaseKey);
  if (!key) throw new Error('Study Labs authentication is not configured. Add FIREBASE_WEB_API_KEY in Apps Script Script Properties.');
  const response = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(key), {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true,
  });
  const result = JSON.parse(response.getContentText() || '{}');
  const record = result.users && result.users[0];
  if (response.getResponseCode() !== 200 || !record || record.disabled) throw new Error('Your sign-in could not be verified. Please sign out and sign in again.');
  const email = String(record.email || '').toLowerCase();
  const adminList = (PropertiesService.getScriptProperties().getProperty(SL.admins) || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return { uid: record.localId, email: email, name: record.displayName || email.split('@')[0], admin: adminList.indexOf(email) >= 0 };
}
function requireAdmin_(user) { if (!user || !user.admin) throw new Error('Administrator access required.'); }
function dispatch_(action, b, user) {
  switch (action) {
    case 'config': return { types: [{ key: 'note', label: 'Notes' }, { key: 'cat', label: 'CATs' }, { key: 'paper', label: 'Past papers' }, { key: 'video', label: 'Videos' }], examTypes: ['CAT', 'Main exam', 'Supplementary', 'Special exam'], maxFiles: 5, maxFileMB: 15, maxTotalMB: 30, extensions: ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.jpg', '.jpeg', '.png'], calendar: false };
    case 'programmes': ensureSeedUnits_(); return uniqueProgrammes_();
    case 'units': ensureSeedUnits_(); return listUnits_(b.programmeId);
    case 'class_units': ensureSeedUnits_(); return listClassUnits_(b);
    case 'resources': return listMaterials_(b.unitId, b.type, false);
    case 'search': return search_(String(b.q || ''), b.programmeId);
    case 'resource': return getMaterial_(b.id, false);
    case 'yt_search': return youtubeSearch_(b.q);
    case 'submit': return submit_(b, user);
    case 'preview': return preview_(b, user);
    case 'report': return report_(b, user);
    case 'my_uploads': return { resources: rows_('Materials').filter(r => r.uploaderUid === user.uid).map(materialView_), suggestions: [] };
    case 'delete_mine': return deleteMine_(b.id, user);
    case 'admin_check': return { signedIn: !!user, isAdmin: !!user.admin };
    case 'admin_queue': requireAdmin_(user); return adminQueue_();
    case 'admin_resources': requireAdmin_(user); return adminResources_(b);
    case 'admin_review': requireAdmin_(user); return review_(b, user);
    case 'admin_delete_resource': requireAdmin_(user); return deleteMaterial_(b.id);
    case 'admin_add_unit': requireAdmin_(user); return addUnit_(b);
    case 'admin_update_unit': requireAdmin_(user); return editUnit_(b);
    case 'admin_hide_unit': requireAdmin_(user); return editUnit_({ id: b.id, active: false });
    case 'admin_show_unit': requireAdmin_(user); return editUnit_({ id: b.id, active: true });
    default: throw new Error('This Study Labs action is not implemented yet: ' + action);
  }
}
function uniqueProgrammes_() {
  const seen = {};
  rows_('Units').filter(r => truth_(r.active)).forEach(r => { if (r.programmeId) seen[r.programmeId] = { id: r.programmeId, name: r.programmeName, department: r.faculty, level: 'Undergraduate', years: 6, active: true }; });
  return Object.keys(seen).map(k => seen[k]);
}
/** Keep the first catalogue usable while additional courses are being loaded. */
function ensureSeedUnits_() {
  if (rows_('Units').length) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try { if (!rows_('Units').length) seedElectricalEngineeringUnits(); }
  finally { lock.releaseLock(); }
}
function youtubeSearch_(query) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 80) throw new Error('Enter a YouTube search between 2 and 80 characters.');
  try {
    const result = YouTube.Search.list('snippet', {
      q: q,
      type: 'video',
      videoEmbeddable: 'true',
      safeSearch: 'moderate',
      order: 'relevance',
      maxResults: 8,
    });
    return (result.items || []).map(item => {
      const thumbnails = item.snippet.thumbnails || {};
      const image = thumbnails.high || thumbnails.medium || thumbnails.default || {};
      return {
        videoId: item.id.videoId,
        title: item.snippet.title,
        channel: item.snippet.channelTitle,
        publishedAt: item.snippet.publishedAt,
        thumbnail: image.url || '',
      };
    }).filter(item => item.videoId);
  } catch (err) {
    console.error('YouTube Data API error: ' + String(err && err.message || err));
    throw new Error('YouTube search could not run. Enable YouTube Data API v3 in the Apps Script project and its linked Google Cloud project, then authorize Study Labs again.');
  }
}
/** Run once from the Apps Script editor to approve the YouTube read scope. */
function authorizeYouTubeService() {
  const videos = youtubeSearch_('Chuka University lecture');
  console.log('YouTube service authorized; sample videos returned: ' + videos.length);
  return videos.length;
}
function listUnits_(programmeId) {
  return rows_('Units').filter(r => truth_(r.active) && (!programmeId || String(r.programmeId) === String(programmeId))).map(unitView_);
}
function unitView_(u) {
  const counts = { note: 0, cat: 0, paper: 0, video: 0 };
  rows_('Materials').filter(r => String(r.unitId) === String(u.id) && r.status === 'approved').forEach(r => { if (counts[r.type] !== undefined) counts[r.type]++; });
  return Object.assign({}, u, { id: String(u.id), year: Number(u.year || 1), semester: Number(u.semester || 1), counts: counts });
}
function listClassUnits_(b) {
  const course = String(b.course || '').trim().toLowerCase();
  const year = Number(b.year), semester = Number(b.semester);
  if (!course || !year || !semester) throw new Error('Your class course, year and semester are required.');
  return rows_('Units').filter(u => truth_(u.active) && String(u.programmeName).trim().toLowerCase() === course && Number(u.year) === year && Number(u.semester) === semester).map(unitView_);
}
function listMaterials_(unitId, type, admin) {
  const all = rows_('Materials').filter(r => (!unitId || String(r.unitId) === String(unitId)) && (!type || r.type === type) && (admin || r.status === 'approved'));
  return all.map(materialView_);
}
function materialView_(r) {
  const unit = rows_('Units').find(u => String(u.id) === String(r.unitId)) || {};
  // Keep Drive files private; the preview action streams approved files through
  // this authenticated API instead of exposing a Drive URL to students.
  const files = rows_('Files').filter(f => String(f.materialId) === String(r.id)).map(f => ({ id: String(f.id), name: f.name, mime: f.mime, sizeKB: Math.ceil(Number(f.sizeBytes || 0) / 1024), isImage: /^image\//.test(f.mime) }));
  return { id: String(r.id), unitId: String(r.unitId), unitCode: unit.code || '', unitName: unit.name || '', programmeId: unit.programmeId || '', programmeName: unit.programmeName || '', year: Number(unit.year || 1), semester: Number(unit.semester || 1), type: r.type, title: r.title, examType: r.examType || '', academicYear: r.academicYear || '', description: r.description || '', link: r.link || '', status: r.status, rejectReason: r.rejectReason || '', uploaderName: r.uploaderName || '', createdAt: r.createdAt, files: files, uploaderEmail: '' };
}
function getMaterial_(id, admin) { const r = rows_('Materials').find(x => String(x.id) === String(id) && (admin || x.status === 'approved')); if (!r) throw new Error('This material is not available.'); return materialView_(r); }
function search_(q, programmeId) {
  const term = q.trim().toLowerCase();
  const units = listUnits_(programmeId).filter(u => !term || (u.code + ' ' + u.name + ' ' + u.programmeName).toLowerCase().includes(term));
  const resources = rows_('Materials').filter(r => r.status === 'approved' && (!term || (r.title + ' ' + r.description).toLowerCase().includes(term))).map(materialView_);
  return { units: units, resources: resources };
}
function submit_(b, user) {
  if (!b.unitId || !['note', 'cat', 'paper', 'video'].includes(b.type) || !String(b.title || '').trim()) throw new Error('Add a unit, material type and title.');
  const unit = rows_('Units').find(u => String(u.id) === String(b.unitId) && truth_(u.active));
  if (!unit) throw new Error('Choose an active unit.');
  const link = String(b.link || '').trim();
  if (b.type === 'video' && !/^https:\/\/(www\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{6,}/i.test(link)) throw new Error('Paste a valid YouTube video link.');
  const id = Utilities.getUuid(), now = new Date().toISOString();
  const files = b.files || [];
  if (b.type !== 'video' && !files.length) throw new Error('Attach at least one file.');
  if (files.length > 5) throw new Error('Attach no more than 5 files.');
  append_('Materials', { id: id, unitId: b.unitId, type: b.type, title: String(b.title).trim(), examType: b.examType || '', academicYear: b.academicYear || '', description: String(b.description || '').slice(0, 1000), link: link, status: 'pending', uploaderUid: user.uid, uploaderName: user.name, createdAt: now, reviewedBy: '', rejectReason: '' });
  files.forEach(file => {
    const bytes = Utilities.base64Decode(String(file.data || ''));
    if (bytes.length > 15 * 1024 * 1024) throw new Error('Each file must be 15 MB or smaller.');
    const blob = Utilities.newBlob(bytes, mimeFromName_(file.name), safeName_(file.name));
    const driveFile = props_().folder.createFile(blob).setDescription('Study Labs material ' + id);
    append_('Files', { id: Utilities.getUuid(), materialId: id, driveFileId: driveFile.getId(), name: safeName_(file.name), mime: blob.getContentType(), sizeBytes: bytes.length, createdAt: now });
  });
  return { id: id, status: 'pending', files: files.length };
}
function preview_(b, user) {
  const f = rows_('Files').find(x => String(x.id) === String(b.fileId));
  if (!f) throw new Error('File not found.');
  const m = rows_('Materials').find(x => String(x.id) === String(f.materialId));
  if (!m || (m.status !== 'approved' && m.uploaderUid !== user.uid && !user.admin)) throw new Error('You do not have access to this file.');
  const blob = DriveApp.getFileById(f.driveFileId).getBlob();
  return { name: f.name, mime: f.mime, data: Utilities.base64Encode(blob.getBytes()) };
}
function review_(b, user) {
  const status = b.decision === 'approve' ? 'approved' : 'rejected';
  if (!update_('Materials', b.id, { status: status, reviewedBy: user.email, rejectReason: status === 'rejected' ? String(b.reason || 'Not approved') : '' })) throw new Error('Material not found.');
  return { status: status };
}
function adminQueue_() {
  return { pending: rows_('Materials').filter(r => r.status === 'pending').map(materialView_), pendingSuggestions: 0, openReports: rows_('Reports').filter(r => r.status === 'open').length };
}
function adminResources_(b) {
  const q = String(b.q || '').trim().toLowerCase(), status = String(b.status || '');
  return rows_('Materials').filter(r => (!status || r.status === status) && (!b.unitId || String(r.unitId) === String(b.unitId)) && (!q || (String(r.title) + ' ' + String(r.description) + ' ' + String(r.uploaderName)).toLowerCase().includes(q))).map(materialView_);
}
function deleteMine_(id, user) {
  const item = rows_('Materials').find(r => String(r.id) === String(id));
  if (!item || item.uploaderUid !== user.uid) throw new Error('You can only delete your own uploads.');
  return deleteMaterial_(id);
}
function report_(b, user) {
  if (!rows_('Materials').some(r => String(r.id) === String(b.resourceId) && r.status === 'approved')) throw new Error('Material not found.');
  append_('Reports', { id: Utilities.getUuid(), materialId: b.resourceId, reporterUid: user.uid, reason: String(b.reason || '').slice(0, 500), status: 'open', createdAt: new Date().toISOString(), resolution: '' });
  return { ok: true };
}
function deleteMaterial_(id) {
  const m = rows_('Materials').find(r => String(r.id) === String(id));
  if (!m) return { deleted: false };
  rows_('Files').filter(f => String(f.materialId) === String(id)).forEach(f => { try { DriveApp.getFileById(f.driveFileId).setTrashed(true); } catch (_) {} });
  removeRows_('Files', r => String(r.materialId) === String(id)); removeRows_('Materials', r => String(r.id) === String(id));
  return { deleted: true };
}
function addUnit_(b) {
  const code = String(b.code || '').trim().toUpperCase();
  if (!b.programmeId || !code || !String(b.name || '').trim()) throw new Error('Programme, unit code and unit name are required.');
  if (rows_('Units').some(u => String(u.programmeId) === String(b.programmeId) && String(u.year) === String(b.year) && String(u.semester) === String(b.semester) && String(u.code).toUpperCase() === code)) return { created: false };
  const now = new Date().toISOString(), id = Utilities.getUuid();
  append_('Units', { id: id, programmeId: b.programmeId, programmeName: b.programmeName || '', faculty: b.faculty || '', code: code, name: String(b.name).trim(), year: Number(b.year || 1), semester: Number(b.semester || 1), active: true, createdAt: now, updatedAt: now });
  return { created: true, id: id };
}
function editUnit_(b) { const patch = Object.assign({}, b, { updatedAt: new Date().toISOString() }); delete patch.id; return { ok: update_('Units', b.id, patch) }; }
function removeRows_(name, keepPredicate) {
  const sh = sheet_(name), rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    const o = {}; rows[0].forEach((h, j) => o[String(h)] = rows[i][j]);
    if (keepPredicate(o)) sh.deleteRow(i + 1);
  }
}
function truth_(v) { return v === true || String(v).toLowerCase() === 'true' || String(v) === '1'; }
function safeName_(s) { return String(s || 'study-material').replace(/[\\/:*?"<>|#%{}~&]/g, '_').slice(0, 150); }
function mimeFromName_(name) { const ext = String(name || '').split('.').pop().toLowerCase(); return ({ pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' })[ext] || 'application/octet-stream'; }
