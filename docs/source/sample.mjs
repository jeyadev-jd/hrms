import { readFileSync, writeFileSync } from 'node:fs';
import { generateSync } from 'otplib';
const B='/home/jeyadev/hrms/hrms-backend/'; const API='http://127.0.0.1:4000/api/v1';
const PW=JSON.parse(readFileSync(B+'.demo-passwords.json','utf8')); const MFA=JSON.parse(readFileSync(B+'.demo-mfa.json','utf8'));
const post=async(p,b)=>{const r=await fetch(API+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return r.json();};
async function token(email){let l=await post('/auth/login',{email,password:PW[email]}); if(l.ticket){l=await post('/auth/mfa/verify',{ticket:l.ticket,code:generateSync({secret:MFA[email]})});} return l.accessToken;}
const shape=(v,d=0)=>{ if(v===null) return null; if(Array.isArray(v)) return v.length? [shape(v[0],d)] : []; if(typeof v==='object'){ if(d>2) return '{…}'; const o={}; for(const[k,x] of Object.entries(v).slice(0,14)) o[k]=shape(x,d+1); return o;} if(typeof v==='string'){ if(/^\d{4}-\d\d-\d\d(T|$)/.test(v)) return 'date'; if(/^[0-9a-f-]{36}$/.test(v)) return 'id'; return 'text';} return typeof v; };
const routes=JSON.parse(readFileSync('routes.json','utf8'));
const out={};
for (const who of ['admin@example.com','payroll@example.com']) {
  const t=await token(who);
  for (const r of routes) { if(r.method!=='GET'||r.path.includes(':')||out[r.path]) continue;
    const res=await fetch('http://127.0.0.1:4000'+r.path,{headers:{Authorization:'Bearer '+t}});
    const ct=res.headers.get('content-type')||''; if(res.status===200&&ct.includes('json')) out[r.path]=shape(await res.json()); else await res.arrayBuffer(); }
}
writeFileSync('samples.json',JSON.stringify(out,null,1)); console.log(Object.keys(out).length,'sampled');
