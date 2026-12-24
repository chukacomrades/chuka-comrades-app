/**
 * Chuka Study Labs WhatsApp API adapter.
 * Deploy as a separate Google Apps Script Web App for the existing central
 * WhatsApp agent. It connects only to the dedicated Study Labs Supabase
 * project and the configured Google Drive folder.
 *
 * Script Properties required:
 *   STUDY_LABS_WHATSAPP_AGENT_KEY
 *   STUDY_LABS_SUPABASE_URL
 *   STUDY_LABS_SUPABASE_SERVICE_ROLE_KEY
 *   STUDY_LABS_DRIVE_FOLDER_ID
 *
 * Never expose the service-role key or Drive credentials to the browser/bot
 * client. The Node WhatsApp agent authenticates with the separate agent key.
 */

function doGet() {
  return slJson_({ ok: true, service: 'Chuka Study Labs WhatsApp API', status: 'online' });
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var props = PropertiesService.getScriptProperties();
    var expected = props.getProperty('STUDY_LABS_WHATSAPP_AGENT_KEY') || '';
    if (!expected || !body.agentKey || !slConstantTimeEqual_(String(body.agentKey), expected)) {
      return slJson_({ ok: false, error: 'Unauthorized Study Labs agent.' });
    }
    var data = slDispatch_(String(body.action || ''), body);
    return slJson_({ ok: true, data: data });
  } catch (err) {
    console.error('Study Labs API error:', err && err.stack ? err.stack : err);
    return slJson_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function slJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function slConstantTimeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function slProps_() {
  var p = PropertiesService.getScriptProperties();
  var url = String(p.getProperty('STUDY_LABS_SUPABASE_URL') || '').replace(/\/$/, '');
  var key = p.getProperty('STUDY_LABS_SUPABASE_SERVICE_ROLE_KEY') || '';
  var folder = p.getProperty('STUDY_LABS_DRIVE_FOLDER_ID') || '';
  if (!url || !key || !folder) throw new Error('Study Labs backend is not fully configured. Check Script Properties.');
  return { url: url, key: key, folder: folder };
}

function slRest_(table, method, filters, payload, select) {
  var cfg = slProps_();
  var parts = [];
  if (select) parts.push('select=' + encodeURIComponent(select));
  Object.keys(filters || {}).forEach(function (k) {
    var v = filters[k];
    if (v !== null && v !== undefined && v !== '') parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  });
  var url = cfg.url + '/rest/v1/' + encodeURIComponent(table) + (parts.length ? '?' + parts.join('&') : '');
  var options = {
    method: method || 'get',
    headers: {
      apikey: cfg.key,
      Authorization: 'Bearer ' + cfg.key,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    muteHttpExceptions: true
  };
  if (payload !== undefined && payload !== null) options.payload = JSON.stringify(payload);
  var response = UrlFetchApp.fetch(url, options);
  var status = response.getResponseCode();
  var text = response.getContentText();
  var data;
  try { data = text ? JSON.parse(text) : []; } catch (e) { throw new Error('Study Labs database returned invalid JSON.'); }
  if (status < 200 || status >= 300) {
    var detail = data && data.message ? data.message : (data && data.error ? data.error : text);
    throw new Error('Study Labs database error (' + status + '): ' + String(detail || 'Request failed').slice(0, 350));
  }
  return data;
}

function slGet_(table, filters, select) { return slRest_(table, 'get', filters, null, select); }
function slPost_(table, rows) { return slRest_(table, 'post', {}, rows, '*'); }
function slPatch_(table, filters, patch) { return slRest_(table, 'patch', filters, patch, '*'); }

function slEq_(value) { return 'eq.' + String(value); }
function slPhone_(value) {
  var n = String(value || '').replace(/\D/g, '');
  if (n.indexOf('0') === 0) n = '254' + n.slice(1);
  if (n.indexOf('254') !== 0 || n.length !== 12) throw new Error('A valid Kenyan WhatsApp number is required.');
  return n;
}
function slStudentId_(phone) {
  var rows = slGet_('sl_identity_links', { identity_type: 'eq.whatsapp', identity_value: slEq_(slPhone_(phone)), limit: '1' }, 'student_id');
  return rows.length ? rows[0].student_id : '';
}
function slRequireStudent_(phone) {
  var id = slStudentId_(phone);
  if (!id) throw new Error('You are not registered for Study Labs. Send STUDY LABS to register first.');
  return id;
}
function slProfile_(studentId) {
  var rows = slGet_('sl_student_profiles', { user_id: slEq_(studentId), limit: '1' }, '*');
  return rows.length ? rows[0] : null;
}
function slEnrollment_(studentId) {
  var rows = slGet_('sl_enrollments', { user_id: slEq_(studentId), limit: '1' }, 'id,programme_id,year_of_study,semester,status,academic_year_label,sl_programmes(name,code)');
  if (!rows.length) return null;
  var e = rows[0];
  e.programme_name = e.sl_programmes && e.sl_programmes.name || '';
  e.programme_code = e.sl_programmes && e.sl_programmes.code || '';
  return e;
}
function slRequireEnrollment_(studentId) {
  var e = slEnrollment_(studentId);
  if (!e) throw new Error('Your academic programme has not been registered.');
  return e;
}
function slRequireActiveEnrollment_(studentId) {
  var e = slRequireEnrollment_(studentId);
  if (e.status !== 'active') throw new Error('Your academic registration is awaiting verification. Unit access and uploads are enabled after approval.');
  return e;
}
function slRequireActiveUnit_(studentId, unitId) {
  var rows = slGet_('sl_student_units', {
    user_id: slEq_(studentId), programme_unit_id: slEq_(unitId), status: 'eq.active', limit: '1'
  }, 'id,user_id,programme_unit_id,status');
  if (!rows.length) throw new Error('That unit is not active on your Study Labs profile. Add it and wait for approval first.');
  return rows[0];
}
function slRequireSharedUnitAccess_(studentId, unitId) {
  var rows = slGet_('sl_student_units', { user_id: slEq_(studentId), status: 'eq.active' },
    'id,sl_programme_units(unit_id)');
  var allowed = rows.some(function (r) { return r.sl_programme_units && r.sl_programme_units.unit_id === unitId; });
  if (!allowed) throw new Error('You are not actively enrolled in this unit.');
}

function slDispatch_(action, b) {
  switch (action) {
    case 'sl_list_faculties':
      return slGet_('sl_faculties', { active: 'eq.true', order: 'sort_order.asc,name.asc' }, 'id,name,code');
    case 'sl_list_departments':
      return slGet_('sl_departments', { faculty_id: slEq_(b.facultyId), active: 'eq.true', order: 'sort_order.asc,name.asc' }, 'id,name,code,faculty_id');
    case 'sl_list_programmes':
      return slGet_('sl_programmes', { department_id: slEq_(b.departmentId), active: 'eq.true', order: 'sort_order.asc,name.asc' }, 'id,name,code,duration_years,department_id');
    case 'sl_get_profile':
      return slGetProfile_(b);
    case 'sl_registration_session_get':
      return slRegistrationSessionGet_(b);
    case 'sl_registration_session_save':
      return slRegistrationSessionSave_(b);
    case 'sl_registration_session_clear':
      return slRegistrationSessionClear_(b);
    case 'sl_register_student':
      return slRegisterStudent_(b);
    case 'sl_list_my_units':
      return slListMyUnits_(b);
    case 'sl_list_available_units':
      return slListAvailableUnits_(b);
    case 'sl_add_unit':
      return slAddUnit_(b);
    case 'sl_list_resources':
      return slListResources_(b);
    case 'sl_get_resource_media':
      return slGetResourceMedia_(b);
    case 'sl_submit_resource':
      return slSubmitResource_(b);
    case 'sl_list_my_submissions':
      return slListMySubmissions_(b);
    case 'sl_list_assignments':
      return slListAssignments_(b);
    case 'sl_create_assignment':
      return slCreateAssignment_(b);
    case 'sl_create_firebase_link_code':
      return slCreateFirebaseLinkCode_(b);
    case 'sl_consume_whatsapp_link_code':
      return slConsumeWhatsAppLinkCode_(b);
    case 'sl_set_notifications':
      return slSetNotifications_(b);
    case 'sl_notification_queue':
      return slNotificationQueue_();
    case 'sl_notification_mark':
      return slNotificationMark_(b);
    default:
      throw new Error('Unknown Study Labs action: ' + action);
  }
}

function slRegistrationSessionGet_(b) {
  var number = slPhone_(b.whatsappNumber);
  var rows = slGet_('sl_whatsapp_registration_sessions', {
    phone_e164: slEq_(number), expires_at: 'gt.' + new Date().toISOString(), limit: '1'
  }, 'state,registration_data,expires_at');
  if (!rows.length) return { exists: false };
  var data = rows[0].registration_data || {};
  return { exists: true, step: data.step || 'sl_reg_name', data: data.data || {} };
}
function slRegistrationSessionSave_(b) {
  var number = slPhone_(b.whatsappNumber);
  var step = String(b.step || 'sl_reg_name');
  if (step.indexOf('sl_reg_') !== 0) throw new Error('Invalid registration step.');
  var row = {
    phone_e164: number,
    state: step === 'sl_reg_confirm' ? 'awaiting_confirmation' : 'collecting',
    registration_data: { step: step, data: b.data || {} },
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  };
  var existing = slGet_('sl_whatsapp_registration_sessions', { phone_e164: slEq_(number), limit: '1' }, 'phone_e164');
  if (existing.length) slPatch_('sl_whatsapp_registration_sessions', { phone_e164: slEq_(number) }, row);
  else slPost_('sl_whatsapp_registration_sessions', row);
  return { saved: true };
}
function slRegistrationSessionClear_(b) {
  var number = slPhone_(b.whatsappNumber);
  slRest_('sl_whatsapp_registration_sessions', 'delete', { phone_e164: slEq_(number) }, null, '*');
  return { cleared: true };
}

function slGetProfile_(b) {
  var id = slStudentId_(b.whatsappNumber);
  if (!id) return { exists: false };
  var p = slProfile_(id);
  if (!p) return { exists: false };
  return { exists: true, user_id: id, full_name: p.full_name, email: p.email,
    whatsapp_number: p.whatsapp_number, whatsapp_notifications_enabled: p.whatsapp_notifications_enabled,
    profile_completed: p.profile_completed, enrollment: slEnrollment_(id) };
}

function slRegisterStudent_(b) {
  var number = slPhone_(b.whatsappNumber);
  if (slStudentId_(number)) throw new Error('This WhatsApp number is already registered. Send STUDY LABS to open your profile.');
  var name = String(b.fullName || '').trim();
  var email = String(b.email || '').trim();
  if (name.length < 2 || name.length > 120) throw new Error('Enter a valid full name.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email or leave it blank.');
  var programme = slGet_('sl_programmes', { id: slEq_(b.programmeId), active: 'eq.true', limit: '1' }, 'id,department_id,duration_years');
  if (!programme.length || programme[0].department_id !== b.departmentId) throw new Error('The selected programme is not in the selected department. Please restart registration.');
  var department = slGet_('sl_departments', { id: slEq_(b.departmentId), faculty_id: slEq_(b.facultyId), active: 'eq.true', limit: '1' }, 'id');
  if (!department.length) throw new Error('The selected department does not belong to that faculty.');
  var year = Number(b.year), semester = Number(b.semester);
  if (!Number.isInteger(year) || year < 1 || year > Number(programme[0].duration_years || 4)) throw new Error('Invalid year of study.');
  if (![1, 2].includes(semester)) throw new Error('Invalid semester.');

  var studentId = 'wa_' + Utilities.getUuid().replace(/-/g, '');
  var profile = {
    user_id: studentId, full_name: name, email: email, whatsapp_number: number,
    whatsapp_verified_at: new Date().toISOString(), whatsapp_notifications_enabled: false,
    profile_completed: true
  };
  slPost_('sl_student_profiles', profile);
  try {
    slPost_('sl_identity_links', { student_id: studentId, identity_type: 'whatsapp', identity_value: number, verified_at: new Date().toISOString() });
    slPost_('sl_enrollments', { user_id: studentId, programme_id: b.programmeId, year_of_study: year, semester: semester, status: 'pending_verification' });
  } catch (err) {
    try { slRest_('sl_student_profiles', 'delete', { user_id: slEq_(studentId) }, null, '*'); } catch (ignored) {}
    throw err;
  }
  return { studentId: studentId, status: 'pending_verification' };
}

function slListMyUnits_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  return slGet_('sl_student_units', {
    user_id: slEq_(studentId), order: 'created_at.desc'
  }, 'id,status,programme_unit_id,sl_programme_units(id,unit_id,year_of_study,semester,programme_id,sl_units(id,code,name))');
}

function slListAvailableUnits_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var e = slRequireEnrollment_(studentId);
  var rows = slGet_('sl_programme_units', {
    programme_id: slEq_(e.programme_id), year_of_study: slEq_(e.year_of_study),
    semester: slEq_(e.semester), active: 'eq.true', order: 'created_at.asc'
  }, 'id,year_of_study,semester,programme_id,sl_units(id,code,name)');
  var selected = slGet_('sl_student_units', { user_id: slEq_(studentId) }, 'programme_unit_id');
  var existing = {};
  selected.forEach(function (x) { existing[x.programme_unit_id] = true; });
  return rows.filter(function (x) { return !existing[x.id]; });
}

function slAddUnit_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var e = slRequireEnrollment_(studentId);
  var unitId = String(b.programmeUnitId || '');
  var rows = slGet_('sl_programme_units', {
    id: slEq_(unitId), programme_id: slEq_(e.programme_id),
    year_of_study: slEq_(e.year_of_study), semester: slEq_(e.semester), active: 'eq.true', limit: '1'
  }, 'id');
  if (!rows.length) throw new Error('That unit is not part of your active programme, year and semester.');
  var prior = slGet_('sl_student_units', { user_id: slEq_(studentId), programme_unit_id: slEq_(unitId), limit: '1' }, 'id,status');
  if (prior.length) return { alreadyAdded: true, status: prior[0].status };
  slPost_('sl_student_units', { user_id: studentId, programme_unit_id: unitId, status: 'pending', source: 'whatsapp' });
  return { added: true, status: 'pending' };
}

function slListResources_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  slRequireActiveUnit_(studentId, b.programmeUnitId);
  var mapping = slGet_('sl_programme_units', { id: slEq_(b.programmeUnitId), limit: '1' }, 'unit_id');
  if (!mapping.length) throw new Error('Unit mapping not found.');
  var filters = { unit_id: slEq_(mapping[0].unit_id), status: 'eq.approved', order: 'created_at.desc' };
  if (b.resourceType) filters.resource_type = slEq_(b.resourceType);
  return slGet_('sl_resources', filters, 'id,resource_type,title,description,file_name,mime_type,file_size_bytes,created_at,programme_unit_id,unit_id,drive_file_id,external_url');
}

function slGetResourceMedia_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var rows = slGet_('sl_resources', { id: slEq_(b.resourceId), status: 'eq.approved', limit: '1' }, 'id,title,programme_unit_id,unit_id,drive_file_id,file_name,mime_type,external_url');
  if (!rows.length) throw new Error('Resource not found or no longer available.');
  slRequireSharedUnitAccess_(studentId, rows[0].unit_id);
  if (!rows[0].drive_file_id) {
    if (rows[0].external_url) return { url: rows[0].external_url };
    throw new Error('This resource has no attached file.');
  }
  var file = DriveApp.getFileById(rows[0].drive_file_id);
  var blob = file.getBlob();
  var bytes = blob.getBytes();
  if (bytes.length > 10 * 1024 * 1024) throw new Error('This file is larger than the current WhatsApp delivery limit. Please ask an administrator for a smaller copy.');
  return { data: Utilities.base64Encode(bytes), mimeType: blob.getContentType() || rows[0].mime_type || 'application/octet-stream', fileName: file.getName() || rows[0].file_name || rows[0].title };
}

function slSubmitResource_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  slRequireActiveUnit_(studentId, b.programmeUnitId);
  var mapping = slGet_('sl_programme_units', { id: slEq_(b.programmeUnitId), limit: '1' }, 'unit_id');
  if (!mapping.length) throw new Error('Unit mapping not found.');
  var sharedUnitId = mapping[0].unit_id;
  var providerId = String(b.providerMessageId || '').trim();
  if (!providerId) throw new Error('Missing WhatsApp message ID.');
  var duplicate = slGet_('sl_whatsapp_upload_intake', { provider_message_id: slEq_(providerId), limit: '1' }, 'id,submission_id,status');
  if (duplicate.length) return { duplicate: true, submissionId: duplicate[0].submission_id, status: duplicate[0].status };
  var type = String(b.resourceType || '');
  if (['lecture_note', 'cat', 'past_paper'].indexOf(type) < 0) throw new Error('Invalid resource type.');
  var title = String(b.title || '').trim();
  if (title.length < 3 || title.length > 200) throw new Error('Enter a title between 3 and 200 characters.');
  var data = String(b.data || '');
  if (!data) throw new Error('The uploaded file is empty.');
  var raw = Utilities.base64Decode(data);
  if (raw.length > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB.');
  var name = String(b.fileName || 'study-material').replace(/[\\/:*?"<>|]/g, '_').slice(0, 180);
  var mime = String(b.mimeType || 'application/octet-stream');
  var blob = Utilities.newBlob(raw, mime, name);
  var folder = DriveApp.getFolderById(slProps_().folder);
  var file = folder.createFile(blob);
  var submissionId = '';
  try {
    var submission = slPost_('sl_resource_submissions', {
      programme_unit_id: b.programmeUnitId, unit_id: sharedUnitId, submitter_user_id: studentId,
      submission_channel: 'whatsapp', resource_type: type, title: title,
      drive_file_id: file.getId(), mime_type: mime, file_name: name,
      file_size_bytes: raw.length, status: 'pending'
    });
    submissionId = submission[0].id;
    slPost_('sl_whatsapp_upload_intake', {
      provider_message_id: providerId, student_id: studentId,
      programme_unit_id: b.programmeUnitId, submission_id: submissionId,
      status: 'submitted', provider_media_id: '', file_name: name,
      mime_type: mime, file_size_bytes: raw.length
    });
    return { submissionId: submissionId, status: 'pending' };
  } catch (err) {
    if (submissionId) {
      try { slRest_('sl_resource_submissions', 'delete', { id: slEq_(submissionId) }, null, '*'); } catch (ignoredSubmission) {}
    }
    try { file.setTrashed(true); } catch (ignoredFile) {}
    throw err;
  }
}

function slListMySubmissions_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  return slGet_('sl_resource_submissions', { submitter_user_id: slEq_(studentId), order: 'created_at.desc', limit: '30' }, 'id,title,resource_type,status,review_note,created_at,programme_unit_id');
}

function slListAssignments_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var units = slGet_('sl_student_units', { user_id: slEq_(studentId), status: 'eq.active' }, 'programme_unit_id');
  var out = [];
  units.forEach(function (u) {
    var rows = slGet_('sl_assignments', { programme_unit_id: slEq_(u.programme_unit_id), status: 'neq.removed', order: 'due_at.asc.nullslast', limit: '20' }, 'id,title,instructions,due_at,source_label,status,created_at,programme_unit_id');
    rows.forEach(function (r) {
      var pu = slGet_('sl_programme_units', { id: slEq_(r.programme_unit_id), limit: '1' }, 'sl_units(code,name)');
      r.unit_code = pu.length && pu[0].sl_units ? pu[0].sl_units.code : '';
      r.unit_name = pu.length && pu[0].sl_units ? pu[0].sl_units.name : '';
      out.push(r);
    });
  });
  return out.sort(function (a, b) { return String(a.due_at || '9999').localeCompare(String(b.due_at || '9999')); }).slice(0, 30);
}

function slCreateAssignment_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  slRequireActiveUnit_(studentId, b.programmeUnitId);
  var title = String(b.title || '').trim();
  if (title.length < 3 || title.length > 200) throw new Error('Assignment title must be 3–200 characters.');
  var due = String(b.dueAt || '').trim();
  var dueAt = null;
  if (due) {
    var parsed = new Date(due.replace(' ', 'T') + (due.length === 16 ? ':00+03:00' : ''));
    if (isNaN(parsed.getTime())) throw new Error('Invalid due date.');
    dueAt = parsed.toISOString();
  }
  var rows = slPost_('sl_assignments', {
    programme_unit_id: b.programmeUnitId, creator_user_id: studentId,
    title: title, instructions: String(b.instructions || '').slice(0, 10000),
    due_at: dueAt, source_label: 'Student submitted', status: 'student_submitted'
  });
  return { id: rows[0].id };
}

function slSha256_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function slCreateFirebaseLinkCode_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var code = Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  slPost_('sl_whatsapp_link_codes', {
    code_hash: slSha256_(code), student_id: studentId,
    purpose: 'link_firebase', expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
  });
  return { code: code, expiresInMinutes: 10 };
}

function slConsumeWhatsAppLinkCode_(b) {
  var number = slPhone_(b.whatsappNumber);
  var code = String(b.code || '').trim().toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(code)) throw new Error('Enter the 8-character linking code shown in the app.');
  var hash = slSha256_(code);
  var rows = slGet_('sl_whatsapp_link_codes', {
    code_hash: slEq_(hash), purpose: 'eq.link_whatsapp',
    expected_phone_e164: slEq_(number), consumed_at: 'is.null', limit: '1'
  }, 'id,student_id,expires_at,attempts');
  if (!rows.length) {
    var activeCodes = slGet_('sl_whatsapp_link_codes', {
      purpose: 'eq.link_whatsapp', expected_phone_e164: slEq_(number),
      consumed_at: 'is.null', expires_at: 'gt.' + new Date().toISOString()
    }, 'id,attempts');
    activeCodes.forEach(function (item) {
      var attempts = Math.min(10, Number(item.attempts || 0) + 1);
      slPatch_('sl_whatsapp_link_codes', { id: slEq_(item.id) }, {
        attempts: attempts,
        consumed_at: attempts >= 5 ? new Date().toISOString() : null
      });
    });
    throw new Error('That code is invalid, expired, already used or was created for another WhatsApp number.');
  }
  var link = rows[0];
  if (Number(link.attempts || 0) >= 5) throw new Error('Too many attempts. Generate a new code in the app.');
  if (new Date(link.expires_at).getTime() < Date.now()) throw new Error('That linking code has expired. Generate a new one in the app.');
  var existing = slGet_('sl_identity_links', { identity_type: 'eq.whatsapp', identity_value: slEq_(number), limit: '1' }, 'student_id');
  if (existing.length && existing[0].student_id !== link.student_id) throw new Error('This WhatsApp number is already linked to another Study Labs profile. Contact an administrator.');
  if (!existing.length) slPost_('sl_identity_links', { student_id: link.student_id, identity_type: 'whatsapp', identity_value: number, verified_at: new Date().toISOString() });
  slPatch_('sl_student_profiles', { user_id: slEq_(link.student_id) }, { whatsapp_number: number, whatsapp_verified_at: new Date().toISOString() });
  slPatch_('sl_whatsapp_link_codes', { id: slEq_(link.id) }, { consumed_at: new Date().toISOString() });
  return { linked: true };
}

function slSetNotifications_(b) {
  var studentId = slRequireStudent_(b.whatsappNumber);
  var enabled = String(b.enabled) === 'true' || b.enabled === true;
  slPatch_('sl_student_profiles', { user_id: slEq_(studentId) }, { whatsapp_notifications_enabled: enabled });
  return { enabled: enabled };
}

function slNotificationQueue_() {
  var queued = slGet_('sl_assignment_notification_outbox', { status: 'in.(queued,failed)', order: 'created_at.asc', limit: '50' }, 'id,assignment_id,recipient_user_id,whatsapp_number,attempts');
  var stale = slGet_('sl_assignment_notification_outbox', { status: 'eq.sending', last_attempt_at: 'lt.' + new Date(Date.now() - 5 * 60 * 1000).toISOString(), order: 'created_at.asc', limit: '50' }, 'id,assignment_id,recipient_user_id,whatsapp_number,attempts');
  var seen = {};
  var rows = queued.concat(stale).filter(function (r) { if (seen[r.id]) return false; seen[r.id] = true; return true; });
  return rows.map(function (r) {
    slPatch_('sl_assignment_notification_outbox', { id: slEq_(r.id) }, { status: 'sending', last_attempt_at: new Date().toISOString() });
    var a = slGet_('sl_assignments', { id: slEq_(r.assignment_id), limit: '1' }, 'title,due_at,programme_unit_id');
    r.assignment = a[0] || {};
    return r;
  });
}
function slNotificationMark_(b) {
  var status = String(b.status || 'sent');
  if (['sent', 'failed', 'skipped'].indexOf(status) < 0) throw new Error('Invalid notification status.');
  var patch = { status: status, attempts: Number(b.attempts || 0) + 1, last_error: String(b.error || '').slice(0, 500) };
  if (status === 'sent') patch.sent_at = new Date().toISOString();
  slPatch_('sl_assignment_notification_outbox', { id: slEq_(b.id) }, patch);
  return { updated: true };
}
