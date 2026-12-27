// CR-21: rebuild the screen catalogue (docs/screens) from the running dev app with demo data.
// Needs: API :4000, web :5173, `npm run demo:data` done, demo password/MFA files in hrms-backend, playwright-core + Chrome.
//   node docs/source/capture-screens.mjs
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
const req = createRequire(process.env.PW_NODE_MODULES ?? '/home/jeyadev/hrms/hrms-backend/');
const { generateSync } = req('otplib');
const BE = new URL('../../hrms-backend/', import.meta.url).pathname;
const pw = req(BE + '.demo-passwords.json'), mfa = req(BE + '.demo-mfa.json');
const OUT = new URL('../screens/', import.meta.url).pathname;
const WEB = 'http://localhost:5173';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const errors = [];

async function session(email) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${email} ${e.message.slice(0, 120)}`));
  await p.goto(WEB + '/login');
  await p.fill('input[type=email]', email); await p.fill('input[type=password]', pw[email]); await p.keyboard.press('Enter');
  if (mfa[email]) { const s = 'input[inputmode=numeric], input[autocomplete=one-time-code]'; await p.waitForSelector(s); await p.fill(s, generateSync({ secret: mfa[email] })); await p.keyboard.press('Enter'); }
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  return { p, ctx };
}
const shot = async (p, name) => { await p.waitForTimeout(1200); await p.screenshot({ path: `${OUT}${name}.png` }); };
const go = async (p, path, name) => { await p.goto(WEB + path); await shot(p, name); };

// Signed-out screens
{ const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  await go(p, '/login', '00-login'); await p.getByText(/forgot/i).first().click(); await shot(p, '00-forgot-password'); await ctx.close(); }

const plan = {
  'employee@example.com': [['/', '01-employee-dashboard'], ['/attendance', '02-employee-attendance'], ['/leave', '03-employee-leave'], ['/payslips', '04-employee-payslips'],
    ['/reimbursements', '05-employee-reimbursements'], ['/announcements', '06-employee-announcements'], ['/privacy', '07-employee-privacy'], ['/profile', '08-employee-profile'],
    ['/my-requests', '34-employee-my-requests'], ['/tax-declaration', '35-employee-tax-declaration']],
  'manager@example.com': [['/', '09-manager-dashboard'], ['/approvals', '10-manager-approvals'], ['/employees', '11-manager-employees'], ['/reports', '12-manager-reports'],
    ['/team-attendance', '13-manager-attendance'], ['/performance', '36-manager-performance']],
  'hr@example.com': [['/', '14-hr-dashboard'], ['/employees', '15-hr-employees'], ['/org', '19-hr-org'], ['/config/leave-types', '20-hr-config-leave-types'],
    ['/config/shifts', '21-hr-config-shifts'], ['/config/approval-flows', '22-hr-config-approval-flows'], ['/announcements', '23-hr-announcements'], ['/reports', '24-hr-reports'],
    ['/imports', '25-hr-imports'], ['/anomalies', '26-hr-anomalies'], ['/hr-requests', '37-hr-requests'], ['/org-chart', '38-hr-org-chart'], ['/recruitment', '39-hr-recruitment'],
    ['/assets', '40-hr-assets'], ['/training', '41-hr-training']],
  'payroll@example.com': [['/payroll', '27-payroll-payroll'], ['/config/statutory', '28-payroll-config-statutory'], ['/reimbursements', '29-payroll-reimbursements']],
  'admin@example.com': [['/config/roles', '30-admin-config-roles'], ['/config/settings', '31-admin-config-settings'], ['/audit', '32-admin-audit'], ['/privacy', '33-admin-privacy'],
    ['/system', '42-admin-system-health'], ['/config/entities', '43-admin-config-entities']],
};
for (const [email, pages] of Object.entries(plan)) {
  const { p, ctx } = await session(email);
  for (const [path, name] of pages) await go(p, path, name);
  if (email.startsWith('hr')) { // employee record tabs
    await p.goto(WEB + '/employees'); await p.waitForTimeout(1000);
    await p.locator('tbody tr').first().click(); await shot(p, '16-hr-employee-detail');
    for (const [tab, name] of [['Salary', '17-hr-employee-salary'], ['Documents', '18-hr-employee-documents']]) { await p.getByRole('tab', { name: tab }).click(); await shot(p, name); }
  }
  if (email.startsWith('payroll')) { // processed run detail (demo data: paid November run)
    await p.goto(WEB + '/payroll'); await p.waitForTimeout(1000);
    await p.locator('tbody tr').filter({ hasText: /paid/i }).first().getByText('Open').click(); await p.waitForURL(/\/payroll\/[0-9a-f-]+/); await shot(p, '44-payroll-run-detail');
  }
  await ctx.close();
}
console.log(errors.length ? 'page errors:\n' + errors.join('\n') : 'no page errors');
await b.close();
