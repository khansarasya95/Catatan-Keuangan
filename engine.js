const Engine = (() => {
  const DEMO_DB_KEY = 'ck_local_demo_db_v2';
  const GEMINI_KEY_STORAGE = 'ck_gemini_api_key_v1';

  const AUTO_ROLLOVER_CONFIG = {
    ENABLED: true,
    TARGET_REKENING_DEFAULT: 'BJB'
  };

  const PDF_TEMPLATE_CONFIG = {
    JUDUL: 'Laporan Catatan Keuangan',
    SUBJUDUL: 'Ringkasan Arus Kas, Posisi Saldo Kartu & Rincian Mutasi',
    ORIENTATION: 'portrait',
    HEADER_BG: '#0B1120',
    TABLE_HEADER_BG: '#0F172A',
    ACCENT_COLOR: '#0284C7',
    EMERALD_COLOR: '#047857',
    ROSE_COLOR: '#BE123C',
    INDIGO_COLOR: '#4F46E5',
    AMBER_COLOR: '#B45309',
    TAMPILKAN_SKOR: true,
    TAMPILKAN_ALOKASI: true,
    TAMPILKAN_SALDO_KARTU: true,
    TAMPILKAN_PERENCANAAN: true,
    TAMPILKAN_RENCANA_RINCI: true,
    FOOTER_TEXT: 'Dokumen dihasilkan otomatis oleh Aplikasi Catatan Keuangan'
  };

  let mode = 'demo'; // 'sheets' | 'demo'

  function setMode(newMode) {
    mode = newMode === 'sheets' ? 'sheets' : 'demo';
  }

  function getMode() {
    return mode;
  }

  // ===== Helper Umum (identik dengan Code_final-v8.js + perbaikan decimal & case) =====
  function parseRupiah(val) {
    if (typeof val === 'number') return isFinite(val) ? Math.round(val) : 0;
    if (val === null || val === undefined || val === '') return 0;
    const s = String(val).trim();
    const isNeg = s.startsWith('-');
    // Tangani angka desimal polos seperti "100000.50" agar tidak membengkak 100x
    if (/^-?\d+\.\d{1,2}$/.test(s)) {
      return Math.round(parseFloat(s));
    }
    const cleaned = s.replace(/[^0-9]/g, '');
    const num = parseInt(cleaned, 10) || 0;
    return isNeg ? -num : num;
  }

  function generateId(prefix) {
    const randomStr = Math.random().toString(36).substring(2, 7).toUpperCase();
    return `${prefix}-${Date.now()}-${randomStr}`;
  }

  function buatNamaBulanPenuh(bulanNum) {
    const daftar = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    return daftar[(Number(bulanNum) || 1) - 1] || 'Januari';
  }

  function getDaysInMonth(year, month1To12) {
    return new Date(Number(year), Number(month1To12), 0).getDate();
  }

  function hitungPeriodeSebelumnya(periodeStr) {
    const parts = String(periodeStr || '').split('-');
    let y = Number(parts[0]) || new Date().getFullYear();
    let m = Number(parts[1]) || (new Date().getMonth() + 1);
    m -= 1;
    if (m < 1) { m = 12; y -= 1; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function normalizePeriodeKey(val) {
    if (!val) return '';
    const s = String(val).trim();
    let m = s.match(/^(\d{4})[-/](\d{1,2})/);
    if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (m) return `${m[3]}-${String(Number(m[2])).padStart(2, '0')}`;
    return s;
  }

  function normalizeDateStr(val) {
    if (!val) return '';
    if (typeof val === 'number' && val > 20000 && val < 90000) {
      // Fallback serial date Excel/Sheets jika ada
      const epoch = new Date(Date.UTC(1899, 11, 30) + Math.round(val) * 86400000);
      return `${epoch.getUTCFullYear()}-${String(epoch.getUTCMonth() + 1).padStart(2, '0')}-${String(epoch.getUTCDate()).padStart(2, '0')}`;
    }
    const s = String(val).trim();
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (m) return `${m[3]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
    return s;
  }

  function isRolloverId(idStr) {
    return String(idStr || '').trim().startsWith('ROLLOVER-');
  }

  function isRutinFlag(val) {
    if (val === true) return true;
    const upper = String(val || '').trim().toUpperCase();
    return upper === 'TRUE' || upper === 'RUTIN';
  }

  function normalizeStatus(val) {
    return String(val || 'RENCANA').trim().toUpperCase();
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function normalizeJenisKategori(jenisRaw, kategoriRaw) {
    const jenis = String(jenisRaw || '').trim();
    const kat = String(kategoriRaw || '').trim();
    if (jenis === 'Pengeluaran') {
      return { jenis: 'Pengeluaran', kategori: (kat === 'AUTO' || !kat) ? 'Kebutuhan' : kat };
    }
    if (jenis === 'Transfer') {
      return { jenis: 'Transfer', kategori: 'Transfer' };
    }
    return {
      jenis: jenis || 'Pemasukan',
      kategori: (jenis === 'Pemasukan' || !jenis) ? 'Pemasukan' : (kat || 'Pemasukan')
    };
  }

  function parseTransferRekening(rekStr) {
    const s = String(rekStr || '').trim();
    const parts = s.split(/\s*(?:->|→)\s*/);
    if (parts.length >= 2) return { asal: parts[0].trim(), tujuan: parts[1].trim() };
    return { asal: s, tujuan: '' };
  }

  function fmtRp(n) {
    const val = Math.round(Number(n) || 0);
    const abs = Math.abs(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (val < 0 ? '-Rp' : 'Rp') + abs;
  }

  function fmtRpAbs(n) {
    return 'Rp' + Math.abs(Math.round(Number(n) || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatTanggalPdf(tglStr) {
    const s = normalizeDateStr(tglStr);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || '-');
  }

  // ===== Storage Abstraction: Mode Sheets vs Mode Demo Lokal =====
  function createDemoRaw() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const pKey = `${y}-${m}`;
    return {
      transaksi: [
        ['Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal', 'Rekening', 'ID'],
        [`${pKey}-01`, 'Pemasukan', 'Pemasukan', 'Gaji Bulanan (Demo)', 6500000, 'BJB', 'TX-DEMO-1'],
        [`${pKey}-03`, 'Pengeluaran', 'Kebutuhan', 'Belanja Kebutuhan (Demo)', 450000, 'BJB', 'TX-DEMO-2'],
        [`${pKey}-05`, 'Pengeluaran', 'Saving', 'Setoran Tabungan (Demo)', 1000000, 'BJB', 'TX-DEMO-3']
      ],
      rekening: [
        ['ID', 'Nama', 'Tipe', 'NoHint', 'SaldoAwal', 'Warna', 'Status', 'Urutan', 'MinSaldo'],
        ['REK-DEMO-1', 'BJB', 'Platinum Debit', '1234', 1500000, 'blue', 'AKTIF', 0, 100000],
        ['REK-DEMO-2', 'Dompet Tunai', 'Tunai', '', 250000, 'emerald', 'AKTIF', 1, 50000]
      ],
      perencanaan: [
        ['ID', 'Tipe', 'Periode', 'Kategori', 'Nama', 'Nominal', 'TargetTanggal', 'Status', 'Rutin', 'NominalRealisasi', 'TxID'],
        ['PLAN-DEMO-1', 'POS_RENCANA', pKey, 'Kebutuhan', 'Listrik & Internet', 500000, `${pKey}-10`, 'RENCANA', 'RUTIN', '', ''],
        ['PLAN-DEMO-2', 'POS_RENCANA', pKey, 'Kebutuhan', 'Belanja Kebutuhan', 450000, `${pKey}-03`, 'TEREALISASI', '', 450000, 'TX-DEMO-2']
      ],
      pengaturan: [
        ['Key', 'Value', 'UpdatedAt'],
        ['ROLLOVER_TARGET_REK', 'BJB', new Date().toISOString()]
      ]
    };
  }

  function loadDemoRaw() {
    try {
      const parsed = JSON.parse(localStorage.getItem(DEMO_DB_KEY) || 'null');
      if (parsed && Array.isArray(parsed.transaksi) && Array.isArray(parsed.rekening) && Array.isArray(parsed.perencanaan)) {
        if (!Array.isArray(parsed.pengaturan)) parsed.pengaturan = [['Key', 'Value', 'UpdatedAt']];
        return parsed;
      }
    } catch (e) {}
    const fresh = createDemoRaw();
    saveDemoRaw(fresh);
    return fresh;
  }

  function saveDemoRaw(raw) {
    try { localStorage.setItem(DEMO_DB_KEY, JSON.stringify(raw)); } catch (e) {}
  }

  async function readRaw() {
    return mode === 'sheets' ? SheetsDB.readAllRaw() : loadDemoRaw();
  }

  function getSettingsMap(raw) {
    const map = {};
    (raw.pengaturan || []).slice(1).forEach((r) => {
      if (r[0]) map[String(r[0]).trim()] = String(r[1] ?? '');
    });
    return map;
  }

  function setDemoSetting(raw, key, value) {
    const idx = raw.pengaturan.findIndex((r, i) => i > 0 && String(r[0]) === String(key));
    const entry = [String(key), String(value), new Date().toISOString()];
    if (idx !== -1) raw.pengaturan[idx] = entry;
    else raw.pengaturan.push(entry);
  }

  async function saveSetting(key, value) {
    if (mode === 'sheets') return SheetsDB.setSetting(key, value);
    const raw = loadDemoRaw();
    setDemoSetting(raw, key, value);
    saveDemoRaw(raw);
  }

  // ===== Auto-Sweep Tanggal 1 =====
  async function maybeAutoSweep(raw, targetRekeningOpt = '', ignoreDoneFlag = false) {
    if (!AUTO_ROLLOVER_CONFIG.ENABLED) return raw;
    const now = new Date();
    const periodeNow = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const doneKey = `ROLLOVER_DONE_${periodeNow}`;
    const settings = getSettingsMap(raw);
    if (!ignoreDoneFlag && settings[doneKey] === '1') return raw;

    const rolloverId = `ROLLOVER-${periodeNow}`;
    const txRows = raw.transaksi || [];
    for (let i = 1; i < txRows.length; i++) {
      if (String(txRows[i][6] || '').trim() === rolloverId) {
        await saveSetting(doneKey, '1');
        return raw;
      }
    }

    const periodePrev = hitungPeriodeSebelumnya(periodeNow);
    const [prevY, prevM] = periodePrev.split('-').map(Number);
    let prevIn = 0;
    let prevOut = 0;
    for (let i = 1; i < txRows.length; i++) {
      const r = txRows[i];
      if (!r[0]) continue;
      const parts = normalizeDateStr(r[0]).split('-');
      if (Number(parts[0]) !== prevY || Number(parts[1]) !== prevM) continue;
      const j = String(r[1] || '').trim();
      const nom = parseRupiah(r[4]);
      if (j === 'Pemasukan') prevIn += nom;
      else if (j === 'Pengeluaran') prevOut += nom;
    }

    const sisaSaldo = prevIn - prevOut;
    if (sisaSaldo <= 0) {
      await saveSetting(doneKey, '1');
      return raw;
    }

    const rekNames = (raw.rekening || []).slice(1).map((r) => String(r[1] || '').trim()).filter(Boolean);
    const bjbMatch = rekNames.find((n) => n.toLowerCase().includes('bjb'));
    const rekTujuan = String(
      targetRekeningOpt ||
      settings.ROLLOVER_TARGET_REK ||
      bjbMatch ||
      AUTO_ROLLOVER_CONFIG.TARGET_REKENING_DEFAULT ||
      rekNames[0] ||
      ''
    ).trim();

    const newRow = [
      `${periodeNow}-01`,
      'Pemasukan',
      'Pemasukan',
      `Sisa Saldo ${buatNamaBulanPenuh(prevM)} ${prevY} (Auto-Sweep)`,
      sisaSaldo,
      rekTujuan,
      rolloverId
    ];

    if (mode === 'sheets') {
      await SheetsDB.appendRows('Database Keuangan', 'G', [newRow]);
      await SheetsDB.setSetting(doneKey, '1');
      return SheetsDB.readAllRaw();
    } else {
      raw.transaksi.push(newRow);
      setDemoSetting(raw, doneKey, '1');
      saveDemoRaw(raw);
      return raw;
    }
  }

  // ===== Build Ringkasan (Sinkron Penuh dengan Code_final-v8.js + J–K Perencanaan) =====
  async function getRingkasan(bulanFilter, tahunFilter) {
    let raw = await readRaw();
    raw = await maybeAutoSweep(raw, '', false);

    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth() + 1;

    const rawBln = (bulanFilter !== undefined && bulanFilter !== null && String(bulanFilter).trim() !== '')
      ? String(bulanFilter).trim().toUpperCase() : String(curM);
    const blnStr = rawBln === 'ALL' ? 'ALL' : String(Number(rawBln) || curM);

    const rawThn = (tahunFilter !== undefined && tahunFilter !== null && String(tahunFilter).trim() !== '')
      ? String(tahunFilter).trim().toUpperCase() : String(curY);
    const thnStr = rawThn === 'ALL' ? 'ALL' : String(Number(rawThn) || curY);
    const tahunTren = thnStr === 'ALL' ? curY : Number(thnStr);

    const planBulan = blnStr === 'ALL' ? curM : Number(blnStr);
    const planTahun = thnStr === 'ALL' ? curY : Number(thnStr);
    const periodeKey = `${planTahun}-${String(planBulan).padStart(2, '0')}`;
    const prevPeriodeKey = hitungPeriodeSebelumnya(periodeKey);
    const maxDayTarget = getDaysInMonth(planTahun, planBulan);

    // Auto-copy pos RUTIN dari bulan lalu jika periode aktif kosong
    const planValues = raw.perencanaan || [];
    const hasCurrentPlans = planValues.slice(1).some((r) =>
      String(r[1] || '').trim() === 'POS_RENCANA' && normalizePeriodeKey(r[2]) === periodeKey
    );
    if (!hasCurrentPlans) {
      const recurringFromPrev = planValues.slice(1).filter((r) =>
        String(r[1] || '').trim() === 'POS_RENCANA' &&
        normalizePeriodeKey(r[2]) === prevPeriodeKey &&
        isRutinFlag(r[8])
      );
      if (recurringFromPrev.length > 0) {
        const rowsToAdd = recurringFromPrev.map((r) => {
          const oldTgl = normalizeDateStr(r[6]);
          const rawDay = Number((oldTgl.split('-')[2] || '1').replace(/[^0-9]/g, '')) || 1;
          const safeDay = String(Math.min(Math.max(1, rawDay), maxDayTarget)).padStart(2, '0');
          return [
            generateId('PLAN'), 'POS_RENCANA', periodeKey,
            String(r[3] || 'Kebutuhan'), String(r[4] || 'Pos Rutin'),
            parseRupiah(r[5]), `${periodeKey}-${safeDay}`, 'RENCANA', 'RUTIN', '', ''
          ];
        });
        if (mode === 'sheets') {
          await SheetsDB.appendRows('Perencanaan', 'K', rowsToAdd);
          raw = await SheetsDB.readAllRaw();
        } else {
          raw.perencanaan.push(...rowsToAdd);
          saveDemoRaw(raw);
        }
      }
    }

    const settings = getSettingsMap(raw);
    const namaBulanArr = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const labelPeriode = blnStr === 'ALL'
      ? (thnStr === 'ALL' ? 'Semua Periode' : `Tahun ${thnStr}`)
      : `${buatNamaBulanPenuh(Number(blnStr))} ${thnStr === 'ALL' ? '' : thnStr}`.trim();

    // 1. Rekening
    const rekRaw = [];
    (raw.rekening || []).slice(1).forEach((row, i) => {
      if (!row[1]) return;
      rekRaw.push({
        rowIndex: i + 2,
        id: String(row[0] || `REK-${i + 2}`),
        nama: String(row[1]).trim(),
        tipe: String(row[2] || 'Platinum Debit').trim(),
        noHint: String(row[3] || '').trim(),
        saldoAwal: parseRupiah(row[4]),
        warna: String(row[5] || 'rose').trim(),
        status: String(row[6] || 'AKTIF').trim(),
        urutan: row[7] !== '' && row[7] !== undefined ? Number(row[7]) : i,
        minSaldo: parseRupiah(row[8])
      });
    });
    rekRaw.sort((a, b) => a.urutan - b.urutan);

    // 2. Transaksi
    const allTx = [];
    const txById = {};
    (raw.transaksi || []).slice(1).forEach((row, i) => {
      if (!row[0] && !row[3]) return;
      const obj = {
        barisSheet: i + 2,
        tanggal: normalizeDateStr(row[0]),
        jenis: String(row[1] || '').trim(),
        kategori: String(row[2] || '').trim(),
        keterangan: String(row[3] || '').trim(),
        nominal: parseRupiah(row[4]),
        rekening: String(row[5] || '').trim(),
        id: String(row[6] || `ROW-${i + 2}`).trim()
      };
      allTx.push(obj);
      if (obj.id) txById[obj.id] = obj;
    });

    const txFiltered = allTx.filter((tx) => {
      const parts = tx.tanggal.split('-');
      const matchY = thnStr === 'ALL' || parts[0] === thnStr;
      const matchM = blnStr === 'ALL' || String(Number(parts[1] || 0)) === blnStr;
      return matchY && matchM;
    });

    let pemasukan = 0;
    let pengeluaran = 0;
    let savingPeriode = 0;
    const realisasiKat = { Kebutuhan: 0, Reward: 0, Saving: 0 };

    txFiltered.forEach((tx) => {
      const nom = Number(tx.nominal) || 0;
      const isRoll = isRolloverId(tx.id);
      if (tx.jenis === 'Pemasukan') {
        if (!(blnStr === 'ALL' && isRoll)) pemasukan += nom;
      } else if (tx.jenis === 'Pengeluaran') {
        pengeluaran += nom;
        if (realisasiKat[tx.kategori] !== undefined) realisasiKat[tx.kategori] += nom;
        if (tx.kategori === 'Saving') savingPeriode += nom;
      }
    });

    const totalSavingAll = allTx
      .filter((tx) => tx.jenis === 'Pengeluaran' && tx.kategori === 'Saving')
      .reduce((s, tx) => s + tx.nominal, 0);

    let totalSaldoRek = 0;
    const daftarRek = rekRaw.map((r, idx) => {
      let saldoAktual = r.saldoAwal;
      let masukPeriode = 0;
      let keluarPeriode = 0;
      allTx.forEach((tx) => {
        if (isRolloverId(tx.id)) return;
        const parts = tx.tanggal.split('-');
        const inPeriod = (thnStr === 'ALL' || parts[0] === thnStr) &&
          (blnStr === 'ALL' || String(Number(parts[1] || 0)) === blnStr);
        if (tx.jenis === 'Pemasukan' && tx.rekening === r.nama) {
          saldoAktual += tx.nominal;
          if (inPeriod) masukPeriode += tx.nominal;
        } else if (tx.jenis === 'Pengeluaran' && tx.rekening === r.nama) {
          saldoAktual -= tx.nominal;
          if (inPeriod) keluarPeriode += tx.nominal;
        } else if (tx.jenis === 'Transfer') {
          const p = parseTransferRekening(tx.rekening);
          if (p.asal === r.nama) { saldoAktual -= tx.nominal; if (inPeriod) keluarPeriode += tx.nominal; }
          if (p.tujuan === r.nama) { saldoAktual += tx.nominal; if (inPeriod) masukPeriode += tx.nominal; }
        }
      });
      totalSaldoRek += saldoAktual;
      return { ...r, urutan: idx, saldoAktual, masukPeriode, keluarPeriode, isLowBalance: r.minSaldo > 0 && saldoAktual < r.minSaldo };
    });

    const trenBulanan = namaBulanArr.map((namaBulan, idx) => {
      const mNum = idx + 1;
      let mIn = 0, mOut = 0, mSave = 0;
      allTx.forEach((tx) => {
        const parts = tx.tanggal.split('-');
        if (Number(parts[0]) === tahunTren && Number(parts[1]) === mNum) {
          if (tx.jenis === 'Pemasukan') mIn += tx.nominal;
          else if (tx.jenis === 'Pengeluaran') {
            mOut += tx.nominal;
            if (tx.kategori === 'Saving') mSave += tx.nominal;
          }
        }
      });
      return { namaBulan, pemasukan: mIn, pengeluaran: mOut, tabungan: mSave };
    });

    // 3. Perencanaan (dengan kolom J: NominalRealisasi & K: TxID)
    const allPlan = [];
    (raw.perencanaan || []).slice(1).forEach((row, i) => {
      if (!row[0] && !row[4]) return;
      const tglVal = normalizeDateStr(row[6]);
      const statusNorm = normalizeStatus(row[7]);
      const nominalTarget = parseRupiah(row[5]);
      const hasRawReal = row[9] !== undefined && row[9] !== null && String(row[9]).trim() !== '';
      const txId = String(row[10] || '').trim();
      const linkedTx = txId ? txById[txId] : null;
      const nominalRealisasi = statusNorm === 'TEREALISASI'
        ? (hasRawReal ? parseRupiah(row[9]) : (linkedTx ? linkedTx.nominal : nominalTarget))
        : 0;

      allPlan.push({
        rowIndex: i + 2,
        id: String(row[0] || `PLAN-${i + 2}`).trim(),
        tipe: String(row[1] || 'POS_RENCANA').trim(),
        periode: normalizePeriodeKey(row[2]),
        kategori: String(row[3] || 'Kebutuhan').trim(),
        nama: String(row[4] || '').trim(),
        nominal: nominalTarget,
        tanggal: tglVal,
        targetBulan: tglVal,
        status: statusNorm,
        rutin: isRutinFlag(row[8]),
        nominalRealisasi,
        txId,
        rekeningRealisasi: linkedTx ? linkedTx.rekening : '',
        tanggalRealisasi: linkedTx ? linkedTx.tanggal : '',
        keteranganRealisasi: linkedTx ? linkedTx.keterangan : ''
      });
    });

    const estRow = allPlan.find((p) => p.tipe === 'ESTIMASI' && p.periode === periodeKey);
    const estKeluarRow = allPlan.find((p) => p.tipe === 'ESTIMASI_PENGELUARAN' && p.periode === periodeKey);
    const daftarRencana = allPlan.filter((p) => p.tipe === 'POS_RENCANA' && p.periode === periodeKey);
    const daftarRencanaBulanLalu = allPlan.filter((p) => p.tipe === 'POS_RENCANA' && p.periode === prevPeriodeKey);

    const totalDirencanakan = daftarRencana.reduce((s, r) => s + r.nominal, 0);
    const realizedItems = daftarRencana.filter((r) => r.status === 'TEREALISASI');
    const unrealizedItems = daftarRencana.filter((r) => r.status !== 'TEREALISASI');
    const totalTargetTerealisasi = realizedItems.reduce((s, r) => s + r.nominal, 0);
    const totalRealisasiPerencanaan = realizedItems.reduce((s, r) => s + r.nominalRealisasi, 0);
    const sisaBelumRealisasi = unrealizedItems.reduce((s, r) => s + r.nominal, 0);
    const selisihRealisasi = totalRealisasiPerencanaan - totalTargetTerealisasi; // >0 Lebih, <0 Hemat

    const linkedTxIds = new Set(daftarRencana.map((p) => p.txId).filter(Boolean));
    const txPengeluaranBulanPlan = allTx.filter((tx) => {
      if (tx.jenis !== 'Pengeluaran') return false;
      const parts = tx.tanggal.split('-');
      return Number(parts[0]) === planTahun && Number(parts[1]) === planBulan;
    });
    const pengeluaranDiluarRencana = txPengeluaranBulanPlan
      .filter((tx) => !linkedTxIds.has(tx.id))
      .reduce((s, tx) => s + tx.nominal, 0);
    const totalPengeluaranBulanPlan = txPengeluaranBulanPlan.reduce((s, tx) => s + tx.nominal, 0);
    const unlinkedRealizedCount = realizedItems.filter((p) => !p.txId).length;

    const alokasiRencana = ['Kebutuhan', 'Reward', 'Saving'].map((kat) => {
      const subset = daftarRencana.filter((r) => r.kategori === kat);
      const subsetReal = subset.filter((r) => r.status === 'TEREALISASI');
      const target = subset.reduce((s, r) => s + r.nominal, 0);
      const real = subsetReal.reduce((s, r) => s + r.nominalRealisasi, 0);
      const targetReal = subsetReal.reduce((s, r) => s + r.nominal, 0);
      return {
        kategori: kat,
        totalDirencanakan: target,
        totalRealisasi: real,
        selisihRealisasi: real - targetReal
      };
    });

    const alokasi = ['Kebutuhan', 'Reward', 'Saving'].map((kat) => ({
      kategori: kat,
      realisasi: realisasiKat[kat] || 0,
      persenDariPengeluaran: pengeluaran > 0 ? Math.round(((realisasiKat[kat] || 0) / pengeluaran) * 100) : 0
    }));

    const savingRatio = pemasukan > 0 ? (savingPeriode / pemasukan) : 0;
    const skor = (pemasukan === 0 && pengeluaran === 0)
      ? 50
      : Math.max(15, Math.min(98, Math.round(55 + savingRatio * 120 - (pengeluaran > pemasukan ? 25 : 0))));
    const predikat = skor >= 75 ? 'Sangat Sehat' : (skor >= 50 ? 'Cukup Terkendali' : 'Perlu Evaluasi');
    const warna = skor >= 75 ? 'green' : (skor >= 50 ? 'amber' : 'red');

    const yearsSet = new Set([curY, curY + 1, tahunTren, planTahun]);
    allTx.forEach((t) => { const yNum = Number(t.tanggal.split('-')[0]); if (yNum) yearsSet.add(yNum); });

    const riwayatSorted = [...txFiltered].sort((a, b) => {
      const cmp = b.tanggal.localeCompare(a.tanggal);
      return cmp !== 0 ? cmp : (b.barisSheet - a.barisSheet);
    });

    return {
      bulanAktif: blnStr,
      tahunAktif: thnStr,
      tahunTren,
      daftarTahun: Array.from(yearsSet).sort((a, b) => b - a),
      labelPeriode,
      totalDatabaseKeseluruhan: allTx.length,
      pemasukan,
      pengeluaran,
      saldo: pemasukan - pengeluaran,
      rolloverTargetRekening: settings.ROLLOVER_TARGET_REK || AUTO_ROLLOVER_CONFIG.TARGET_REKENING_DEFAULT,
      akumulasiTabungan: {
        totalSaving: totalSavingAll,
        totalGabungan: totalSavingAll,
        penambahanPeriode: savingPeriode
      },
      skorKesehatan: {
        skor, predikat, warna,
        ringkasan: `Rasio tabungan (Saving) periode ini ${Math.round(savingRatio * 100)}% dari pemasukan.`
      },
      rekening: {
        daftar: daftarRek,
        totalSaldo: totalSaldoRek,
        jumlahTxTanpaRekening: allTx.filter((t) => !t.rekening).length
      },
      alokasi,
      riwayat: riwayatSorted,
      trenBulanan,
      perencanaan: {
        periode: periodeKey,
        labelPeriode: `${buatNamaBulanPenuh(planBulan)} ${planTahun}`,
        isFallbackPeriode: blnStr === 'ALL' || thnStr === 'ALL',
        estimasiPemasukan: estRow ? estRow.nominal : 0,
        estimasiPengeluaran: estKeluarRow ? estKeluarRow.nominal : 0,
        totalDirencanakan,
        totalTargetTerealisasi,
        totalRealisasiPerencanaan,
        sisaBelumRealisasi,
        selisihRealisasi,
        pengeluaranDiluarRencana,
        totalPengeluaranBulanPlan,
        unlinkedRealizedCount,
        alokasiRencana,
        daftarRencana,
        daftarRencanaBulanLalu
      }
    };
  }

  // ===== CRUD Transaksi =====
  async function simpanTransaksi(payload) {
    const id = payload.id || generateId('TX');
    const norm = normalizeJenisKategori(payload.jenis, payload.kategori);
    const nom = parseRupiah(payload.nominal);
    const tgl = normalizeDateStr(payload.tanggal);
    const row = [tgl, norm.jenis, norm.kategori, String(payload.keterangan || norm.kategori).trim(), nom, payload.rekening || '', id];

    if (mode === 'sheets') {
      const raw = await SheetsDB.readAllRaw();
      if (!raw.transaksi.slice(1).some((r) => String(r[6] || '').trim() === String(id))) {
        await SheetsDB.appendRows('Database Keuangan', 'G', [row]);
      }
    } else {
      const raw = loadDemoRaw();
      if (!raw.transaksi.slice(1).some((r) => String(r[6] || '').trim() === String(id))) {
        raw.transaksi.push(row);
        saveDemoRaw(raw);
      }
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function transferAntarRekening(payload) {
    const rekAsal = String(payload.rekAsal || '').trim();
    const rekTujuan = String(payload.rekTujuan || '').trim();
    if (!rekAsal || !rekTujuan) throw new Error('Rekening asal dan rekening tujuan tidak boleh kosong.');
    const mainId = payload.id || generateId('TX');
    const tgl = normalizeDateStr(payload.tanggal);
    const nom = parseRupiah(payload.nominal);
    const admin = parseRupiah(payload.biayaAdmin);
    const rows = [[tgl, 'Transfer', 'Transfer', payload.keterangan || `Transfer ${rekAsal} ke ${rekTujuan}`, nom, `${rekAsal} -> ${rekTujuan}`, mainId]];
    if (admin > 0) {
      rows.push([tgl, 'Pengeluaran', 'Kebutuhan', `Biaya Admin Transfer (${rekAsal})`, admin, rekAsal, `FEE-LINK:${mainId}`]);
    }
    if (mode === 'sheets') {
      const raw = await SheetsDB.readAllRaw();
      if (!raw.transaksi.slice(1).some((r) => String(r[6] || '').trim() === String(mainId))) {
        await SheetsDB.appendRows('Database Keuangan', 'G', rows);
      }
    } else {
      const raw = loadDemoRaw();
      if (!raw.transaksi.slice(1).some((r) => String(r[6] || '').trim() === String(mainId))) {
        raw.transaksi.push(...rows);
        saveDemoRaw(raw);
      }
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function editTransaksi(payload) {
    const raw = await readRaw();
    const txVals = raw.transaksi;
    const reqId = payload.id ? String(payload.id).trim() : '';
    let targetIdx = -1;
    if (reqId) {
      targetIdx = txVals.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === reqId);
    } else if (payload.barisSheet) {
      const cand = Number(payload.barisSheet) - 1;
      if (cand >= 1 && cand < txVals.length) targetIdx = cand;
    }
    if (targetIdx < 1) throw new Error('Transaksi yang akan diedit tidak ditemukan. Muat ulang data lalu coba lagi.');

    const txId = String(txVals[targetIdx][6] || '').trim();
    const prevJenis = String(txVals[targetIdx][1] || '').trim();
    const tgl = normalizeDateStr(payload.tanggal);
    const norm = normalizeJenisKategori(payload.jenis, payload.kategori);
    const nom = parseRupiah(payload.nominal);
    const ket = String(payload.keterangan || norm.kategori).trim();
    const rekStr = String(payload.rekening || '').trim();

    if (mode === 'sheets') {
      const updates = [{ range: `'Database Keuangan'!A${targetIdx + 1}:F${targetIdx + 1}`, values: [[tgl, norm.jenis, norm.kategori, ket, nom, rekStr]] }];
      const rowsToDelete = [];
      if (txId) {
        const feeId = `FEE-LINK:${txId}`;
        if (norm.jenis === 'Transfer') {
          const parsed = parseTransferRekening(rekStr);
          const fIdx = txVals.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === feeId);
          if (fIdx > 0) {
            updates.push({ range: `'Database Keuangan'!A${fIdx + 1}`, values: [[tgl]] });
            if (parsed.asal) {
              updates.push({ range: `'Database Keuangan'!D${fIdx + 1}`, values: [[`Biaya Admin Transfer (${parsed.asal})`]] });
              updates.push({ range: `'Database Keuangan'!F${fIdx + 1}`, values: [[parsed.asal]] });
            }
          }
        } else if (prevJenis === 'Transfer') {
          txVals.forEach((r, i) => { if (i > 0 && String(r[6] || '').trim() === feeId) rowsToDelete.push(i + 1); });
        }
        // Sinkronisasi balik ke Perencanaan (kolom D, H, J, K)
        raw.perencanaan.forEach((pr, pi) => {
          if (pi > 0 && String(pr[10] || '').trim() === txId) {
            if (norm.jenis === 'Pengeluaran') {
              updates.push({ range: `'Perencanaan'!D${pi + 1}`, values: [[norm.kategori]] });
              updates.push({ range: `'Perencanaan'!J${pi + 1}`, values: [[nom]] });
            } else {
              updates.push({ range: `'Perencanaan'!H${pi + 1}:K${pi + 1}`, values: [['RENCANA', pr[8] || '', '', '']] });
            }
          }
        });
      }
      await SheetsDB.batchUpdateValues(updates);
      if (rowsToDelete.length) await SheetsDB.deleteRows('Database Keuangan', rowsToDelete);
    } else {
      txVals[targetIdx] = [tgl, norm.jenis, norm.kategori, ket, nom, rekStr, txId];
      if (txId) {
        const feeId = `FEE-LINK:${txId}`;
        if (norm.jenis === 'Transfer') {
          const parsed = parseTransferRekening(rekStr);
          const fIdx = txVals.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === feeId);
          if (fIdx > 0) {
            txVals[fIdx][0] = tgl;
            if (parsed.asal) {
              txVals[fIdx][3] = `Biaya Admin Transfer (${parsed.asal})`;
              txVals[fIdx][5] = parsed.asal;
            }
          }
        } else if (prevJenis === 'Transfer') {
          for (let i = txVals.length - 1; i >= 1; i--) {
            if (String(txVals[i][6] || '').trim() === feeId) txVals.splice(i, 1);
          }
        }
        raw.perencanaan.forEach((pr, pi) => {
          if (pi > 0 && String(pr[10] || '').trim() === txId) {
            if (norm.jenis === 'Pengeluaran') {
              pr[3] = norm.kategori;
              pr[9] = nom;
            } else {
              pr[7] = 'RENCANA';
              pr[9] = '';
              pr[10] = '';
            }
          }
        });
      }
      saveDemoRaw(raw);
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function hapusTransaksi(arg0, bln, thn) {
    const isObj = typeof arg0 === 'object' && arg0 !== null;
    const txId = isObj ? arg0.id : null;
    const baris = isObj ? Number(arg0.barisSheet) : Number(arg0);
    const bulanFilter = isObj ? arg0.bulanFilter : bln;
    const tahunFilter = isObj ? arg0.tahunFilter : thn;

    const raw = await readRaw();
    const txVals = raw.transaksi;
    let resolvedId = txId ? String(txId).trim() : '';
    if (!resolvedId && baris > 1 && baris <= txVals.length) {
      resolvedId = String(txVals[baris - 1][6] || '').trim();
    }
    const feeId = resolvedId ? `FEE-LINK:${resolvedId}` : '';

    const rowsToDelete = [];
    for (let i = 1; i < txVals.length; i++) {
      const rid = String(txVals[i][6] || '').trim();
      if ((resolvedId && rid === resolvedId) || (feeId && rid === feeId)) rowsToDelete.push(i + 1);
    }
    if (!rowsToDelete.length && !resolvedId && baris > 1 && baris <= txVals.length) rowsToDelete.push(baris);

    if (mode === 'sheets') {
      if (rowsToDelete.length) await SheetsDB.deleteRows('Database Keuangan', rowsToDelete);
      if (resolvedId) {
        const planUpdates = [];
        raw.perencanaan.forEach((pr, pi) => {
          if (pi > 0 && String(pr[10] || '').trim() === resolvedId) {
            planUpdates.push({ range: `'Perencanaan'!H${pi + 1}:K${pi + 1}`, values: [['RENCANA', pr[8] || '', '', '']] });
          }
        });
        if (planUpdates.length) await SheetsDB.batchUpdateValues(planUpdates);
      }
    } else {
      rowsToDelete.sort((a, b) => b - a).forEach((rn) => txVals.splice(rn - 1, 1));
      if (resolvedId) {
        raw.perencanaan.forEach((pr, pi) => {
          if (pi > 0 && String(pr[10] || '').trim() === resolvedId) {
            pr[7] = 'RENCANA'; pr[9] = ''; pr[10] = '';
          }
        });
      }
      saveDemoRaw(raw);
    }
    return getRingkasan(bulanFilter, tahunFilter);
  }

  // ===== CRUD Rekening =====
  async function simpanRekening(payload) {
    const raw = await readRaw();
    const namaBaru = String(payload.nama || '').trim();
    if (!namaBaru) throw new Error('Nama kartu ATM / dompet tidak boleh kosong');
    for (let i = 1; i < raw.rekening.length; i++) {
      if (String(raw.rekening[i][0]) !== String(payload.id || '') &&
          String(raw.rekening[i][1] || '').trim().toLowerCase() === namaBaru.toLowerCase()) {
        throw new Error(`Nama kartu/dompet "${namaBaru}" sudah terdaftar.`);
      }
    }
    const saldoAwal = parseRupiah(payload.saldoAwal);
    const minSaldo = Math.max(0, parseRupiah(payload.minSaldo));

    if (payload.id) {
      const idx = raw.rekening.findIndex((r, i) => i > 0 && String(r[0]) === String(payload.id));
      if (idx > 0) {
        const oldNama = String(raw.rekening[idx][1] || '').trim();
        const updated = [namaBaru, payload.tipe || 'Platinum Debit', payload.noHint || '', saldoAwal, payload.warna || 'rose'];
        if (mode === 'sheets') {
          const updates = [
            { range: `'Daftar Rekening'!B${idx + 1}:F${idx + 1}`, values: [updated] },
            { range: `'Daftar Rekening'!I${idx + 1}`, values: [[minSaldo]] }
          ];
          if (oldNama && oldNama !== namaBaru) {
            raw.transaksi.forEach((tr, ti) => {
              if (ti === 0) return;
              const rekCell = String(tr[5] || '').trim();
              if (rekCell === oldNama) {
                updates.push({ range: `'Database Keuangan'!F${ti + 1}`, values: [[namaBaru]] });
              } else if (String(tr[1]) === 'Transfer') {
                const p = parseTransferRekening(rekCell);
                if (p.asal === oldNama || p.tujuan === oldNama) {
                  updates.push({ range: `'Database Keuangan'!F${ti + 1}`, values: [[`${p.asal === oldNama ? namaBaru : p.asal} -> ${p.tujuan === oldNama ? namaBaru : p.tujuan}`]] });
                }
              }
            });
          }
          await SheetsDB.batchUpdateValues(updates);
          if (oldNama && oldNama !== namaBaru && getSettingsMap(raw).ROLLOVER_TARGET_REK === oldNama) {
            await SheetsDB.setSetting('ROLLOVER_TARGET_REK', namaBaru);
          }
        } else {
          raw.rekening[idx].splice(1, 5, ...updated);
          raw.rekening[idx][8] = minSaldo;
          if (oldNama && oldNama !== namaBaru) {
            raw.transaksi.forEach((tr, ti) => {
              if (ti === 0) return;
              const rekCell = String(tr[5] || '').trim();
              if (rekCell === oldNama) tr[5] = namaBaru;
              else if (String(tr[1]) === 'Transfer') {
                const p = parseTransferRekening(rekCell);
                if (p.asal === oldNama || p.tujuan === oldNama) {
                  tr[5] = `${p.asal === oldNama ? namaBaru : p.asal} -> ${p.tujuan === oldNama ? namaBaru : p.tujuan}`;
                }
              }
            });
            if (getSettingsMap(raw).ROLLOVER_TARGET_REK === oldNama) setDemoSetting(raw, 'ROLLOVER_TARGET_REK', namaBaru);
          }
          saveDemoRaw(raw);
        }
      }
    } else {
      const newRow = [generateId('REK'), namaBaru, payload.tipe || 'Platinum Debit', payload.noHint || '', saldoAwal, payload.warna || 'rose', 'AKTIF', raw.rekening.length, minSaldo];
      if (mode === 'sheets') await SheetsDB.appendRows('Daftar Rekening', 'I', [newRow]);
      else { raw.rekening.push(newRow); saveDemoRaw(raw); }
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function simpanUrutanRekening(orderedIds, bln, thn) {
    const raw = await readRaw();
    const map = {};
    (orderedIds || []).forEach((id, idx) => { map[String(id)] = idx; });
    if (mode === 'sheets') {
      const updates = [];
      raw.rekening.forEach((r, i) => {
        if (i > 0 && map[String(r[0])] !== undefined) {
          updates.push({ range: `'Daftar Rekening'!H${i + 1}`, values: [[map[String(r[0])]]] });
        }
      });
      await SheetsDB.batchUpdateValues(updates);
    } else {
      raw.rekening.forEach((r, i) => {
        if (i > 0 && map[String(r[0])] !== undefined) r[7] = map[String(r[0])];
      });
      saveDemoRaw(raw);
    }
    return getRingkasan(bln, thn);
  }

  async function hapusRekening(id, bln, thn) {
    const raw = await readRaw();
    const idx = raw.rekening.findIndex((r, i) => i > 0 && String(r[0]) === String(id));
    if (idx > 0) {
      const deletedNama = String(raw.rekening[idx][1] || '').trim();
      const remaining = raw.rekening.slice(1).filter((_, i) => i + 1 !== idx).map((r) => String(r[1] || '').trim()).filter(Boolean);
      const settings = getSettingsMap(raw);
      if (mode === 'sheets') {
        await SheetsDB.deleteRows('Daftar Rekening', [idx + 1]);
        if (deletedNama && settings.ROLLOVER_TARGET_REK === deletedNama) {
          const rep = remaining.find((n) => n.toLowerCase().includes('bjb')) || remaining[0] || '';
          await SheetsDB.setSetting('ROLLOVER_TARGET_REK', rep);
        }
      } else {
        raw.rekening.splice(idx, 1);
        if (deletedNama && settings.ROLLOVER_TARGET_REK === deletedNama) {
          const rep = remaining.find((n) => n.toLowerCase().includes('bjb')) || remaining[0] || '';
          setDemoSetting(raw, 'ROLLOVER_TARGET_REK', rep);
        }
        saveDemoRaw(raw);
      }
    }
    return getRingkasan(bln, thn);
  }

  async function sesuaikanSaldoRekening(payload) {
    const current = await getRingkasan(payload.bulanFilter, payload.tahunFilter);
    const rek = current.rekening.daftar.find((r) => r.nama === payload.namaRekening);
    if (!rek) return current;
    const selisih = parseRupiah(payload.saldoAktual) - rek.saldoAktual;
    if (selisih === 0) return current;
    return simpanTransaksi({
      id: payload.id || generateId('ADJ'),
      tanggal: todayIso(),
      jenis: selisih > 0 ? 'Pemasukan' : 'Pengeluaran',
      kategori: selisih > 0 ? 'Pemasukan' : 'Kebutuhan',
      keterangan: `Penyesuaian Saldo (${payload.namaRekening})`,
      nominal: Math.abs(selisih),
      rekening: payload.namaRekening,
      bulanFilter: payload.bulanFilter,
      tahunFilter: payload.tahunFilter
    });
  }

  // ===== CRUD Perencanaan (Mendukung Nominal Realisasi Fleksibel & Kolom J–K) =====
  async function simpanItemPerencanaan(payload) {
    const planId = payload.id || generateId('PLAN');
    const periodeNorm = normalizePeriodeKey(payload.periode);
    const targetTgl = normalizeDateStr(payload.targetTanggal || periodeNorm);
    const row = [
      planId, payload.tipe || 'POS_RENCANA', periodeNorm,
      payload.kategori || 'Kebutuhan', String(payload.nama || 'Pos Rencana').trim(),
      parseRupiah(payload.nominal), targetTgl, normalizeStatus(payload.status || 'RENCANA'),
      payload.rutin ? 'RUTIN' : '', '', ''
    ];
    if (mode === 'sheets') {
      const raw = await SheetsDB.readAllRaw();
      if (!raw.perencanaan.slice(1).some((r) => String(r[0]) === String(planId))) {
        await SheetsDB.appendRows('Perencanaan', 'K', [row]);
      }
    } else {
      const raw = loadDemoRaw();
      if (!raw.perencanaan.slice(1).some((r) => String(r[0]) === String(planId))) {
        raw.perencanaan.push(row);
        saveDemoRaw(raw);
      }
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function editItemPerencanaan(payload) {
    const raw = await readRaw();
    const idx = raw.perencanaan.findIndex((r, i) => i > 0 && String(r[0]) === String(payload.id));
    if (idx < 1) throw new Error('Pos rencana tidak ditemukan.');
    const prev = raw.perencanaan[idx];
    const periodeNorm = normalizePeriodeKey(payload.periode || prev[2]);
    const targetTgl = normalizeDateStr(payload.targetTanggal || prev[6] || periodeNorm);
    const statusNorm = normalizeStatus(prev[7]);
    const valsDI = [
      payload.kategori || prev[3] || 'Kebutuhan',
      String(payload.nama || prev[4] || 'Pos Rencana').trim(),
      parseRupiah(payload.nominal),
      targetTgl,
      statusNorm,
      payload.rutin ? 'RUTIN' : ''
    ];
    if (mode === 'sheets') {
      await SheetsDB.updateRange('Perencanaan', `D${idx + 1}:I${idx + 1}`, [valsDI]);
    } else {
      prev.splice(3, 6, ...valsDI);
      saveDemoRaw(raw);
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function realisasikanRencana(payload) {
    const planId = String(payload.id || '').trim();
    const raw = await readRaw();
    const idx = raw.perencanaan.findIndex((r, i) => i > 0 && String(r[0]) === planId);
    if (idx < 1) throw new Error('Pos rencana tidak ditemukan.');
    const pr = raw.perencanaan[idx];
    if (normalizeStatus(pr[7]) === 'TEREALISASI') throw new Error('Pos rencana ini sudah berstatus TEREALISASI.');

    const kat = String(pr[3] || 'Kebutuhan').trim();
    const namaPos = String(pr[4] || 'Pos Rencana').trim();
    const targetNom = parseRupiah(pr[5]);
    const hasCustomNom = payload.nominalRealisasi !== undefined && payload.nominalRealisasi !== null && String(payload.nominalRealisasi).trim() !== '';
    const actualNom = hasCustomNom ? parseRupiah(payload.nominalRealisasi) : targetNom;
    if (actualNom <= 0) throw new Error('Nominal realisasi harus lebih dari Rp0.');

    const txId = payload.txId || generateId('TX');
    const tgl = normalizeDateStr(payload.tanggal || pr[6] || todayIso());
    const ket = String(payload.keterangan || namaPos).trim();
    const rek = String(payload.rekening || '').trim();
    const rutinFlag = isRutinFlag(pr[8]) ? 'RUTIN' : '';

    const txRow = [tgl, 'Pengeluaran', kat, ket, actualNom, rek, txId];
    if (mode === 'sheets') {
      await SheetsDB.appendRows('Database Keuangan', 'G', [txRow]);
      await SheetsDB.updateRange('Perencanaan', `H${idx + 1}:K${idx + 1}`, [['TEREALISASI', rutinFlag, actualNom, txId]]);
    } else {
      raw.transaksi.push(txRow);
      pr[7] = 'TEREALISASI';
      pr[8] = rutinFlag;
      pr[9] = actualNom;
      pr[10] = txId;
      saveDemoRaw(raw);
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function editRealisasiRencana(payload) {
    const planId = String(payload.id || '').trim();
    const raw = await readRaw();
    const idx = raw.perencanaan.findIndex((r, i) => i > 0 && String(r[0]) === planId);
    if (idx < 1) throw new Error('Pos rencana tidak ditemukan.');
    const pr = raw.perencanaan[idx];
    const actualNom = parseRupiah(payload.nominalRealisasi);
    if (actualNom <= 0) throw new Error('Nominal realisasi harus lebih dari Rp0.');

    const existingTxId = String(pr[10] || '').trim();
    const txIdx = existingTxId ? raw.transaksi.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === existingTxId) : -1;
    const tgl = normalizeDateStr(payload.tanggal || (txIdx > 0 ? raw.transaksi[txIdx][0] : todayIso()));
    const ket = String(payload.keterangan || (txIdx > 0 ? raw.transaksi[txIdx][3] : pr[4]) || 'Pos Rencana').trim();
    const rek = String(payload.rekening !== undefined ? payload.rekening : (txIdx > 0 ? raw.transaksi[txIdx][5] : '')).trim();
    const kat = String(pr[3] || 'Kebutuhan').trim();

    if (mode === 'sheets') {
      const updates = [{ range: `'Perencanaan'!J${idx + 1}`, values: [[actualNom]] }];
      if (txIdx > 0) {
        updates.push({
          range: `'Database Keuangan'!A${txIdx + 1}:F${txIdx + 1}`,
          values: [[tgl, 'Pengeluaran', kat, ket, actualNom, rek]]
        });
      }
      await SheetsDB.batchUpdateValues(updates);
    } else {
      pr[9] = actualNom;
      if (txIdx > 0) {
        raw.transaksi[txIdx] = [tgl, 'Pengeluaran', kat, ket, actualNom, rek, existingTxId];
      }
      saveDemoRaw(raw);
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function batalkanRealisasiRencana(payload) {
    const planId = String(payload.id || '').trim();
    const raw = await readRaw();
    const idx = raw.perencanaan.findIndex((r, i) => i > 0 && String(r[0]) === planId);
    if (idx < 1) throw new Error('Pos rencana tidak ditemukan.');
    const pr = raw.perencanaan[idx];
    const txId = String(pr[10] || '').trim();
    const txIdx = txId ? raw.transaksi.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === txId) : -1;
    const rutinFlag = isRutinFlag(pr[8]) ? 'RUTIN' : '';

    if (mode === 'sheets') {
      await SheetsDB.updateRange('Perencanaan', `H${idx + 1}:K${idx + 1}`, [['RENCANA', rutinFlag, '', '']]);
      if (txIdx > 0) await SheetsDB.deleteRows('Database Keuangan', [txIdx + 1]);
    } else {
      pr[7] = 'RENCANA';
      pr[8] = rutinFlag;
      pr[9] = '';
      pr[10] = '';
      if (txIdx > 0) raw.transaksi.splice(txIdx, 1);
      saveDemoRaw(raw);
    }
    return getRingkasan(payload.bulanFilter, payload.tahunFilter);
  }

  async function hapusItemPerencanaan(id, bln, thn, hapusTxTerkait = false) {
    const raw = await readRaw();
    const idx = raw.perencanaan.findIndex((r, i) => i > 0 && String(r[0]) === String(id));
    if (idx > 0) {
      const txId = String(raw.perencanaan[idx][10] || '').trim();
      const txIdx = (hapusTxTerkait && txId) ? raw.transaksi.findIndex((r, i) => i > 0 && String(r[6] || '').trim() === txId) : -1;
      if (mode === 'sheets') {
        await SheetsDB.deleteRows('Perencanaan', [idx + 1]);
        if (txIdx > 0) await SheetsDB.deleteRows('Database Keuangan', [txIdx + 1]);
      } else {
        raw.perencanaan.splice(idx, 1);
        if (txIdx > 0) raw.transaksi.splice(txIdx, 1);
        saveDemoRaw(raw);
      }
    }
    return getRingkasan(bln, thn);
  }

  async function salinRencanaBulk(dariPeriode, kePeriode, bln, thn) {
    const raw = await readRaw();
    const srcKey = normalizePeriodeKey(dariPeriode);
    const dstKey = normalizePeriodeKey(kePeriode);
    let copiedCount = 0;

    if (srcKey && dstKey && srcKey !== dstKey) {
      const [dstY, dstM] = dstKey.split('-').map(Number);
      const maxDayDst = getDaysInMonth(dstY, dstM);
      const existingSet = new Set();
      raw.perencanaan.slice(1).forEach((row) => {
        if (String(row[1]) === 'POS_RENCANA' && normalizePeriodeKey(row[2]) === dstKey) {
          existingSet.add(`${String(row[3] || 'Kebutuhan').trim().toLowerCase()}|${String(row[4] || '').trim().toLowerCase()}|${parseRupiah(row[5])}`);
        }
      });

      const rowsToAppend = [];
      raw.perencanaan.slice(1).forEach((row) => {
        if (String(row[1]) === 'POS_RENCANA' && normalizePeriodeKey(row[2]) === srcKey) {
          const kat = String(row[3] || 'Kebutuhan').trim();
          const nama = String(row[4] || 'Pos Rencana').trim();
          const nom = parseRupiah(row[5]);
          const sig = `${kat.toLowerCase()}|${nama.toLowerCase()}|${nom}`;
          if (existingSet.has(sig)) return;
          const oldTgl = normalizeDateStr(row[6]);
          const rawDay = Number((oldTgl.split('-')[2] || '1').replace(/[^0-9]/g, '')) || 1;
          const safeDay = String(Math.min(Math.max(1, rawDay), maxDayDst)).padStart(2, '0');
          rowsToAppend.push([generateId('PLAN'), 'POS_RENCANA', dstKey, kat, nama, nom, `${dstKey}-${safeDay}`, 'RENCANA', isRutinFlag(row[8]) ? 'RUTIN' : '', '', '']);
          existingSet.add(sig);
        }
      });

      if (rowsToAppend.length > 0) {
        copiedCount = rowsToAppend.length;
        if (mode === 'sheets') await SheetsDB.appendRows('Perencanaan', 'K', rowsToAppend);
        else { raw.perencanaan.push(...rowsToAppend); saveDemoRaw(raw); }
      }
    }

    const res = await getRingkasan(bln, thn);
    res._copiedCount = copiedCount;
    return res;
  }

  // ===== Pengaturan Rollover & Gemini BYOK =====
  async function getTargetRolloverRekening() {
    const raw = await readRaw();
    return { target: getSettingsMap(raw).ROLLOVER_TARGET_REK || AUTO_ROLLOVER_CONFIG.TARGET_REKENING_DEFAULT };
  }

  async function simpanTargetRolloverRekening(namaRekening) {
    const clean = String(namaRekening || '').trim();
    await saveSetting('ROLLOVER_TARGET_REK', clean);
    return { ok: true, target: clean };
  }

  async function triggerRolloverBulanan(targetRekeningOpt) {
    const raw = await readRaw();
    await maybeAutoSweep(raw, targetRekeningOpt || '', true);
    return { ok: true };
  }

  async function cekStatusGeminiKey() {
    const key = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    return { hasKey: key.length > 0, masked: key ? `••••••••${key.slice(-4)}` : '' };
  }

  async function simpanGeminiApiKey(apiKey) {
    const clean = String(apiKey || '').trim();
    if (!clean) throw new Error('API Key tidak boleh kosong.');
    localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    return { hasKey: true, masked: `••••••••${clean.slice(-4)}` };
  }

  async function hapusGeminiApiKey() {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
    return { ok: true };
  }

  async function tanyaAiKeuangan(bulanFilter, tahunFilter, pertanyaanUser) {
    const ringkasan = await getRingkasan(bulanFilter, tahunFilter);
    const apiKey = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    const fokus = String(pertanyaanUser || '').trim() || 'Audit kesehatan keuangan periode aktif dan berikan 3 rekomendasi praktis.';
    const daftarKartuStr = ringkasan.rekening.daftar.map((r) => `${r.nama} (${r.tipe}): ${fmtRp(r.saldoAktual)}`).join(', ') || 'Belum ada kartu';
    const alokasiRealStr = ringkasan.alokasi.map((a) => `${a.kategori}: ${fmtRp(a.realisasi)} (${a.persenDariPengeluaran}%)`).join(', ');
    const p = ringkasan.perencanaan;
    const alokasiRencanaStr = p.alokasiRencana.map((a) => `${a.kategori}: Rencana ${fmtRp(a.totalDirencanakan)} / Realisasi ${fmtRp(a.totalRealisasi)}`).join(', ');

    if (!apiKey) {
      const selisihLabel = p.selisihRealisasi > 0 ? `Lebih ${fmtRpAbs(p.selisihRealisasi)}` : (p.selisihRealisasi < 0 ? `Hemat ${fmtRpAbs(p.selisihRealisasi)}` : 'Sesuai rencana');
      return {
        mode: 'Advisor Lokal',
        skorInfo: ringkasan.skorKesehatan,
        jawaban:
          `### Ringkasan Periode ${ringkasan.labelPeriode}\n` +
          `> Fokus: **${fokus}** (Pasang API Key Gemini di ikon ⚙ untuk analisis AI mendalam)\n` +
          `- Total Pemasukan: **${fmtRp(ringkasan.pemasukan)}**\n` +
          `- Total Pengeluaran: **${fmtRp(ringkasan.pengeluaran)}** (${alokasiRealStr})\n` +
          `- Sisa Saldo Periode: **${fmtRp(ringkasan.saldo)}**\n` +
          `- Total Saldo ATM & Tunai: **${fmtRp(ringkasan.rekening.totalSaldo)}** (${daftarKartuStr})\n` +
          `- Rencana Aktif: **${fmtRp(p.totalDirencanakan)}** | Realisasi: **${fmtRp(p.totalRealisasiPerencanaan)}** (${selisihLabel})\n` +
          `- Sisa Belum Terealisasi: **${fmtRp(p.sisaBelumRealisasi)}** | Di Luar Rencana: **${fmtRp(p.pengeluaranDiluarRencana)}**\n\n` +
          `### Rekomendasi Tindakan\n` +
          `1. Pastikan rasio **Saving** berada di kisaran 20% dari pemasukan bulanan.\n` +
          `2. Bandingkan saldo bebas dengan sisa pos rencana yang belum direalisasikan (**${fmtRp(p.sisaBelumRealisasi)}**).`
      };
    }

    const promptSystem =
      `Anda adalah AI Financial Advisor pribadi yang tajam, praktis, dan terstruktur dalam Bahasa Indonesia. ` +
      `Gunakan format Markdown ringkas (### Subjudul, > kutipan singkat, poin daftar, dan **tebal** untuk angka penting). ` +
      `Data keuangan pengguna pada periode ${ringkasan.labelPeriode}:\n` +
      `- Pemasukan: ${fmtRp(ringkasan.pemasukan)}\n` +
      `- Pengeluaran: ${fmtRp(ringkasan.pengeluaran)} (${alokasiRealStr})\n` +
      `- Sisa Saldo Periode: ${fmtRp(ringkasan.saldo)}\n` +
      `- Akumulasi Tabungan (Saving): ${fmtRp(ringkasan.akumulasiTabungan.totalGabungan)}\n` +
      `- Total Saldo Rekening ATM & Tunai: ${fmtRp(ringkasan.rekening.totalSaldo)} (${daftarKartuStr})\n` +
      `- Perencanaan (${p.labelPeriode}): Target ${fmtRp(p.totalDirencanakan)}, Realisasi ${fmtRp(p.totalRealisasiPerencanaan)}, Sisa Belum Terealisasi ${fmtRp(p.sisaBelumRealisasi)}, Pengeluaran Di Luar Rencana ${fmtRp(p.pengeluaranDiluarRencana)}\n` +
      `- Rincian per Kategori: ${alokasiRencanaStr}\n` +
      `Pertanyaan Pengguna: ${fokus}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: promptSystem }] }] })
    });
    const json = await res.json();
    if (!res.ok || json.error) {
      throw new Error((json.error && json.error.message) || `Gagal menghubungi Gemini API (HTTP ${res.status}).`);
    }
    const textOut = json.candidates?.[0]?.content?.parts?.[0]?.text || 'Tidak ada respons dari AI.';
    return { mode: 'Gemini 3.5 Flash-Lite', skorInfo: ringkasan.skorKesehatan, jawaban: textOut };
  }

  // ===== Ekspor PDF Sisi Klien (Template A4 selaras Code_final-v8.js + Target vs Realisasi) =====
  async function buildLaporanHtml(bulanFilter, tahunFilter, rekeningFilter) {
    const cfg = PDF_TEMPLATE_CONFIG;
    const ringkasan = await getRingkasan(bulanFilter, tahunFilter);
    const rekTarget = String(rekeningFilter || 'ALL').trim() || 'ALL';
    const d = new Date();
    const tglCetak = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const orient = cfg.ORIENTATION === 'landscape' ? 'landscape' : 'portrait';
    const isAllMonths = String(ringkasan.bulanAktif) === 'ALL';
    const labelFilter = rekTarget === 'ALL' ? 'Semua Rekening' : (rekTarget === 'UNASSIGNED' ? 'Tanpa Rekening' : rekTarget);

    const txList = ringkasan.riwayat.filter((tx) => {
      if (rekTarget === 'ALL') return true;
      if (rekTarget === 'UNASSIGNED') return !tx.rekening;
      if (tx.jenis === 'Transfer') {
        const p = parseTransferRekening(tx.rekening);
        return p.asal === rekTarget || p.tujuan === rekTarget;
      }
      return tx.rekening === rekTarget;
    });

    let sumIn = 0, sumOut = 0, sumTrf = 0, sumInCard = 0, sumOutCard = 0, rolloverCount = 0;
    txList.forEach((tx) => {
      const nom = Number(tx.nominal) || 0;
      const isRoll = isRolloverId(tx.id);
      if (isRoll) rolloverCount++;
      if (tx.jenis === 'Pemasukan') {
        if (!(isAllMonths && isRoll)) sumIn += nom;
        if (!isRoll) sumInCard += nom;
      } else if (tx.jenis === 'Pengeluaran') {
        sumOut += nom; sumOutCard += nom;
      } else if (tx.jenis === 'Transfer') {
        sumTrf += nom;
        if (rekTarget !== 'ALL' && rekTarget !== 'UNASSIGNED') {
          const p = parseTransferRekening(tx.rekening);
          if (p.asal === rekTarget) sumOutCard += nom;
          if (p.tujuan === rekTarget) sumInCard += nom;
        }
      }
    });

    const isFilteredByCard = rekTarget !== 'ALL';
    const netFiltered = isFilteredByCard ? (sumInCard - sumOutCard) : (sumIn - sumOut);
    const skorObj = ringkasan.skorKesehatan || { skor: 0, predikat: '-', warna: 'amber' };
    const sp = skorObj.warna === 'green'
      ? { bg: '#ECFDF5', border: '#6EE7B7', text: cfg.EMERALD_COLOR }
      : (skorObj.warna === 'red' ? { bg: '#FFF1F2', border: '#FDA4AF', text: cfg.ROSE_COLOR } : { bg: '#FFFBEB', border: '#FCD34D', text: cfg.AMBER_COLOR });

    const alokasiColorMap = { Kebutuhan: cfg.ACCENT_COLOR, Reward: cfg.AMBER_COLOR, Saving: cfg.INDIGO_COLOR };
    const alokasiRows = (ringkasan.alokasi || []).map((a) => {
      const pct = Math.max(0, Math.min(100, Number(a.persenDariPengeluaran) || 0));
      return `<tr><td style="font-weight:bold;">${escapeHtml(a.kategori)}</td><td style="text-align:right;">${fmtRp(a.realisasi)}</td><td style="text-align:right;">${pct}%</td><td><div style="background:#E2E8F0;height:6px;width:100%;"><div style="background:${alokasiColorMap[a.kategori] || cfg.ACCENT_COLOR};height:6px;width:${pct}%;"></div></div></td></tr>`;
    }).join('');

    const rekRows = ((ringkasan.rekening && ringkasan.rekening.daftar) || []).map((r, idx) =>
      `<tr style="background:${rekTarget === r.nama ? '#F0F9FF' : (idx % 2 ? '#F8FAFC' : '#FFF')};"><td><strong>${escapeHtml(r.nama)}</strong>${r.isLowBalance ? ` <span style="color:${cfg.AMBER_COLOR};font-size:7px;">[LOW]</span>` : ''}</td><td style="font-size:7.5px;color:#64748B;">${escapeHtml(r.tipe)}</td><td style="text-align:right;font-weight:bold;color:${r.saldoAktual < 0 ? cfg.ROSE_COLOR : '#0F172A'};">${fmtRp(r.saldoAktual)}</td></tr>`
    ).join('');

    const plan = ringkasan.perencanaan || { daftarRencana: [] };
    let planHtml = '';
    if (cfg.TAMPILKAN_PERENCANAAN && plan.daftarRencana.length > 0) {
      const pRows = plan.daftarRencana.map((p, idx) => {
        const isReal = p.status === 'TEREALISASI';
        const diff = isReal ? (p.nominalRealisasi - p.nominal) : 0;
        const diffStr = !isReal ? '-' : (diff === 0 ? 'Sesuai' : (diff > 0 ? `+${fmtRpAbs(diff)}` : `Hemat ${fmtRpAbs(diff)}`));
        const diffCol = diff > 0 ? cfg.ROSE_COLOR : (diff < 0 ? cfg.EMERALD_COLOR : '#475569');
        return `<tr style="background:${idx % 2 ? '#F8FAFC' : '#FFF'};"><td>${escapeHtml(formatTanggalPdf(p.tanggal))}</td><td>${escapeHtml(p.kategori)}</td><td>${escapeHtml(p.nama)}</td><td style="text-align:center;color:${isReal ? cfg.EMERALD_COLOR : cfg.AMBER_COLOR};font-weight:bold;">${isReal ? 'Terealisasi' : 'Rencana'}</td><td style="text-align:right;">${fmtRp(p.nominal)}</td><td style="text-align:right;font-weight:bold;">${isReal ? fmtRp(p.nominalRealisasi) : '-'}</td><td style="text-align:right;color:${diffCol};font-weight:bold;">${diffStr}</td></tr>`;
      }).join('');
      planHtml = `
        <div class="section-title">Ringkasan &amp; Rincian Perencanaan (${escapeHtml(plan.labelPeriode)})</div>
        <table class="plan-strip"><tr>
          <td><div class="mini-label">Total Rencana</div><div class="mini-val">${fmtRp(plan.totalDirencanakan)}</div></td>
          <td><div class="mini-label">Total Realisasi Pos</div><div class="mini-val" style="color:${cfg.INDIGO_COLOR};">${fmtRp(plan.totalRealisasiPerencanaan)}</div></td>
          <td><div class="mini-label">Sisa Belum Terealisasi</div><div class="mini-val" style="color:${cfg.AMBER_COLOR};">${fmtRp(plan.sisaBelumRealisasi)}</div></td>
          <td><div class="mini-label">Di Luar Rencana</div><div class="mini-val" style="color:${cfg.ROSE_COLOR};">${fmtRp(plan.pengeluaranDiluarRencana)}</div></td>
        </tr></table>
        ${cfg.TAMPILKAN_RENCANA_RINCI ? `<table class="data"><thead><tr><th style="width:11%;">Target</th><th style="width:12%;">Kategori</th><th>Pos Rencana</th><th style="width:12%;text-align:center;">Status</th><th style="width:14%;text-align:right;">Rencana</th><th style="width:14%;text-align:right;">Realisasi</th><th style="width:13%;text-align:right;">Selisih</th></tr></thead><tbody>${pRows}</tbody></table>` : ''}`;
    }

    const txRows = txList.map((tx, idx) => {
      const col = tx.jenis === 'Pemasukan' ? cfg.EMERALD_COLOR : (tx.jenis === 'Pengeluaran' ? cfg.ROSE_COLOR : cfg.ACCENT_COLOR);
      const pfx = tx.jenis === 'Pemasukan' ? '+' : (tx.jenis === 'Pengeluaran' ? '-' : '');
      return `<tr style="background:${idx % 2 ? '#F8FAFC' : '#FFF'};"><td style="text-align:center;color:#64748B;">${idx + 1}</td><td>${escapeHtml(formatTanggalPdf(tx.tanggal))}</td><td style="text-align:center;color:${col};font-weight:bold;">${escapeHtml(tx.jenis)}</td><td>${escapeHtml(tx.kategori)}</td><td>${escapeHtml(tx.rekening || '-')}</td><td>${escapeHtml(tx.keterangan)}${isRolloverId(tx.id) ? ' [Rollover]' : ''}</td><td style="text-align:right;font-weight:bold;color:${col};">${pfx}${fmtRpAbs(tx.nominal)}</td></tr>`;
    }).join('');

    return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(cfg.JUDUL)} - ${escapeHtml(ringkasan.labelPeriode)}</title>
<style>
  @page { size: A4 ${orient}; margin: 12mm; }
  body { font-family: Helvetica, Arial, sans-serif; font-size: 8.5px; color: #0F172A; margin: 0; line-height: 1.35; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .banner { width:100%; border-collapse:collapse; background:${cfg.HEADER_BG}; border-bottom:3px solid ${cfg.ACCENT_COLOR}; margin-bottom:12px; }
  .banner td { padding:13px 16px; vertical-align:middle; }
  .title { font-size:16px; font-weight:bold; color:#FFF; }
  .subtitle { font-size:8.5px; color:#CBD5E1; margin-top:2px; }
  .meta { font-size:8px; color:#94A3B8; margin-top:6px; }
  .meta strong { color:#F8FAFC; }
  .kpi-wrap { width:100%; border-collapse:collapse; margin-bottom:12px; }
  .kpi-card { width:23.8%; border:1px solid #CBD5E1; background:#F8FAFC; padding:8px 10px; }
  .kpi-val { font-size:11.5px; font-weight:bold; margin-top:3px; }
  .kpi-label { font-size:7px; font-weight:bold; color:#64748B; text-transform:uppercase; }
  .section-title { font-size:9.5px; font-weight:bold; margin:10px 0 5px; padding-bottom:3px; border-bottom:1.5px solid #CBD5E1; }
  table.two-col, table.plan-strip, table.data { width:100%; border-collapse:collapse; }
  table.plan-strip { border:1px solid #CBD5E1; background:#F8FAFC; margin-bottom:8px; }
  table.plan-strip td { border-right:1px solid #E2E8F0; padding:6px 9px; width:25%; }
  .mini-label { font-size:6.8px; color:#64748B; text-transform:uppercase; }
  .mini-val { font-size:9.5px; font-weight:bold; margin-top:2px; }
  table.data th { background:${cfg.TABLE_HEADER_BG}; color:#FFF; font-size:7.2px; padding:5px 6px; border:1px solid ${cfg.TABLE_HEADER_BG}; text-align:left; }
  table.data td { border:1px solid #E2E8F0; padding:4px 6px; font-size:7.9px; vertical-align:top; }
  .footer { margin-top:14px; padding-top:6px; border-top:1px solid #E2E8F0; width:100%; font-size:7.3px; color:#64748B; }
</style></head><body>
  <table class="banner"><tr>
    <td style="width:68%;"><div class="title">${escapeHtml(cfg.JUDUL)}</div><div class="subtitle">${escapeHtml(cfg.SUBJUDUL)}</div><div class="meta">Periode: <strong>${escapeHtml(ringkasan.labelPeriode)}</strong> &bull; Filter: <strong>${escapeHtml(labelFilter)}</strong> &bull; Total: <strong>${txList.length} transaksi</strong></div></td>
    <td style="width:32%;text-align:right;"><div style="display:inline-block;background:${sp.bg};border:1px solid ${sp.border};padding:5px 10px;"><div style="font-size:7px;color:#475569;text-transform:uppercase;">Skor Kesehatan</div><div style="font-size:11px;font-weight:bold;color:${sp.text};">${skorObj.skor}/100 &bull; ${escapeHtml(skorObj.predikat)}</div></div><div style="font-size:7px;color:#94A3B8;margin-top:6px;">Dicetak: ${escapeHtml(tglCetak)}</div></td>
  </tr></table>
  <table class="kpi-wrap"><tr>
    <td class="kpi-card" style="border-top:3px solid ${cfg.EMERALD_COLOR};"><div class="kpi-label">Pemasukan</div><div class="kpi-val" style="color:${cfg.EMERALD_COLOR};">${fmtRp(ringkasan.pemasukan)}</div></td>
    <td style="width:1.6%;"></td>
    <td class="kpi-card" style="border-top:3px solid ${cfg.ROSE_COLOR};"><div class="kpi-label">Pengeluaran</div><div class="kpi-val" style="color:${cfg.ROSE_COLOR};">${fmtRp(ringkasan.pengeluaran)}</div></td>
    <td style="width:1.6%;"></td>
    <td class="kpi-card" style="border-top:3px solid ${cfg.ACCENT_COLOR};"><div class="kpi-label">Sisa Saldo Periode</div><div class="kpi-val">${fmtRp(ringkasan.saldo)}</div></td>
    <td style="width:1.6%;"></td>
    <td class="kpi-card" style="border-top:3px solid ${cfg.INDIGO_COLOR};"><div class="kpi-label">Total Saldo Kartu</div><div class="kpi-val" style="color:${cfg.INDIGO_COLOR};">${fmtRp(ringkasan.rekening.totalSaldo)}</div></td>
  </tr></table>
  ${isFilteredByCard ? `<div style="background:#F0F9FF;border:1px solid #BAE6FD;padding:7px 10px;margin-bottom:10px;font-size:8px;color:#0C4A6E;"><strong>Filter ${escapeHtml(labelFilter)}:</strong> Masuk ${fmtRpAbs(sumInCard)} &bull; Keluar ${fmtRpAbs(sumOutCard)} &bull; Selisih ${fmtRp(netFiltered)}${rolloverCount > 0 ? ' (Rollover tidak dihitung ganda)' : ''}</div>` : ''}
  <table class="two-col"><tr>
    <td style="width:47%;vertical-align:top;padding-right:8px;"><div class="section-title">Alokasi Pengeluaran</div><table class="data"><thead><tr><th>Kategori</th><th style="text-align:right;">Realisasi</th><th style="text-align:right;">Porsi</th><th>Grafik</th></tr></thead><tbody>${alokasiRows}</tbody></table></td>
    <td style="width:53%;vertical-align:top;padding-left:8px;"><div class="section-title">Posisi Saldo Rekening</div><table class="data"><thead><tr><th>Rekening</th><th>Tipe</th><th style="text-align:right;">Saldo</th></tr></thead><tbody>${rekRows}<tr style="background:#F1F5F9;font-weight:bold;"><td colspan="2">Total Saldo Aktif</td><td style="text-align:right;color:${cfg.INDIGO_COLOR};">${fmtRp(ringkasan.rekening.totalSaldo)}</td></tr></tbody></table></td>
  </tr></table>
  ${planHtml}
  <div class="section-title">Rincian Mutasi Transaksi (${txList.length} item)</div>
  <table class="data"><thead><tr><th style="width:5%;text-align:center;">No</th><th style="width:12%;">Tanggal</th><th style="width:12%;text-align:center;">Jenis</th><th style="width:12%;">Kategori</th><th style="width:16%;">Rekening</th><th>Keterangan</th><th style="width:15%;text-align:right;">Nominal</th></tr></thead><tbody>${txRows || '<tr><td colspan="7" style="text-align:center;color:#64748B;padding:12px;">Tidak ada transaksi pada filter ini.</td></tr>'}${txList.length ? `<tr style="background:#F1F5F9;font-weight:bold;"><td colspan="5">Masuk: ${fmtRpAbs(isFilteredByCard ? sumInCard : sumIn)} &bull; Keluar: ${fmtRpAbs(isFilteredByCard ? sumOutCard : sumOut)}${sumTrf > 0 ? ` &bull; Transfer: ${fmtRpAbs(sumTrf)}` : ''}</td><td style="text-align:right;">Selisih:</td><td style="text-align:right;">${fmtRp(netFiltered)}</td></tr>` : ''}</tbody></table>
  <table class="footer"><tr><td>${escapeHtml(cfg.FOOTER_TEXT)}</td><td style="text-align:right;">Dicetak: ${escapeHtml(tglCetak)}</td></tr></table>
</body></html>`;
  }

  return {
    setMode, getMode, parseRupiah, normalizeDateStr, normalizePeriodeKey,
    getRingkasan, triggerRolloverBulanan, getTargetRolloverRekening, simpanTargetRolloverRekening,
    simpanTransaksi, transferAntarRekening, editTransaksi, hapusTransaksi,
    simpanRekening, simpanUrutanRekening, hapusRekening, sesuaikanSaldoRekening,
    simpanItemPerencanaan, editItemPerencanaan, realisasikanRencana, editRealisasiRencana,
    batalkanRealisasiRencana, hapusItemPerencanaan, salinRencanaBulk,
    cekStatusGeminiKey, simpanGeminiApiKey, hapusGeminiApiKey, tanyaAiKeuangan,
    buildLaporanHtml
  };
})();
