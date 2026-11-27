// 1주치 리허설 (Playwright). 먼저: node tests/mock-server.js 8768 --week
// 첫 요청을 열고 → 이미지 드롭 → 업로드 → 소요시간 → 완료 처리 → Enter(다음 요청) 를 목록이 빌 때까지 반복한다.
// 요청마다 1~5장, 7번째 요청은 첫 파일이 한 번 실패 → 실패한 파일만 다시 올리기.
async (page) => {
  const BASE = 'http://127.0.0.1:8768';
  const SHOT = 'c:/Users/동안105/Desktop/Coding/구글드라이브자동업로드/docs/images/';
  const t0 = Date.now();
  const results = [];
  const notBusy = () => page.waitForFunction(() => document.getElementById('dlgUpload').textContent !== '업로드 중…');

  await page.goto(BASE + '/');
  await page.waitForSelector('tbody tr');
  const total = await page.locator('tbody tr').count();
  await page.locator('tbody tr').first().click();

  for (let i = 0; i < total + 3; i++) {
    await page.waitForSelector('#overlay:not([hidden])');
    const title = await page.textContent('#dlgTitle');
    const n = 1 + (i % 5);
    const files = Array.from({ length: n }, (_, k) => ({
      name: `page_${String(k + 1).padStart(2, '0')}${i === 6 && k === 0 ? '_fail' : ''}.jpg`,
      mimeType: 'image/jpeg', buffer: Buffer.alloc(150 * 1024, i),
    }));
    const s = Date.now();
    await page.setInputFiles('#fileInput', files);
    await page.click('#dlgUpload');
    await notBusy();
    let retried = false;
    if (await page.locator('.fstate.error').count()) {
      retried = true;
      await page.click('#dlgUpload'); // '실패한 파일 다시 올리기'
      await notBusy();
    }
    await page.waitForFunction(() => !document.getElementById('minutes').disabled);
    await page.fill('#minutes', String(10 + i));
    await page.keyboard.press('Enter'); // 소요시간 칸에서 Enter = 완료 처리
    // nextRow 는 새 패널에서 숨겨졌다가 완료 후에만 보인다 (이전 요청의 문구가 남아 있어도 오판하지 않도록)
    await page.waitForFunction(() => !document.getElementById('nextRow').hidden &&
      /다음:|모두 끝났습니다|불러오지 못했습니다/.test(document.getElementById('nextHint').textContent));
    const hint = await page.textContent('#nextHint');
    const created = (await page.textContent('#dlgNotice')) || '';
    results.push({ i: i + 1, title, files: n, retried, ms: Date.now() - s });
    if (i === 0) await page.screenshot({ path: SHOT + 'step5-next.png' });
    if (/모두 끝났습니다/.test(hint)) { await page.screenshot({ path: SHOT + 'step5-all-done.png' }); break; }
    if (/불러오지 못했습니다/.test(hint)) { results.push({ error: hint }); break; }
    await page.keyboard.press('Enter'); // 포커스가 [다음 요청]에 있으므로 Enter = 다음 요청
  }

  const sheet = await (await page.request.get(BASE + '/sheet')).json();
  const log = await (await page.request.get(BASE + '/log')).json();
  const header = sheet[0];
  const col = name => header.findIndex(h => h.replace(/\s/g, '').startsWith(name));
  const rows = sheet.slice(1);
  const doneRows = rows.filter(r => r[col('작업완료')] === 'O');
  const urls = new Set(doneRows.map(r => r[col('디자인파일')]));
  return {
    total, processed: results.filter(r => r.title).length,
    totalSec: Math.round((Date.now() - t0) / 1000),
    avgMsPerRequest: Math.round(results.filter(r => r.ms).reduce((a, r) => a + r.ms, 0) / results.length),
    sheet: { doneRows: doneRows.length, distinctFolderUrls: urls.size,
      untouchedExcluded: rows.filter(r => r[col('작업완료')] !== 'O').map(r => r[7]) },
    uploads: { files: log.length, folders: new Set(log.map(l => l.parent)).size },
    retried: results.filter(r => r.retried).map(r => r.title),
    errors: results.filter(r => r.error),
  };
}
