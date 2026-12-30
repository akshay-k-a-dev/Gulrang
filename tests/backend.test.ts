import assert from 'node:assert/strict';
import { escapeCsvCell } from '../src/shared/scoring.ts';
import { buildFastifyApp } from '../src/server/app.ts';

async function runTests() {
  const app = await buildFastifyApp();
  let passed = 0;

  async function test(name: string, fn: () => Promise<void>) {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  }

  let token = '';
  let testDeptAId = '';
  let testDeptBId = '';
  let studentA1 = '';
  let studentA2 = '';
  let studentB1 = '';
  let groupEventId = '';
  let entryGroupA1 = '';
  let entryGroupA2 = '';
  let revId = '';
  let penaltyId = '';

  await test('Root service index and OpenAPI 3.1 contract respond cleanly', async () => {
    const root = await app.inject({ method: 'GET', url: '/' });
    assert.equal(root.statusCode, 200);
    const body = JSON.parse(root.body);
    assert.equal(body.apiBase, '/api/v1');

    const openapi = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    assert.equal(openapi.statusCode, 200);
    assert.equal(JSON.parse(openapi.body).openapi, '3.1.0');
  });

  await test('Unauthenticated admin mutations return 401 and first-run claim locks after one use', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/departments',
      payload: { code: 'TST', name: 'Test Dept' },
    });
    assert.equal(unauth.statusCode, 401);

    const claim = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/preview/claim',
      payload: { displayName: 'Test Super Admin', passcode: 'secure-test-pass-123' },
    });
    assert.equal(claim.statusCode, 201);
    token = JSON.parse(claim.body).token;
    assert.ok(token);

    const secondClaim = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/preview/claim',
      payload: { displayName: 'Rogue', passcode: 'another-pass-456' },
    });
    assert.equal(secondClaim.statusCode, 409);
  });

  const authHeaders = () => ({ authorization: `Bearer ${token}` });

  await test('Departments and students creation with duplicate warning', async () => {
    const dA = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/admin/departments',
        headers: authHeaders(),
        payload: { code: 'HIST', name: 'History', displayOrder: 20 },
      })).body,
    );
    const dB = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/admin/departments',
        headers: authHeaders(),
        payload: { code: 'CHEM', name: 'Chemistry', displayOrder: 21 },
      })).body,
    );
    testDeptAId = dA.id;
    testDeptBId = dB.id;

    const s1 = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/admin/students',
        headers: authHeaders(),
        payload: { fullName: 'Amina K', departmentId: testDeptAId, year: 'year_2', gender: 'female' },
      })).body,
    );
    assert.equal(s1.duplicateWarning.length, 0);
    studentA1 = s1.student.id;

    // Duplicate-looking name warns without auto-merging
    const sDup = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/admin/students',
        headers: authHeaders(),
        payload: { fullName: 'Amina K', departmentId: testDeptAId, year: 'year_2', gender: 'female' },
      })).body,
    );
    assert.equal(sDup.duplicateWarning.length, 1);
    assert.notEqual(sDup.student.id, studentA1);
    studentA2 = sDup.student.id;

    const sB = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/admin/students',
        headers: authHeaders(),
        payload: { fullName: 'Zain M', departmentId: testDeptBId, year: 'year_1', gender: 'male' },
      })).body,
    );
    studentB1 = sB.student.id;
  });

  await test('Group event entry enforces same-department and prevents duplicate student in same event', async () => {
    const evRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/events',
      headers: authHeaders(),
      payload: { name: 'Folk Ensemble', participationType: 'group', stageType: 'onstage' },
    });
    assert.equal(evRes.statusCode, 201);
    groupEventId = JSON.parse(evRes.body).id;

    // Cross-department rejected
    const crossDept = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/events/${groupEventId}/entries`,
      headers: authHeaders(),
      payload: { entryLabel: 'Mixed Group', departmentId: testDeptAId, memberStudentIds: [studentA1, studentB1] },
    });
    assert.equal(crossDept.statusCode, 422);

    const g1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/events/${groupEventId}/entries`,
      headers: authHeaders(),
      payload: { entryLabel: 'History Group 1', departmentId: testDeptAId, memberStudentIds: [studentA1] },
    });
    assert.equal(g1.statusCode, 201);
    entryGroupA1 = JSON.parse(g1.body).id;

    // Same student in another entry in the same event rejected
    const dupEntry = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/events/${groupEventId}/entries`,
      headers: authHeaders(),
      payload: { entryLabel: 'History Dup', departmentId: testDeptAId, memberStudentIds: [studentA1] },
    });
    assert.equal(dupEntry.statusCode, 409);

    const g2 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/events/${groupEventId}/entries`,
      headers: authHeaders(),
      payload: { entryLabel: 'History Group 2', departmentId: testDeptAId, memberStudentIds: [studentA2] },
    });
    assert.equal(g2.statusCode, 201);
    entryGroupA2 = JSON.parse(g2.body).id;
  });

  await test('Draft does not score; tied first-place group winners each earn 10 department points', async () => {
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/events/${groupEventId}/results`,
      headers: authHeaders(),
      payload: {
        notes: 'Joint first place test',
        winners: [
          { position: 1, entryId: entryGroupA1 },
          { position: 1, entryId: entryGroupA2 },
        ],
      },
    });
    assert.equal(draftRes.statusCode, 201);
    revId = JSON.parse(draftRes.body).id;

    const lbBefore = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbBefore.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, 0);

    const idemKey = 'pub-key-test-001';
    const pub1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/results/${revId}/publish`,
      headers: { ...authHeaders(), 'idempotency-key': idemKey },
    });
    assert.equal(pub1.statusCode, 200);

    // Replayed idempotency key returns cached success without error
    const pub2 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/results/${revId}/publish`,
      headers: { ...authHeaders(), 'idempotency-key': idemKey },
    });
    assert.equal(pub2.statusCode, 200);

    const lbAfter = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbAfter.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, 20);
  });

  await test('Single winner recall, restore, and full revision recall hide private justifications publicly', async () => {
    const revData = JSON.parse((await app.inject({ method: 'GET', url: `/api/v1/admin/results/${revId}`, headers: authHeaders() })).body);
    const firstWinnerId = revData.winners[0].id;

    const wRecall = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/results/${revId}/winners/${firstWinnerId}/recall`,
      headers: authHeaders(),
      payload: { reasonCode: 'ineligible_participant', justification: 'Secret internal verification memo', confirmation: true },
    });
    assert.equal(wRecall.statusCode, 200);

    const lbMid = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbMid.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, 10);

    const wRestore = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/results/${revId}/winners/${firstWinnerId}/restore`,
      headers: authHeaders(),
    });
    assert.equal(wRestore.statusCode, 200);

    const fullRecall = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/results/${revId}/recall`,
      headers: authHeaders(),
      payload: { reasonCode: 'administrative_review', justification: 'Confidential committee note', confirmation: true },
    });
    assert.equal(fullRecall.statusCode, 200);

    const publicEv = await app.inject({ method: 'GET', url: `/api/v1/events/${groupEventId}` });
    assert.equal(publicEv.statusCode, 200);
    assert.equal(JSON.parse(publicEv.body).resultStatus, 'withdrawn');
    assert.ok(!publicEv.body.includes('Confidential committee note'));

    const lbFinal = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbFinal.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, 0);
  });

  await test('Append-only penalties deduct positive values and support single reversal only', async () => {
    const negRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/departments/${testDeptAId}/penalties`,
      headers: authHeaders(),
      payload: { points: -5, remarks: 'Invalid negative deduction' },
    });
    assert.equal(negRes.statusCode, 400);

    const pRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/departments/${testDeptAId}/penalties`,
      headers: authHeaders(),
      payload: { points: 4, remarks: 'Late stage reporting violation.' },
    });
    assert.equal(pRes.statusCode, 201);
    penaltyId = JSON.parse(pRes.body).id;

    const lbWithPen = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbWithPen.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, -4);

    const revRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/penalties/${penaltyId}/reverse`,
      headers: authHeaders(),
      payload: { correctionReason: 'Entered against wrong department.' },
    });
    assert.equal(revRes.statusCode, 201);

    const doubleRev = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/penalties/${penaltyId}/reverse`,
      headers: authHeaders(),
      payload: { correctionReason: 'Attempting duplicate reversal.' },
    });
    assert.equal(doubleRev.statusCode, 409);

    const lbRestored = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/leaderboards/departments' })).body).items;
    assert.equal(lbRestored.find((d: { departmentId: string }) => d.departmentId === testDeptAId).finalPoints, 0);
  });

  await test('Events JSON import dry-run and confirm create audit import job', async () => {
    const payload = {
      events: [
        { sourceId: 'OFF-TEST-1', code: 'OFF-T1', name: 'Pencil Drawing', participationType: 'individual', stageType: 'offstage' },
      ],
    };
    const dryRun = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/events/import/validate',
      headers: authHeaders(),
      payload,
    });
    assert.equal(dryRun.statusCode, 200);
    assert.equal(JSON.parse(dryRun.body).toInsert, 1);

    const commit = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/events/import',
      headers: authHeaders(),
      payload,
    });
    assert.equal(commit.statusCode, 201);
    assert.equal(JSON.parse(commit.body).insertedRows, 1);

    const jobs = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/admin/import-jobs', headers: authHeaders() })).body).items;
    assert.ok(jobs.length >= 1);
  });

  await test('CSV export sanitizes spreadsheet formula injection and active template cannot be deleted', async () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+123'), "'+123");
    assert.equal(escapeCsvCell('-123'), "'-123");
    assert.equal(escapeCsvCell('@cmd'), "'@cmd");

    const tpl = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/result-template' })).body);
    const delActive = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/result-templates/${tpl.id}`,
      headers: authHeaders(),
    });
    assert.equal(delActive.statusCode, 409);

    const csv = await app.inject({ method: 'GET', url: '/api/v1/leaderboards/individuals/export.csv?filter=overall' });
    assert.equal(csv.statusCode, 200);
    assert.ok(csv.body.startsWith('Rank,Student Name,Department,Year,Points'));
  });

  await app.close();
  console.log(`\nAll ${passed} backend test suites passed.`);
}

runTests().catch((err) => {
  console.error('Backend test failure:', err);
  process.exit(1);
});
