'use strict';

// Chuka Study Labs service module for the EXISTING central WhatsApp agent.
// Hostel and eFootball continue using their own APIs and data stores.
const { MessageMedia } = require('whatsapp-web.js');

module.exports = function installStudyLabs({ H, COMMANDS, client, reply, go, setSession, resetSession, digits, isKenyanJid }) {
  const API_URL = (process.env.STUDY_LABS_API_URL || '').trim();
  const API_KEY = (process.env.STUDY_LABS_API_KEY || '').trim();
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

  class StudyLabsError extends Error {}
  const norm = value => String(value || '').trim().toLowerCase();

  async function api(action, payload = {}) {
    if (!API_URL) throw new StudyLabsError('Study Labs is not configured yet.');
    if (!API_KEY) throw new StudyLabsError('Study Labs API key is missing from the bot environment.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    let response;
    try {
      response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload, agentKey: API_KEY }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name === 'AbortError') throw new StudyLabsError('Study Labs server took too long to respond. Please try again.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
    const raw = await response.text();
    let result;
    try { result = JSON.parse(raw); }
    catch { throw new StudyLabsError('Study Labs backend returned an invalid response.'); }
    if (!response.ok || !result.ok) throw new StudyLabsError(result.error || `Study Labs request failed (${response.status}).`);
    return result.data;
  }

  async function safeApi(msg, action, payload = {}) {
    try { return await api(action, payload); }
    catch (error) {
      console.error(`[Study Labs:${action}]`, error.message);
      await reply(msg, `⚠️ ${error.message || 'Study Labs is temporarily unavailable.'}`);
      return null;
    }
  }

  async function persistRegistration(userId, session) {
    try {
      await api('sl_registration_session_save', { whatsappNumber: phone(userId), step: session.step, data: session.data });
    } catch (error) { console.error('[Study Labs registration session]', error.message); }
  }
  async function clearRegistration(userId) {
    try { await api('sl_registration_session_clear', { whatsappNumber: phone(userId) }); }
    catch (error) { console.error('[Study Labs registration clear]', error.message); }
  }
  async function goPersist(userId, session, step) {
    go(userId, session, step);
    if (step.indexOf('sl_reg_') === 0) await persistRegistration(userId, session);
  }
  function registrationResumeText(session) {
    const d = session.data || {};
    switch (session.step) {
      case 'sl_reg_name': return 'Your registration was paused. What is your full name?';
      case 'sl_reg_email': return 'Your name is saved. Enter your email address, or type *skip*.';
      case 'sl_reg_faculty': return 'Select your faculty:\n\n' + listText(d.faculties, f => f.name) + '\n\nReply with its number.';
      case 'sl_reg_department': return `Faculty: *${d.faculty?.name || ''}*\n\nSelect your department:\n\n${listText(d.departments, x => x.name)}\n\nReply with its number.`;
      case 'sl_reg_programme': return `Department: *${d.department?.name || ''}*\n\nSelect your programme:\n\n${listText(d.programmes, x => `${x.name} (${x.code})`)}\n\nReply with its number.`;
      case 'sl_reg_year': return `Programme: *${d.programme?.name || ''}*\n\nWhich year are you in? Reply with a number.`;
      case 'sl_reg_semester': return 'Which semester are you currently taking?\n\n1️⃣ Semester 1\n2️⃣ Semester 2';
      case 'sl_reg_confirm': return 'Your registration details are saved. Reply *1* to confirm or *2* to cancel.';
      default: return 'Your registration was paused. Send *STUDY LABS* to continue.';
    }
  }

  const phone = userId => digits(userId);
  const isValidSender = userId => typeof isKenyanJid === 'function' ? isKenyanJid(userId) : /^254[17]\d{8}$/.test(phone(userId));

  async function showMenu(msg, userId, profile) {
    const p = profile || await safeApi(msg, 'sl_get_profile', { whatsappNumber: phone(userId) });
    if (!p) {
      setSession(userId, 'sl_reg_name', {});
      return reply(msg, '📚 *CHUKA STUDY LABS REGISTRATION*\n\nLet’s create your academic profile.\n\nWhat is your full name?');
    }
    const enrollment = p.enrollment || {};
    setSession(userId, 'sl_menu', {});
    return reply(msg,
      '📚 *CHUKA STUDY LABS*\n' +
      `Welcome, ${p.full_name || p.fullName || 'student'}!\n` +
      `${enrollment.status === 'active' ? '🟢 Academic profile active' : '🕒 Academic profile awaiting verification'}\n\n` +
      '*Choose a service*\n' +
      '1️⃣ My academic profile\n' +
      '2️⃣ My registered units\n' +
      '3️⃣ Lecture notes\n' +
      '4️⃣ CATs\n' +
      '5️⃣ Past papers\n' +
      '6️⃣ Upload learning material\n' +
      '7️⃣ My submissions\n' +
      '8️⃣ Assignments and deadlines\n' +
      '9️⃣ Add a unit\n' +
      '🔟 Link my app account\n' +
      'To link an app-first account, type *LINK ACCOUNT*. To generate a code for your WhatsApp-first account, choose 10.\nNotifications: type *NOTIFICATIONS ON* or *NOTIFICATIONS OFF*.\nSend *MENU* to return to the main services menu.'
    );
  }

  async function start(msg, userId) {
    if (!isValidSender(userId)) return reply(msg, '⚠️ I could not verify your WhatsApp number. Send *WHOAMI* and contact an administrator if it is incorrect.');
    const profile = await safeApi(msg, 'sl_get_profile', { whatsappNumber: phone(userId) });
    if (profile === null) return;
    if (!profile || profile.exists === false) {
      const saved = await safeApi(msg, 'sl_registration_session_get', { whatsappNumber: phone(userId) });
      if (saved === null) return;
      if (saved && saved.exists && saved.step) {
        setSession(userId, saved.step, saved.data || {});
        return reply(msg, '📚 *CHUKA STUDY LABS REGISTRATION*\n\n' + registrationResumeText({ step: saved.step, data: saved.data || {} }));
      }
      const session = setSession(userId, 'sl_reg_name', {});
      await persistRegistration(userId, session);
      return reply(msg, '📚 *CHUKA STUDY LABS REGISTRATION*\n\nYou can register entirely here on WhatsApp.\n\nWhat is your full name?');
    }
    resetSession(userId);
    return showMenu(msg, userId, profile);
  }

  function listText(items, labelFn) {
    return (items || []).map((item, i) => `*${i + 1}.* ${labelFn(item)}`).join('\n');
  }
  function selected(items, text) {
    const n = Number.parseInt(String(text).trim(), 10);
    return Number.isInteger(n) && n >= 1 && n <= (items || []).length ? items[n - 1] : null;
  }
  async function getProfile(msg, userId) {
    const p = await safeApi(msg, 'sl_get_profile', { whatsappNumber: phone(userId) });
    if (!p) return null;
    return p;
  }
  async function activeUnits(msg, userId) {
    const data = await safeApi(msg, 'sl_list_my_units', { whatsappNumber: phone(userId) });
    if (!data) return null;
    const units = Array.isArray(data) ? data : (data.units || []);
    return units.filter(u => u.status === 'active');
  }
  function unitLabel(u) {
    const pu = u.sl_programme_units || u.programmeUnit || u;
    const unit = pu.sl_units || pu.unit || pu;
    return `${unit.code || u.code || 'UNIT'} — ${unit.name || u.name || 'Unit'} (Year ${pu.year_of_study || u.year || '?'}, Sem ${pu.semester || u.semester || '?'})`;
  }

  // ---------------- Registration flow ----------------
  H.sl_reg_name = async (msg, userId, s, text) => {
    const name = String(text || '').trim();
    if (name.length < 2 || name.length > 120) return reply(msg, 'Enter your full name (2–120 characters).');
    s.data.fullName = name; await goPersist(userId, s, 'sl_reg_email');
    return reply(msg, 'Enter your email address, or type *skip* if you do not have one.');
  };
  H.sl_reg_email = async (msg, userId, s, text) => {
    const email = norm(text) === 'skip' ? '' : String(text || '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(msg, 'That email does not look valid. Enter it again or type *skip*.');
    s.data.email = email;
    const faculties = await safeApi(msg, 'sl_list_faculties'); if (!faculties) return;
    if (!faculties.length) { resetSession(userId); await clearRegistration(userId); return reply(msg, 'Study Labs registration is being prepared. The Main Campus faculty and programme catalogue has not been loaded yet. Please try again after the administrator publishes it.'); }
    s.data.faculties = faculties;
    await goPersist(userId, s, 'sl_reg_faculty');
    return reply(msg, 'Select your faculty:\n\n' + listText(faculties, f => f.name) + '\n\nReply with its number.');
  };
  H.sl_reg_faculty = async (msg, userId, s, text) => {
    const item = selected(s.data.faculties, text); if (!item) return reply(msg, 'Choose a valid faculty number.');
    s.data.faculty = item;
    const rows = await safeApi(msg, 'sl_list_departments', { facultyId: item.id }); if (!rows) return;
    if (!rows.length) return reply(msg, 'No active departments are listed for this faculty yet. Please contact Study Labs administration.');
    s.data.departments = rows; await goPersist(userId, s, 'sl_reg_department');
    return reply(msg, `Faculty: *${item.name}*\n\nSelect your department:\n\n${listText(rows, x => x.name)}\n\nReply with its number.`);
  };
  H.sl_reg_department = async (msg, userId, s, text) => {
    const item = selected(s.data.departments, text); if (!item) return reply(msg, 'Choose a valid department number.');
    s.data.department = item;
    const rows = await safeApi(msg, 'sl_list_programmes', { departmentId: item.id }); if (!rows) return;
    if (!rows.length) return reply(msg, 'No active undergraduate programmes are listed for this department yet. Please contact Study Labs administration.');
    s.data.programmes = rows; await goPersist(userId, s, 'sl_reg_programme');
    return reply(msg, `Department: *${item.name}*\n\nSelect your programme:\n\n${listText(rows, x => `${x.name} (${x.code})`)}\n\nReply with its number.`);
  };
  H.sl_reg_programme = async (msg, userId, s, text) => {
    const item = selected(s.data.programmes, text); if (!item) return reply(msg, 'Choose a valid programme number.');
    s.data.programme = item; await goPersist(userId, s, 'sl_reg_year');
    const years = Math.max(1, Math.min(10, Number(item.duration_years || 4)));
    return reply(msg, `Programme: *${item.name}*\n\nWhich year are you in? Reply with a number from *1 to ${years}*. `);
  };
  H.sl_reg_year = async (msg, userId, s, text) => {
    const n = Number.parseInt(text, 10), max = Math.max(1, Math.min(10, Number(s.data.programme.duration_years || 4)));
    if (!Number.isInteger(n) || n < 1 || n > max) return reply(msg, `Enter a year from 1 to ${max}.`);
    s.data.year = n; await goPersist(userId, s, 'sl_reg_semester');
    return reply(msg, 'Which semester are you currently taking?\n\n1️⃣ Semester 1\n2️⃣ Semester 2');
  };
  H.sl_reg_semester = async (msg, userId, s, text) => {
    const n = Number.parseInt(text, 10); if (![1, 2].includes(n)) return reply(msg, 'Reply 1 for Semester 1 or 2 for Semester 2.');
    s.data.semester = n; await goPersist(userId, s, 'sl_reg_confirm');
    return reply(msg,
      'Please confirm your registration details:\n\n' +
      `Name: ${s.data.fullName}\nEmail: ${s.data.email || 'Not provided'}\nFaculty: ${s.data.faculty.name}\nDepartment: ${s.data.department.name}\nProgramme: ${s.data.programme.name}\nYear: ${s.data.year}\nSemester: ${n}\nWhatsApp: ${phone(userId)}\n\n` +
      'Reply *1* to confirm or *2* to cancel.'
    );
  };
  H.sl_reg_confirm = async (msg, userId, s, text) => {
    if (text === '2') { resetSession(userId); await clearRegistration(userId); return reply(msg, 'Registration cancelled. Send *STUDY LABS* whenever you are ready.'); }
    if (text !== '1') return reply(msg, 'Reply 1 to confirm or 2 to cancel.');
    const result = await safeApi(msg, 'sl_register_student', {
      whatsappNumber: phone(userId), fullName: s.data.fullName, email: s.data.email,
      facultyId: s.data.faculty.id, departmentId: s.data.department.id,
      programmeId: s.data.programme.id, year: s.data.year, semester: s.data.semester,
    });
    if (!result) return;
    resetSession(userId);
    await clearRegistration(userId);
    return reply(msg, `✅ *STUDY LABS PROFILE CREATED*\n\nYour WhatsApp number is verified. Your academic registration is *pending verification* by Study Labs administration. You can add units now; unit access will be enabled after approval.\n\nSend *STUDY LABS* to open your menu.`);
  };

  // ---------------- Profile and unit catalogue ----------------
  async function showProfile(msg, userId) {
    const p = await getProfile(msg, userId); if (!p) return;
    const e = p.enrollment || {};
    return reply(msg, `👤 *MY STUDY LABS PROFILE*\n\nName: ${p.full_name || p.fullName}\nEmail: ${p.email || '—'}\nWhatsApp: ${p.whatsapp_number || phone(userId)}\nProgramme: ${e.programme_name || '—'}\nYear: ${e.year_of_study || '—'}\nSemester: ${e.semester || '—'}\nRegistration: ${e.status || 'pending verification'}\nNotifications: ${p.whatsapp_notifications_enabled ? 'On' : 'Off'}`);
  }
  async function showUnits(msg, userId) {
    const rows = await safeApi(msg, 'sl_list_my_units', { whatsappNumber: phone(userId) }); if (!rows) return;
    const units = Array.isArray(rows) ? rows : (rows.units || []);
    if (!units.length) return reply(msg, 'You have not added any units yet. Send *ADD UNIT* to select your units.');
    return reply(msg, '📚 *MY UNITS*\n\n' + units.map((u, i) => `${i + 1}. ${unitLabel(u)}\n   Status: ${u.status || 'pending'}`).join('\n\n') + '\n\nSend *ADD UNIT* to add another unit.');
  }
  async function startAddUnit(msg, userId) {
    const rows = await safeApi(msg, 'sl_list_available_units', { whatsappNumber: phone(userId) }); if (!rows) return;
    const units = Array.isArray(rows) ? rows : (rows.units || []);
    if (!units.length) return reply(msg, 'No additional units are available for your current programme, year and semester. Your academic registration may still be awaiting verification.');
    setSession(userId, 'sl_add_unit_pick', { units });
    return reply(msg, '➕ *ADD A UNIT*\n\n' + listText(units, unitLabel) + '\n\nReply with the unit number.');
  }
  H.sl_add_unit_pick = async (msg, userId, s, text) => {
    const item = selected(s.data.units, text); if (!item) return reply(msg, 'Choose a valid unit number.');
    const pu = item.sl_programme_units || item.programmeUnit || item;
    const result = await safeApi(msg, 'sl_add_unit', { whatsappNumber: phone(userId), programmeUnitId: pu.id || item.programme_unit_id });
    if (!result) return;
    resetSession(userId);
    return reply(msg, `✅ ${unitLabel(item)} has been submitted for unit-access approval. You will be able to access shared materials once it is active.`);
  };

  // ---------------- Resource browsing ----------------
  async function startBrowse(msg, userId, resourceType) {
    const units = await activeUnits(msg, userId); if (!units) return;
    if (!units.length) return reply(msg, 'You do not have any active units yet. Add units or wait for your academic registration to be verified.');
    setSession(userId, 'sl_browse_unit', { units, resourceType });
    return reply(msg, `📂 *${resourceType === 'lecture_note' ? 'LECTURE NOTES' : resourceType === 'cat' ? 'CATs' : 'PAST PAPERS'}*\n\nChoose a unit:\n\n${listText(units, unitLabel)}\n\nReply with its number.`);
  }
  H.sl_browse_unit = async (msg, userId, s, text) => {
    const item = selected(s.data.units, text); if (!item) return reply(msg, 'Choose a valid unit number.');
    const pu = item.sl_programme_units || item.programmeUnit || item;
    const unitId = pu.id || item.programme_unit_id;
    const resources = await safeApi(msg, 'sl_list_resources', { whatsappNumber: phone(userId), programmeUnitId: unitId, resourceType: s.data.resourceType });
    if (!resources) return;
    const rows = Array.isArray(resources) ? resources : (resources.resources || []);
    if (!rows.length) { resetSession(userId); return reply(msg, 'No approved resources are available for that unit yet. You can contribute by sending *UPLOAD*.'); }
    s.data.resources = rows; s.data.unitId = unitId; go(userId, s, 'sl_resource_pick');
    return reply(msg, `📄 *AVAILABLE RESOURCES*\n${unitLabel(item)}\n\n${listText(rows, r => `${r.title}${r.academic_year_label ? ` (${r.academic_year_label})` : ''}`)}\n\nReply with a number to receive the document, or *0* to cancel.`);
  };
  H.sl_resource_pick = async (msg, userId, s, text) => {
    if (text === '0') { resetSession(userId); return reply(msg, 'Cancelled. Send *STUDY LABS* to return to the menu.'); }
    const resource = selected(s.data.resources, text); if (!resource) return reply(msg, 'Choose a valid resource number or 0 to cancel.');
    const file = await safeApi(msg, 'sl_get_resource_media', { whatsappNumber: phone(userId), resourceId: resource.id });
    if (!file) return;
    if (file.data && file.mimeType) {
      const media = new MessageMedia(file.mimeType, file.data, file.fileName || resource.file_name || 'study-resource');
      await client.sendMessage(msg.from, media, { caption: `📚 ${resource.title}\n${resource.unit_code || ''} · ${resource.resource_type || ''}` });
    } else if (file.url) {
      await reply(msg, `📚 *${resource.title}*\n${file.url}\n\nThis access link is temporary.`);
    } else {
      await reply(msg, 'The resource was found, but a document link could not be generated. Please try again later.');
    }
    resetSession(userId);
  };

  // ---------------- Upload via WhatsApp ----------------
  async function startUpload(msg, userId) {
    const units = await activeUnits(msg, userId); if (!units) return;
    if (!units.length) return reply(msg, 'You need an active unit before uploading. Add your units or wait for approval first.');
    setSession(userId, 'sl_upload_unit', { units });
    return reply(msg, '📤 *UPLOAD LEARNING MATERIAL*\n\nChoose the unit for this upload:\n\n' + listText(units, unitLabel) + '\n\nReply with its number.');
  }
  H.sl_upload_unit = async (msg, userId, s, text) => {
    const item = selected(s.data.units, text); if (!item) return reply(msg, 'Choose a valid unit number.');
    const pu = item.sl_programme_units || item.programmeUnit || item;
    s.data.unitId = pu.id || item.programme_unit_id;
    go(userId, s, 'sl_upload_type');
    return reply(msg, 'What are you uploading?\n\n1️⃣ Lecture notes\n2️⃣ CAT\n3️⃣ Past paper');
  };
  H.sl_upload_type = async (msg, userId, s, text) => {
    const types = { '1': 'lecture_note', '2': 'cat', '3': 'past_paper' };
    if (!types[text]) return reply(msg, 'Reply 1, 2 or 3.');
    s.data.resourceType = types[text]; go(userId, s, 'sl_upload_title');
    return reply(msg, 'Enter a clear title for the document (for example, *CAT 1 — 2025*).');
  };
  H.sl_upload_title = async (msg, userId, s, text) => {
    const title = String(text || '').trim();
    if (title.length < 3 || title.length > 200) return reply(msg, 'The title must be 3–200 characters. Enter it again.');
    s.data.title = title; go(userId, s, 'sl_upload_file');
    return reply(msg, 'Now attach the document or image as a WhatsApp file. Supported formats: PDF, DOC, DOCX, PPT, PPTX, JPG and PNG. Maximum 10 MB.');
  };
  H.sl_upload_file = async (msg, userId, s) => {
    if (!msg.hasMedia) return reply(msg, 'Please attach the document as a WhatsApp file. You can also type *CANCEL*.');
    let media;
    try { media = await msg.downloadMedia(); }
    catch (error) { return reply(msg, 'I could not download that attachment. Please send it again.'); }
    if (!media || !media.data) return reply(msg, 'That attachment could not be read. Please send a PDF, Office document or image.');
    const bytes = Math.floor(media.data.length * 0.75);
    if (bytes > MAX_UPLOAD_BYTES) return reply(msg, 'That file is larger than 10 MB. Please compress it to 10 MB or less and send it again.');
    const name = String(media.filename || `study-material-${Date.now()}`).replace(/[\\/:*?"<>|]/g, '_').slice(0, 180);
    const allowed = /\.(pdf|doc|docx|ppt|pptx|jpg|jpeg|png)$/i.test(name) || /^image\/(jpeg|png)$/.test(media.mimetype || '');
    if (!allowed) return reply(msg, 'Unsupported file type. Send PDF, DOC, DOCX, PPT, PPTX, JPG or PNG.');
    const result = await safeApi(msg, 'sl_submit_resource', {
      whatsappNumber: phone(userId), programmeUnitId: s.data.unitId,
      resourceType: s.data.resourceType, title: s.data.title,
      providerMessageId: msg.id && msg.id._serialized ? msg.id._serialized : `${phone(userId)}-${Date.now()}`,
      fileName: name, mimeType: media.mimetype || 'application/octet-stream', data: media.data,
    });
    if (!result) return;
    resetSession(userId);
    return reply(msg, `✅ *UPLOAD RECEIVED*\n\n${s.data.title}\nSubmission ID: ${result.submissionId || result.id || 'Recorded'}\nStatus: *Pending admin review*\n\nOnce approved, the material will be available to other students taking this unit.`);
  };

  async function showSubmissions(msg, userId) {
    const rows = await safeApi(msg, 'sl_list_my_submissions', { whatsappNumber: phone(userId) }); if (!rows) return;
    const items = Array.isArray(rows) ? rows : (rows.submissions || []);
    if (!items.length) return reply(msg, 'You have not submitted any learning materials yet. Send *UPLOAD* to contribute.');
    return reply(msg, '📤 *MY SUBMISSIONS*\n\n' + items.slice(0, 15).map((r, i) => `${i + 1}. ${r.title}\n   ${r.resource_type} · ${r.status}${r.review_note ? `\n   Note: ${r.review_note}` : ''}`).join('\n\n'));
  }

  // ---------------- Assignments ----------------
  async function showAssignments(msg, userId) {
    const rows = await safeApi(msg, 'sl_list_assignments', { whatsappNumber: phone(userId) }); if (!rows) return;
    const items = Array.isArray(rows) ? rows : (rows.assignments || []);
    if (!items.length) return reply(msg, 'No assignments or deadlines are listed for your active units yet.\n\nSend *ADD ASSIGNMENT* to share one with your classmates.');
    return reply(msg, '🗓️ *ASSIGNMENTS & DEADLINES*\n\n' + items.slice(0, 15).map((a, i) => `${i + 1}. *${a.title}*\n   ${a.unit_code || ''} · ${a.source_label || 'Student submitted'}\n   Due: ${a.due_at || 'Not specified'}\n   Status: ${a.status}`).join('\n\n') + '\n\nSend *ADD ASSIGNMENT* to share a new one.');
  }
  async function startAddAssignment(msg, userId) {
    const units = await activeUnits(msg, userId); if (!units) return;
    if (!units.length) return reply(msg, 'You need an active unit before adding an assignment.');
    setSession(userId, 'sl_assignment_unit', { units });
    return reply(msg, 'Select the unit for the assignment:\n\n' + listText(units, unitLabel));
  }
  H.sl_assignment_unit = async (msg, userId, s, text) => {
    const item = selected(s.data.units, text); if (!item) return reply(msg, 'Choose a valid unit number.');
    const pu = item.sl_programme_units || item.programmeUnit || item;
    s.data.unitId = pu.id || item.programme_unit_id; go(userId, s, 'sl_assignment_title');
    return reply(msg, 'Enter the assignment title.');
  };
  H.sl_assignment_title = async (msg, userId, s, text) => {
    const title = String(text || '').trim(); if (title.length < 3 || title.length > 200) return reply(msg, 'Enter a title between 3 and 200 characters.');
    s.data.title = title; go(userId, s, 'sl_assignment_due');
    return reply(msg, 'Enter the due date and time (for example *2026-12-04 23:59*) or type *skip*.');
  };
  H.sl_assignment_due = async (msg, userId, s, text) => {
    const due = norm(text) === 'skip' ? '' : String(text || '').trim();
    if (due && !/^\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?$/.test(due)) return reply(msg, 'Use YYYY-MM-DD or YYYY-MM-DD HH:MM, or type *skip*.');
    s.data.dueAt = due; go(userId, s, 'sl_assignment_instructions');
    return reply(msg, 'Add instructions or details, or type *skip*.');
  };
  H.sl_assignment_instructions = async (msg, userId, s, text) => {
    const instructions = norm(text) === 'skip' ? '' : String(text || '').trim();
    const result = await safeApi(msg, 'sl_create_assignment', { whatsappNumber: phone(userId), programmeUnitId: s.data.unitId, title: s.data.title, dueAt: s.data.dueAt, instructions });
    if (!result) return;
    resetSession(userId);
    return reply(msg, '✅ *ASSIGNMENT SHARED*\n\nThis is labelled *Student submitted*. Students in the matching academic cohort who enabled WhatsApp notifications will be notified.');
  };

  H.sl_link_whatsapp_code = async (msg, userId, s, text) => {
    const code = String(text || '').trim().toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(code)) return reply(msg, 'Enter the 8-character code from the app, or type CANCEL.');
    try {
      const result = await api('sl_consume_whatsapp_link_code', { whatsappNumber: phone(userId), code });
      if (!result || !result.linked) throw new StudyLabsError('The code could not be used.');
      resetSession(userId);
      return reply(msg, '✅ Your WhatsApp number is now linked to your existing Chuka Study Labs profile. You can use the same profile in the app and WhatsApp. Send STUDY LABS to continue.');
    } catch (error) {
      s.data.attempts = Number(s.data.attempts || 0) + 1;
      if (s.data.attempts >= 5) {
        resetSession(userId);
        return reply(msg, 'Too many unsuccessful attempts. Start again in the app and generate a new linking code.');
      }
      return reply(msg, `⚠️ ${error.message || 'Invalid linking code.'}\nAttempts remaining: ${5 - s.data.attempts}.`);
    }
  };

  async function toggleNotifications(msg, userId, enabled) {
    const result = await safeApi(msg, 'sl_set_notifications', { whatsappNumber: phone(userId), enabled });
    if (!result) return;
    return reply(msg, `🔔 WhatsApp assignment notifications are now *${enabled ? 'ON' : 'OFF'}*.`);
  }
  async function createAppLinkCode(msg, userId) {
    const result = await safeApi(msg, 'sl_create_firebase_link_code', { whatsappNumber: phone(userId) });
    if (!result) return;
    return reply(msg, `🔐 *LINK YOUR CHUKA COMRADES APP ACCOUNT*\n\nYour one-time linking code is:\n\n*${result.code}*\n\nEnter it in Study Labs → Link existing WhatsApp account.\n\nIt expires in 10 minutes and can only be used once. Do not share it with anyone.`);
  }

  async function menuCommand(msg, userId) { return start(msg, userId); }
  const aliases = {
    'studylabs': menuCommand, 'study labs': menuCommand, 'study': menuCommand, 'labs': menuCommand,
    '10': menuCommand, 'study labs register': menuCommand, 'studylabs register': menuCommand,
    'study labs profile': showProfile,
    'study labs units': showUnits,
    'study labs notes': (m, u) => startBrowse(m, u, 'lecture_note'),
    'study labs cats': (m, u) => startBrowse(m, u, 'cat'),
    'study labs past papers': (m, u) => startBrowse(m, u, 'past_paper'),
    'study labs upload': startUpload,
    'study labs submissions': showSubmissions,
    'study labs assignments': showAssignments,
    'study labs add assignment': startAddAssignment,
    'study labs add unit': startAddUnit,
    'study labs link app': createAppLinkCode,
    'study labs notifications on': (m, u) => toggleNotifications(m, u, true),
    'study labs notifications off': (m, u) => toggleNotifications(m, u, false),
  };
  Object.entries(aliases).forEach(([name, fn]) => { COMMANDS[name] = fn; });

  // A numeric menu selection is handled only when the user is already in the
  // Study Labs menu session. Do not steal existing Hostel menu numbers.
  H.sl_menu = async (msg, userId, s, text) => {
    const actions = {
      '1': () => showProfile(msg, userId), 'profile': () => showProfile(msg, userId),
      '2': () => showUnits(msg, userId), 'units': () => showUnits(msg, userId),
      '3': () => startBrowse(msg, userId, 'lecture_note'), 'notes': () => startBrowse(msg, userId, 'lecture_note'),
      '4': () => startBrowse(msg, userId, 'cat'), 'cats': () => startBrowse(msg, userId, 'cat'),
      '5': () => startBrowse(msg, userId, 'past_paper'), 'past papers': () => startBrowse(msg, userId, 'past_paper'),
      '6': () => startUpload(msg, userId), 'upload': () => startUpload(msg, userId),
      '7': () => showSubmissions(msg, userId), 'submissions': () => showSubmissions(msg, userId),
      '8': () => showAssignments(msg, userId), 'assignments': () => showAssignments(msg, userId),
      '9': () => startAddUnit(msg, userId), 'add unit': () => startAddUnit(msg, userId),
      '10': () => createAppLinkCode(msg, userId), 'link app': () => createAppLinkCode(msg, userId),
      'notifications on': () => toggleNotifications(msg, userId, true),
      'notifications off': () => toggleNotifications(msg, userId, false),
      'link account': () => { setSession(userId, 'sl_link_whatsapp_code', {}); return reply(msg, 'Enter the one-time code generated in Study Labs → Link WhatsApp in the app.'); },
    };
    if (actions[norm(text)]) return actions[norm(text)]();
    return reply(msg, 'Choose a number from 1 to 10, or type a Study Labs action such as *upload*, *notes*, or *notifications on*.');
  };

  // Explicit aliases keep the Study Labs service separate from Hostel and
  // eFootball command namespaces.
  let notificationPollStarted = false;
  async function pollStudyLabsNotifications() {
    if (!API_URL || !API_KEY) return;
    try {
      const items = await api('sl_notification_queue');
      for (const item of (Array.isArray(items) ? items : [])) {
        const recipient = String(item.whatsapp_number || '').replace(/\D/g, '');
        if (!/^254[17]\d{8}$/.test(recipient)) {
          await api('sl_notification_mark', { id: item.id, status: 'skipped', attempts: item.attempts || 0, error: 'Invalid recipient number.' });
          continue;
        }
        const assignment = item.assignment || {};
        const text = `📚 *CHUKA STUDY LABS — NEW ASSIGNMENT*\n\n${assignment.title || 'New assignment shared'}\nDue: ${assignment.due_at || 'Not specified'}\n\nOpen Study Labs or send *STUDY LABS* to view your units and materials.`;
        try {
          await client.sendMessage(`${recipient}@c.us`, text);
          await api('sl_notification_mark', { id: item.id, status: 'sent', attempts: item.attempts || 0 });
        } catch (error) {
          await api('sl_notification_mark', { id: item.id, status: 'failed', attempts: item.attempts || 0, error: String(error.message || error) });
        }
      }
    } catch (error) { console.error('[Study Labs notifications]', error.message); }
  }
  client.on('ready', () => {
    if (!notificationPollStarted && API_URL && API_KEY) {
      notificationPollStarted = true;
      setInterval(pollStudyLabsNotifications, 60 * 1000);
      pollStudyLabsNotifications();
    }
  });

  console.log(API_URL ? '✅ Study Labs WhatsApp API URL configured.' : '⚠️ STUDY_LABS_API_URL is not configured.');
  console.log(API_KEY ? '✅ Study Labs WhatsApp API key configured.' : '⚠️ STUDY_LABS_API_KEY is missing.');
  return { clearRegistration };
};
