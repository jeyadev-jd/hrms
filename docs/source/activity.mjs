// Draws the HRMS activity diagram (UML style) with Graphviz (wasm) -> activity.svg
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(new URL('./node/', import.meta.url));
const { Graphviz } = require('@hpcc-js/wasm-graphviz');

const A = (id, l) => `${id} [label="${l}"];`;               // action
const D = (id, l = '') => `${id} [shape=diamond, style=filled, fillcolor="#F6A93B", color="#F6A93B", label="${l}", fontcolor="#3b2a00", fontsize=10, width=0.9, height=0.9, fixedsize=true];`;
const E = (id) => `${id} [shape=doublecircle, style=filled, fillcolor="#EF5A3C", color="#D93B1E", label="", width=0.32];`;
const BAR = (id) => `${id} [shape=box, style=filled, fillcolor="#2B302C", color="#2B302C", label="", height=0.07, width=18, fixedsize=true];`;
const L = (id, l) => `${id} [shape=plaintext, style="", label=<<B>${l}</B>>, fontcolor="#111412", fontsize=13, fontname="Arial"];`;
// Decision branches: Yes leaves the bottom, No leaves the right side, each through a small label node
// so the word sits on its own line. back=true marks a loop to an earlier step (enters from the right).
let LN = 0;
const BACK = new Set(['lock>signin', 'cok>code', 'e8>e6', 'm6>m2', 'h5>h3', 'p5>p2', 'p8>p6', 'a5>a3', 'wait>signin']);
const y = (a, b, l = '') => {
  const back = BACK.has(`${a}>${b}`);
  if (!l) return back ? `${a}:e -> ${b}:e [constraint=false];` : `${a} -> ${b};`;
  const n = `lb${LN++}`, port = l === 'Yes' ? 's' : 'e';
  return `${n} [shape=plaintext, style="", label="${l}", fontsize=10, fontcolor="${l === 'Yes' ? '#2f6b2c' : '#a12b2b'}", fontname="Arial Bold", width=0.3, height=0.18, margin=0];
    ${a}:${port} -> ${n} [arrowhead=none${l === 'Yes' ? ', weight=8' : ''}];
    ${back ? `{ rank=same; ${a}; ${n}; } ${n} -> ${b}:e [constraint=false];` : `${n} -> ${b}${l === 'Yes' ? ' [weight=8]' : ''};`}`;
};

const dot = `digraph HRMS {
graph [rankdir=TB, nodesep=0.45, ranksep=0.32, splines=ortho, bgcolor="transparent", fontname="Arial", forcelabels=true];
node [shape=box, style="rounded,filled", fillcolor="#7DBF78", color="#5FA85A", fontcolor="#111412", fontname="Arial", fontsize=11, margin="0.14,0.06", height=0.42];
edge [color="#7A847D", arrowsize=0.7, fontname="Arial", fontsize=10, fontcolor="#5B635E"];

start [shape=circle, style=filled, fillcolor="#EF5A3C", color="#EF5A3C", label="", width=0.42];
${A('open', 'Open portal')} ${A('signin', 'Sign in\\nemail + password')} ${D('ok', 'Valid?')}
${A('err', 'Show error\\ncount failure')} ${D('lock', '5 fails?')} ${A('wait', 'Locked\\n15 min')}
${D('mfa', '2-step\\nrole?')} ${A('code', 'Enter 6-digit\\ncode')} ${D('cok', 'Code ok?')}
${A('home', 'Dashboard\\nmenu by role')} ${BAR('fork')}
start -> open -> signin -> ok;
${y('ok', 'err', 'No')} err -> lock; ${y('lock', 'wait', 'Yes')} ${y('lock', 'signin', 'No')} ${y('wait', 'signin')}
${y('ok', 'mfa', 'Yes')} ${y('mfa', 'code', 'Yes')} code -> cok; ${y('cok', 'code', 'No')} ${y('cok', 'home', 'Yes')} ${y('mfa', 'home', 'No')}
home -> fork;

${L('l1', 'EMPLOYEE')} ${A('e1', 'Check in / out')} ${A('e2', 'Apply leave')} ${D('e3', 'Balance\\nenough?')}
${A('e4', 'Show balance\\nerror')} ${A('e5', 'Send for\\napproval')} ${A('e6', 'Submit claim\\n+ bill')} ${D('e7', 'Tax ID\\nvalid?')}
${A('e8', 'Fix GSTIN /\\nTRN')} ${A('e9', 'Claim queued\\nfor approval')} ${E('ee1')} ${E('ee2')}
fork -> l1 [arrowhead=none]; l1 -> e1 -> e2 -> e3; ${y('e3', 'e4', 'No')} e4 -> ee1; ${y('e3', 'e5', 'Yes')} e5 -> e6 -> e7;
${y('e7', 'e8', 'No')} ${y('e8', 'e6')} ${y('e7', 'e9', 'Yes')} e9 -> ee2;

${L('l2', 'MANAGER')} ${A('m1', 'Open approvals')} ${A('m2', 'Review request')} ${D('m3', 'Approve?')}
${A('m4', 'Reject\\nwith reason')} ${D('m5', 'Next\\nlevel?')} ${A('m6', 'Pass to next\\napprover')} ${A('m7', 'Book in ledger\\n+ audit')}
${A('m8', 'Email employee\\n(worker)')} ${E('me')}
fork -> l2 [arrowhead=none]; l2 -> m1 -> m2 -> m3; ${y('m3', 'm4', 'No')} m4 -> m8; ${y('m3', 'm5', 'Yes')}
${y('m5', 'm6', 'Yes')} ${y('m6', 'm2')} ${y('m5', 'm7', 'No')} m7 -> m8 -> me;

${L('l3', 'HR ADMIN')} ${A('h1', 'Add employee')} ${A('h2', 'Set salary\\nstructure')} ${A('h3', 'Upload\\ndocument')}
${D('h4', 'Type\\nallowed?')} ${A('h5', 'Reject\\nupload')} ${A('h6', 'Store file\\nsigned link')} ${A('h7', 'Review\\nanomalies')} ${E('he')}
fork -> l3 [arrowhead=none]; l3 -> h1 -> h2 -> h3 -> h4; ${y('h4', 'h5', 'No')} ${y('h5', 'h3')} ${y('h4', 'h6', 'Yes')} h6 -> h7 -> he;

${L('l4', 'PAYROLL')} ${A('p1', 'Create run\\nentity + month')} ${A('p2', 'Process\\nlock attendance')} ${A('p3', 'Pack calculators\\nPF ESI TDS / WPS')}
${D('p4', 'Changes\\nneeded?')} ${A('p5', 'Override\\nLOP days')} ${A('p6', 'Finalise')} ${D('p7', 'Same\\nofficer?')}
${A('p8', 'Blocked\\nmaker-checker')} ${A('p9', 'Lock run\\n+ payslips')} ${A('p10', 'Bank / PF /\\nWPS files')} ${A('p11', 'Mark paid')} ${E('pe')}
fork -> l4 [arrowhead=none]; l4 -> p1 -> p2 -> p3 -> p4; ${y('p4', 'p5', 'Yes')} ${y('p5', 'p2')} ${y('p4', 'p6', 'No')} p6 -> p7;
${y('p7', 'p8', 'Yes')} ${y('p8', 'p6')} ${y('p7', 'p9', 'No')} p9 -> p10 -> p11 -> pe;

${L('l5', 'SUPER ADMIN')} ${A('a1', 'Add legal entity')} ${A('a2', 'Pick country\\npack')} ${A('a3', 'Roles +\\nsettings')}
${D('a4', 'Valid\\nvalue?')} ${A('a5', 'Show\\nfield error')} ${A('a6', 'Save + audit\\nrow')} ${A('a7', 'Read audit log')} ${E('ae')}
fork -> l5 [arrowhead=none]; l5 -> a1 -> a2 -> a3 -> a4; ${y('a4', 'a5', 'No')} ${y('a5', 'a3')} ${y('a4', 'a6', 'Yes')} a6 -> a7 -> ae;
{ rank=same; l1; l2; l3; l4; l5; }
${['start open signin ok mfa home fork', 'l1 e1 e2 e3 e5 e6 e7 e9 ee2', 'l2 m1 m2 m3 m5 m7 m8 me', 'l3 h1 h2 h3 h4 h6 h7 he', 'l4 p1 p2 p3 p4 p6 p7 p9 p10 p11 pe', 'l5 a1 a2 a3 a4 a6 a7 ae']
  .map((g, k) => g.split(' ').map(n => `${n} [group=g${k}];`).join(' ')).join('\n')}
}`;
const gv = await Graphviz.load();
writeFileSync(new URL('./activity.svg', import.meta.url), gv.dot(dot, 'svg'));
console.log('activity.svg written');
