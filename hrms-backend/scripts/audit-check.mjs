#!/usr/bin/env node
// Dependency vulnerability gate (security checklist: supply chain). Runs `npm audit --omit=dev` in the current
// package and fails on any high/critical advisory that is not in ../security/audit-allowlist.json, or whose
// allowlist entry has expired. Usage: node <path>/audit-check.mjs  (from hrms-backend or hrms-frontend)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const allow = JSON.parse(readFileSync(path.join(here, '..', '..', 'security', 'audit-allowlist.json'), 'utf8')).advisories;
const today = new Date().toISOString().slice(0, 10);
const auditArgs = ['audit', '--omit=dev', '--json'];
const npmCli = process.env.npm_execpath;
const [command, args] = npmCli
  ? [process.execPath, [npmCli, ...auditArgs]]
  : process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', 'npm.cmd', ...auditArgs]]
    : ['npm', auditArgs];
const audit = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const report = parseReport(audit.stdout);
// Exit status 1 can mean either findings or a failed registry request.
if (audit.error || ![0, 1].includes(audit.status) || !report ||
    (audit.status === 1 && Object.keys(report.vulnerabilities).length === 0)) {
  console.error('Dependency audit failed: npm did not return a usable audit report.');
  process.exit(1);
}

function parseReport(stdout) {
  try {
    const report = JSON.parse(stdout);
    if (report?.auditReportVersion === 2 && !report.error &&
        report.vulnerabilities && typeof report.vulnerabilities === 'object' &&
        !Array.isArray(report.vulnerabilities) &&
        Object.values(report.vulnerabilities).every((entry) => Array.isArray(entry?.via))) return report;
  } catch {
    // An unavailable registry or npm installation may not emit JSON.
  }
  return null;
}
const found = new Map();
for (const [name, v] of Object.entries(report.vulnerabilities)) {
  for (const via of v.via) {
    if (typeof via !== 'object' || !['high', 'critical'].includes(via.severity)) continue;
    const id = String(via.url ?? '').split('/').pop();
    found.set(id, { id, name, severity: via.severity, title: via.title });
  }
}
let fail = 0;
for (const f of found.values()) {
  const a = allow.find((x) => x.id === f.id);
  if (!a) { fail++; console.log(`FAIL ${f.severity} ${f.name}: ${f.title} (${f.id}) - not allowlisted`); }
  else if (a.expires < today) { fail++; console.log(`FAIL ${f.severity} ${f.name}: ${f.id} allowlist entry expired ${a.expires}`); }
  else console.log(`ok   ${f.severity} ${f.name}: ${f.id} allowlisted until ${a.expires}`);
}
console.log(fail ? `${fail} blocking advisories` : `no blocking advisories (${found.size} high/critical, all allowlisted)`);
process.exit(fail ? 1 : 0);
