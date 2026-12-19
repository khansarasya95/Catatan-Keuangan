const SheetsDB = (() => {
  const APP_TAG_KEY = 'app';
  const APP_TAG_VAL = 'catatan_keuangan_v1';
  const DB_FILE_NAME = 'Catatan Keuangan DB';
  const SPREADSHEET_CACHE_KEY = 'ck_active_spreadsheet_id';

  const SHEETS_SCHEMA = [
    {
      title: 'Database Keuangan',
      headers: ['Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal', 'Rekening', 'ID'],
      colEnd: 'G'
    },
    {
      title: 'Daftar Rekening',
      headers: ['ID', 'Nama', 'Tipe', 'NoHint', 'SaldoAwal', 'Warna', 'Status', 'Urutan', 'MinSaldo'],
      colEnd: 'I'
    },
    {
      title: 'Perencanaan',
      headers: ['ID', 'Tipe', 'Periode', 'Kategori', 'Nama', 'Nominal', 'TargetTanggal', 'Status', 'Rutin', 'NominalRealisasi', 'TxID'],
      colEnd: 'K'
    },
    {
      title: 'Pengaturan',
      headers: ['Key', 'Value', 'UpdatedAt'],
      colEnd: 'C'
    }
  ];

  let spreadsheetId = '';
  let sheetIdMap = {};
  let writeQueue = Promise.resolve();

  function enqueueWrite(taskFn) {
    const next = writeQueue.then(() => taskFn());
    writeQueue = next.catch(() => {});
    return next;
  }

  function encRange(title, a1) {
    return encodeURIComponent(`'${title}'!${a1}`);
  }

  async function loadSheetMetadata(id) {
    const meta = await GoogleAuth.fetchWithAuth(
      `https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.title,sheets.properties(sheetId,title)`
    );
    const map = {};
    (meta.sheets || []).forEach((s) => {
      map[s.properties.title] = s.properties.sheetId;
    });
    sheetIdMap = map;
    return map;
  }

  async function ensureMissingHeadersAndTabs(id) {
    const missingTabs = SHEETS_SCHEMA.filter((s) => sheetIdMap[s.title] === undefined);
    if (missingTabs.length > 0) {
      await GoogleAuth.fetchWithAuth(
        `https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: missingTabs.map((s) => ({
              addSheet: {
                properties: {
                  title: s.title,
                  gridProperties: { frozenRowCount: 1 }
                }
              }
            }))
          })
        }
      );
      await loadSheetMetadata(id);
    }

    // Pastikan header J1:K1 di Perencanaan & header tab baru selalu terisi
    await GoogleAuth.fetchWithAuth(
      `https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: [
            ...missingTabs.map((s) => ({
              range: `'${s.title}'!A1:${s.colEnd}1`,
              values: [s.headers]
            })),
            {
              range: `'Perencanaan'!J1:K1`,
              values: [['NominalRealisasi', 'TxID']]
            }
          ]
        })
      }
    );
  }

  async function searchExistingSpreadsheet() {
    const q = `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and appProperties has { key='${APP_TAG_KEY}' and value='${APP_TAG_VAL}' }`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,createdTime)&orderBy=createdTime%20desc&spaces=drive`;
    const data = await GoogleAuth.fetchWithAuth(url);
    return (data.files && data.files.length > 0) ? data.files[0].id : '';
  }

  async function createNewSpreadsheet() {
    const createBody = {
      properties: {
        title: DB_FILE_NAME,
        locale: 'id_ID',
        timeZone: 'Asia/Jakarta'
      },
      sheets: SHEETS_SCHEMA.map((s, idx) => ({
        properties: {
          title: s.title,
          index: idx,
          gridProperties: { frozenRowCount: 1 }
        }
      }))
    };

    const created = await GoogleAuth.fetchWithAuth('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createBody)
    });
    const newId = created.spreadsheetId;

    await GoogleAuth.fetchWithAuth(`https://www.googleapis.com/drive/v3/files/${newId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appProperties: { [APP_TAG_KEY]: APP_TAG_VAL }
      })
    });

    await GoogleAuth.fetchWithAuth(`https://sheets.googleapis.com/v4/spreadsheets/${newId}/values:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: SHEETS_SCHEMA.map((s) => ({
          range: `'${s.title}'!A1:${s.colEnd}1`,
          values: [s.headers]
        }))
      })
    });

    await GoogleAuth.fetchWithAuth(
      `https://sheets.googleapis.com/v4/spreadsheets/${newId}/values/${encRange('Pengaturan', 'A:C')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: [['SCHEMA_VERSION', 'v2-jk', new Date().toISOString()]]
        })
      }
    );

    return newId;
  }

  async function ensureSpreadsheet() {
    const cachedId = localStorage.getItem(SPREADSHEET_CACHE_KEY);
    if (cachedId) {
      try {
        await loadSheetMetadata(cachedId);
        await ensureMissingHeadersAndTabs(cachedId);
        spreadsheetId = cachedId;
        return spreadsheetId;
      } catch (err) {
        if (err && err.name === 'AuthExpiredError') throw err;
        localStorage.removeItem(SPREADSHEET_CACHE_KEY);
      }
    }

    let id = await searchExistingSpreadsheet();
    if (!id) {
      id = await createNewSpreadsheet();
      await loadSheetMetadata(id);
    } else {
      await loadSheetMetadata(id);
      await ensureMissingHeadersAndTabs(id);
    }

    spreadsheetId = id;
    localStorage.setItem(SPREADSHEET_CACHE_KEY, id);
    return id;
  }

  function getSpreadsheetUrl() {
    return spreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` : '';
  }

  async function readAllRaw() {
    if (!spreadsheetId) await ensureSpreadsheet();
    const rangesQuery = SHEETS_SCHEMA
      .map((s) => `ranges=${encRange(s.title, `A1:${s.colEnd}`)}`)
      .join('&');
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangesQuery}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const res = await GoogleAuth.fetchWithAuth(url);
    const vr = res.valueRanges || [];
    return {
      transaksi: (vr[0] && vr[0].values) || [],
      rekening: (vr[1] && vr[1].values) || [],
      perencanaan: (vr[2] && vr[2].values) || [],
      pengaturan: (vr[3] && vr[3].values) || []
    };
  }

  function appendRows(title, colEnd, rows) {
    if (!rows || !rows.length) return Promise.resolve(null);
    return enqueueWrite(async () => {
      if (!spreadsheetId) await ensureSpreadsheet();
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encRange(title, `A:${colEnd}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
      return GoogleAuth.fetchWithAuth(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: rows })
      });
    });
  }

  function updateRange(title, a1Range, values2D) {
    return enqueueWrite(async () => {
      if (!spreadsheetId) await ensureSpreadsheet();
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encRange(title, a1Range)}?valueInputOption=RAW`;
      return GoogleAuth.fetchWithAuth(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: values2D })
      });
    });
  }

  function batchUpdateValues(dataArray) {
    if (!dataArray || !dataArray.length) return Promise.resolve(null);
    return enqueueWrite(async () => {
      if (!spreadsheetId) await ensureSpreadsheet();
      return GoogleAuth.fetchWithAuth(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ valueInputOption: 'RAW', data: dataArray })
        }
      );
    });
  }

  function deleteRows(title, rowNumbers1Based) {
    return enqueueWrite(async () => {
      if (!spreadsheetId) await ensureSpreadsheet();
      const sid = sheetIdMap[title];
      if (sid === undefined) throw new Error(`Sheet "${title}" tidak ditemukan.`);
      const sortedDesc = [...new Set(rowNumbers1Based)]
        .filter((n) => n > 1)
        .sort((a, b) => b - a);
      if (!sortedDesc.length) return null;

      const requests = sortedDesc.map((rowNum) => ({
        deleteDimension: {
          range: {
            sheetId: sid,
            dimension: 'ROWS',
            startIndex: rowNum - 1,
            endIndex: rowNum
          }
        }
      }));
      return GoogleAuth.fetchWithAuth(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests })
        }
      );
    });
  }

  function runWriteBatch(fn) {
    return enqueueWrite(fn);
  }

  function setSetting(key, value) {
    return enqueueWrite(async () => {
      if (!spreadsheetId) await ensureSpreadsheet();
      const res = await GoogleAuth.fetchWithAuth(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encRange('Pengaturan', 'A1:C')}?valueRenderOption=UNFORMATTED_VALUE`
      );
      const rows = (res && res.values) || [];
      const rowIdx = rows.findIndex((r, i) => i > 0 && String(r[0] || '') === String(key));
      const nowIso = new Date().toISOString();
      if (rowIdx !== -1) {
        const rowNum = rowIdx + 1;
        await GoogleAuth.fetchWithAuth(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encRange('Pengaturan', `A${rowNum}:C${rowNum}`)}?valueInputOption=RAW`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: [[key, String(value), nowIso]] })
          }
        );
      } else {
        await GoogleAuth.fetchWithAuth(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encRange('Pengaturan', 'A:C')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: [[key, String(value), nowIso]] })
          }
        );
      }
    });
  }

  function resetState() {
    spreadsheetId = '';
    sheetIdMap = {};
    try { localStorage.removeItem(SPREADSHEET_CACHE_KEY); } catch (e) {}
  }

  return {
    SHEETS_SCHEMA,
    ensureSpreadsheet,
    getSpreadsheetUrl,
    readAllRaw,
    appendRows,
    updateRange,
    batchUpdateValues,
    deleteRows,
    setSetting,
    runWriteBatch,
    resetState
  };
})();
