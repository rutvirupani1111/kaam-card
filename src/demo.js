// Sample data for /app#/demo. Each visitor gets a private space with invented people, seeded relative to
// today so "this month" and "due" always look current. Runs inside one Store transaction.
import '../public/js/core.js';
import { randomId, sha256hex } from './util.js';
import { newTokenId, signToken } from './tokens.js';

const C = globalThis.KC_CORE;
const D_MS = 86400000;
const LI = { en: 0, hi: 1, gu: 2, mr: 3 };

// [en, hi, gu, mr]
const W = {
  ramesh: ['Ramesh Yadav', 'रमेश यादव', 'રમેશ યાદવ', 'रमेश यादव'],
  suresh: ['Suresh Jadhav', 'सुरेश जाधव', 'સુરેશ જાધવ', 'सुरेश जाधव'],
  anita: ['Anita Deshmukh', 'अनीता देशमुख', 'અનિતા દેશમુખ', 'अनिता देशमुख'],
  mahesh: ['Mahesh Shah', 'महेश शाह', 'મહેશ શાહ', 'महेश शहा'],
  prakash: ['Prakash More', 'प्रकाश मोरे', 'પ્રકાશ મોરે', 'प्रकाश मोरे'],
  sunil: ['Sunil Gaikwad', 'सुनील गायकवाड़', 'સુનિલ ગાયકવાડ', 'सुनील गायकवाड'],
  pappu: ['Pappu Kumar', 'पप्पू कुमार', 'પપ્પુ કુમાર', 'पप्पू कुमार'],
  lakshmi: ['Lakshmi Bai', 'लक्ष्मी बाई', 'લક્ષ્મી બાઈ', 'लक्ष्मी बाई'],
  imran: ['Imran Shaikh', 'इमरान शेख', 'ઇમરાન શેખ', 'इमरान शेख'],
  pune: ['Pune', 'पुणे', 'પુણે', 'पुणे'],
  baner: ['Baner', 'बानेर', 'બાણેર', 'बाणेर'],
  kothrud: ['Kothrud', 'कोथरूड', 'કોથરુડ', 'कोथरूड'],
  aundh: ['Aundh', 'औंध', 'ઔંધ', 'औंध'],
  wakad: ['Wakad', 'वाकड', 'વાકડ', 'वाकड'],
  crew: ['Baner site', 'बानेर साइट', 'બાણેર સાઇટ', 'बाणेर साइट'],
  bathroom: ['Bathroom tiles and repair', 'बाथरूम की टाइल और मरम्मत', 'બાથરૂમની ટાઇલ અને સમારકામ', 'बाथरूमच्या फरश्या आणि दुरुस्ती'],
  kitchen: ['Kitchen platform', 'रसोई का प्लेटफ़ॉर्म', 'રસોડાનું પ્લેટફોર્મ', 'स्वयंपाकघराचा ओटा'],
  shopwall: ['Shop wall plaster', 'दुकान की दीवार पर प्लास्टर', 'દુકાનની દીવાલ પર પ્લાસ્ટર', 'दुकानाच्या भिंतीला गिलावा'],
  agreed: ['We agreed ₹700', 'हमने ₹700 तय किए थे', 'આપણે ₹700 નક્કી કર્યા હતા', 'आपण ₹700 ठरवले होते'],
  wall: ['Compound wall', 'चारदीवारी', 'કમ્પાઉન્ડ દીવાલ', 'कंपाउंड भिंत'],
  sixdays: ['I worked 6 days that week', 'उस हफ़्ते मैंने 6 दिन काम किया', 'એ અઠવાડિયે મેં 6 દિવસ કામ કર્યું', 'त्या आठवड्यात मी 6 दिवस काम केले'],
};

export function seedDemo(store, space, lang, now, ua) {
  const li = LI[lang] ?? 1;
  const w = (k) => W[k][li];
  const today = C.todayIndia(now);
  const thisWeek = C.weekStart(today);
  const at = (ymd, hour = 18) => Date.parse(ymd + 'T00:00:00Z') - 19800000 + hour * 3600000; // a time on that India date
  const run = (...a) => store.run(...a);

  // People
  const person = (key, kind, extra = {}) => {
    const id = randomId('u');
    run(`insert into people (id, space, kind, employer_type, name, lang, work_type, place, kept_by, demo_role, created_at, pin_changed_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, space, kind, extra.employerType || null, w(key), lang,
      extra.workType || null, extra.place || null, extra.keptBy || null, extra.role || null, now - 120 * D_MS, now - 120 * D_MS);
    return { id, space, name: w(key), kind, employer_type: extra.employerType || null };
  };
  const ramesh = person('ramesh', 'worker', { workType: 'mason', place: w('pune'), role: 'worker' });
  const suresh = person('suresh', 'employer', { employerType: 'contractor', role: 'contractor' });
  const anita = person('anita', 'employer', { employerType: 'household', role: 'household' });
  const sunil = person('sunil', 'worker', { workType: 'helper' });
  const lakshmi = person('lakshmi', 'worker', { workType: 'helper' });
  const imran = person('imran', 'worker', { workType: 'painter' });
  const pappu = person('pappu', 'worker', { workType: 'loading', keptBy: suresh.id });

  const tokens = {}, deviceIds = {};
  for (const [k, p] of [['worker', ramesh], ['contractor', suresh], ['household', anita]]) {
    const d = store.newDevice(p, ua, now);
    tokens[k] = d.token;
    deviceIds[k] = d.deviceId;
  }

  // Payers in each worker's own list
  const payer = (workerId, name, type, employerId, extra = {}) => {
    const id = randomId('p');
    run(`insert into payers (id, space, worker_id, name, type, phone, place, employer_id, hire_again_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, space, workerId, name, type, extra.phone || '', extra.place || '', employerId || null, extra.hire || null, now - 100 * D_MS, now - 100 * D_MS);
    return id;
  };
  const pSuresh = payer(ramesh.id, suresh.name, 'contractor', suresh.id, { hire: now - 30 * D_MS, phone: '9822012345' });
  const pAnita = payer(ramesh.id, anita.name, 'household', anita.id, { hire: now - 40 * D_MS, place: w('kothrud') });
  const pMahesh = payer(ramesh.id, w('mahesh'), 'shop', null, { place: w('aundh') });
  const pPrakash = payer(ramesh.id, w('prakash'), 'contractor', null, { place: w('wakad') });

  // Records
  const record = (workerId, payerId, kind, author, versions, extra = {}) => {
    const id = randomId('r');
    const checked = versions.map((v) => {
      const check = C.checkRecord(kind, v.data, extra.today || today);
      if (!check.ok) throw new Error('demo seed: ' + check.field + ' ' + check.reason);
      return check.data;
    });
    const first = { data: checked[0], time: versions[0].time };
    run(`insert into records (id, space, worker_id, payer_id, kind, author, crew_id, week_start, member_id, version, status, date_from, date_to, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'self', ?, ?, ?, ?)`, id, space, workerId, payerId, kind, author, extra.crewId || null, extra.weekStart || null,
      extra.memberId || null, first.data.date_from, first.data.date_to, first.time, first.time);
    const rec = { id, space, kind, author, payer_id: payerId, version: 0 };
    versions.forEach((v, i) => {
      store.addVersion(rec, { data: checked[i], removed: !!v.removed, author, personId: v.by, deviceId: null, clientTime: v.time }, v.time);
    });
    return rec;
  };
  const answer = (rec, side, ans, time, extra = {}) => {
    run(`insert into answers (id, space, record_id, version, request_id, by_side, answer, reason, note, payer_name, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomId('a'), space, rec.id, rec.version, extra.requestId || null, side, ans, extra.reason || null, extra.note || '', extra.payerName || null, time);
  };
  const request = (payerId, recs, status, created, answered) => {
    const id = newTokenId();
    run(`insert into confirm_requests (id, space, worker_id, payer_id, lang, status, created_at, expires_at, answered_at, viewed_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, space, ramesh.id, payerId, lang, status, created, created + 30 * D_MS, answered || null, answered ? answered - 60000 : null);
    for (const r of recs) run('insert into confirm_items (request_id, record_id, version) values (?, ?, ?)', id, r.id, r.version);
    return id;
  };

  // Crew "Baner site" with 5 people
  const crewId = randomId('c');
  run('insert into crews (id, space, owner_id, name, place, created_at) values (?, ?, ?, ?, ?, ?)', crewId, space, suresh.id, w('crew'), w('baner'), now - 100 * D_MS);
  const member = (p, workType, rate, hire, phone) => {
    const id = randomId('m');
    run(`insert into crew_members (id, space, crew_id, person_id, name, work_type, day_rate, phone, hire_again, joined_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, space, crewId, p.id, p.name, workType, rate, phone || '', hire ? 1 : 0, now - 100 * D_MS);
    return { id, p, rate, workType };
  };
  const members = [
    member(ramesh, 'mason', 80000, true, '9876543210'),
    member(sunil, 'helper', 55000, false, '9765432109'),
    member(pappu, 'loading', 50000, false, ''),
    member(lakshmi, 'helper', 50000, true, '9123456780'),
    member(imran, 'painter', 70000, false, '9988776655'),
  ];
  const payerOf = {};
  payerOf[ramesh.id] = pSuresh;
  for (const m of members.slice(1)) payerOf[m.p.id] = payer(m.p.id, suresh.name, 'contractor', suresh.id, m.p.id === lakshmi.id ? { hire: now - 20 * D_MS } : {});

  // Attendance for the last 3 weeks and this week up to today.
  const mark = (mi, di, wk) => {
    if (di === 6) return null;
    if (mi === 0) return 1;
    const k = mi * 3 + di + wk * 5;
    if (k % 11 === 0) return 0.5;
    if (k % 13 === 0) return 0;
    return 1;
  };
  // Never stamped later than now, so a mark the visitor changes today wins over the sample's own.
  const cell = (m, day, value, t0, time = Math.min(t0, now - 60000)) => run(`insert into attendance (space, crew_id, member_id, day, value, client_time, updated_at) values (?, ?, ?, ?, ?, ?, ?)
    on conflict (member_id, day) do update set value = excluded.value, client_time = excluded.client_time, updated_at = excluded.updated_at`, space, crewId, m.id, day, value, time, time);
  const cpay = (m, day, amount, kind = 'payment') => run(`insert into crew_payments (id, space, crew_id, member_id, day, amount, method, kind, note, removed, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 'cash', ?, '', 0, ?, ?)`,
    randomId('q'), space, crewId, m.id, day, amount, kind, at(day), at(day));
  const weekPaid = {};
  for (let wk = 3; wk >= 0; wk--) {
    const ws = C.addDays(thisWeek, -7 * wk);
    members.forEach((m, mi) => {
      let days = 0;
      for (let di = 0; di < 7; di++) {
        const day = C.addDays(ws, di);
        if (day > today) break;
        const v = mark(mi, di, wk);
        if (v === null) continue;
        cell(m, day, v, at(day, 19));
        days += v;
      }
      let paid = 0;
      if (wk >= 2) paid = Math.round(days * m.rate);
      else if (wk === 1) paid = [0, 200000, 300000, 200000, 0][mi];
      else if (mi === 2) { cpay(m, today, 50000, 'advance'); paid = 0; }
      if (paid) cpay(m, C.addDays(ws, 5), paid);
      weekPaid[m.id + ws] = paid;
    });
  }

  // Shared weeks: the last 3 for everyone, written the way "Share this week" writes them.
  const shareWeek = (m, ws, days, paid, time) => {
    const earned = Math.round(days * m.rate);
    return record(m.p.id, payerOf[m.p.id], 'work', 'employer', [{
      by: suresh.id, time,
      data: { payer_id: payerOf[m.p.id], work_type: m.workType, date_from: ws, date_to: C.addDays(ws, 6), unit: 'day', qty: days, rate: m.rate, paid: Math.min(paid, earned), method: 'cash', place: w('baner'), note: w('crew') },
    }], { crewId, weekStart: ws, memberId: m.id, today: C.addDays(ws, 6) > today ? C.addDays(ws, 6) : today });
  };
  for (let wk = 3; wk >= 1; wk--) {
    const ws = C.addDays(thisWeek, -7 * wk);
    const shareTime = at(C.addDays(ws, 6), 20);
    members.forEach((m, mi) => {
      let days = 0;
      for (let di = 0; di < 7; di++) { const v = mark(mi, di, wk); if (v !== null) days += v; }
      const rec = shareWeek(m, ws, days, weekPaid[m.id + ws], shareTime);
      if (mi === 0 && wk >= 2) answer(rec, 'worker', 'yes', shareTime + D_MS);
      if (mi === 1 && wk >= 2) answer(rec, 'worker', 'yes', shareTime + D_MS);
      if (mi === 3 && wk === 3) answer(rec, 'worker', 'yes', shareTime + D_MS);
      if (mi === 3 && wk === 1) answer(rec, 'worker', 'no', shareTime + D_MS / 2, { reason: 'days', note: w('sixdays') });
      store.refreshStatus(rec.id);
    });
  }
  // Sunil's last week was changed on the sheet after it was shared.
  const lastWeek = C.addDays(thisWeek, -7);
  const sunilCellDay = [0, 1, 2, 3, 4, 5].map((d) => C.addDays(lastWeek, d)).find((d) => mark(1, C.daysBetween(lastWeek, d), 1) === 1);
  cell(members[1], sunilCellDay, 0.5, at(C.addDays(lastWeek, 6), 21) + D_MS);

  // Ramesh's older weeks from Suresh's sheet (weeks 4 to 12 back), accepted and paid.
  for (let wk = 12; wk >= 4; wk--) {
    const ws = C.addDays(thisWeek, -7 * wk);
    const days = wk % 4 === 0 ? 5 : 6;
    // The sheet has the same days and payment, so the person page and the shared weeks agree.
    for (let di = 0; di < days; di++) cell(members[0], C.addDays(ws, di), 1, at(C.addDays(ws, di), 19));
    cpay(members[0], C.addDays(ws, 5), days * 80000);
    const rec = shareWeek(members[0], ws, days, days * 80000, at(C.addDays(ws, 6), 20));
    answer(rec, 'worker', 'yes', at(C.addDays(ws, 6), 20) + D_MS);
    store.refreshStatus(rec.id);
  }

  // Anita: a 3-day bathroom repair, confirmed through a link, "would hire again".
  const d1 = C.addDays(today, -45);
  const anita1 = record(ramesh.id, pAnita, 'work', 'worker', [{ by: ramesh.id, time: at(C.addDays(d1, 2)), data: {
    payer_id: pAnita, work_type: 'mason', date_from: d1, date_to: C.addDays(d1, 2), unit: 'day', qty: 3, rate: 90000, paid: 270000, method: 'upi', place: w('kothrud'), note: w('bathroom') } }]);
  const reqA1 = request(pAnita, [anita1], 'answered', at(C.addDays(d1, 3), 9), at(C.addDays(d1, 3), 12));
  answer(anita1, 'payer', 'yes', at(C.addDays(d1, 3), 12), { requestId: reqA1, payerName: anita.name });
  store.refreshStatus(anita1.id);

  // Anita: a later 3-day job, waiting for her answer, Rs 2,700 due.
  const d2 = C.addDays(today, -10);
  const anita2 = record(ramesh.id, pAnita, 'work', 'worker', [{ by: ramesh.id, time: at(C.addDays(d2, 2)), data: {
    payer_id: pAnita, work_type: 'mason', date_from: d2, date_to: C.addDays(d2, 2), unit: 'day', qty: 3, rate: 90000, paid: 0, place: w('kothrud'), note: w('kitchen') } }]);
  request(pAnita, [anita2], 'open', at(C.addDays(d2, 3), 10));
  store.refreshStatus(anita2.id);

  // Mahesh: 2 days at his shop, changed twice (3 versions), not confirmed. A later payment settles it.
  const d3 = C.addDays(today, -20);
  const t3 = at(d3, 19);
  record(ramesh.id, pMahesh, 'work', 'worker', [
    { by: ramesh.id, time: t3, data: { payer_id: pMahesh, work_type: 'mason', date_from: d3, date_to: d3, unit: 'day', qty: 1, rate: 80000, paid: 0, place: w('aundh'), note: '' } },
    { by: ramesh.id, time: t3 + D_MS, data: { payer_id: pMahesh, work_type: 'mason', date_from: d3, date_to: C.addDays(d3, 1), unit: 'day', qty: 2, rate: 80000, paid: 100000, method: 'cash', place: w('aundh'), note: '' } },
    { by: ramesh.id, time: t3 + 2 * D_MS, data: { payer_id: pMahesh, work_type: 'mason', date_from: d3, date_to: C.addDays(d3, 1), unit: 'day', qty: 2, rate: 85000, paid: 100000, method: 'cash', place: w('aundh'), note: w('shopwall') } },
  ]);
  const d4 = C.addDays(today, -12);
  record(ramesh.id, pMahesh, 'payment', 'worker', [{ by: ramesh.id, time: at(d4), data: { payer_id: pMahesh, date_from: d4, amount: 70000, method: 'cash', pay_kind: 'payment', note: '' } }]);

  // Prakash: 4 days the payer says are wrong ("Rate is wrong").
  const d5 = C.addDays(today, -60);
  const prak = record(ramesh.id, pPrakash, 'work', 'worker', [{ by: ramesh.id, time: at(C.addDays(d5, 3)), data: {
    payer_id: pPrakash, work_type: 'mason', date_from: d5, date_to: C.addDays(d5, 3), unit: 'day', qty: 4, rate: 80000, paid: 100000, method: 'cash', place: w('wakad'), note: w('wall') } }]);
  const reqP = request(pPrakash, [prak], 'answered', at(C.addDays(d5, 4), 9), at(C.addDays(d5, 4), 15));
  answer(prak, 'payer', 'no', at(C.addDays(d5, 4), 15), { requestId: reqP, reason: 'rate', note: w('agreed'), payerName: w('prakash') });
  store.refreshStatus(prak.id);

  // A card already made with the default settings.
  const cardId = newTokenId();
  run('insert into cards (id, space, worker_id, token_hash, settings, created_at) values (?, ?, ?, ?, ?, ?)', cardId, space, ramesh.id,
    sha256hex(signToken(store.linkKey, 'k', cardId)), JSON.stringify(C.cardSettings({})), now - 30 * D_MS);

  return { people: { worker: ramesh.id, contractor: suresh.id, household: anita.id }, tokens, deviceIds };
}
