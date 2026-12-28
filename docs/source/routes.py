import re, json, glob, os
from pathlib import Path
_BE=os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),'hrms-backend')
B=os.path.join(_BE,'src','modules')+os.sep
out=[]
def obj_keys(src, name):
    m=re.search(r'const '+re.escape(name)+r'\s*=\s*(.*?)(?:;\n|\n\n)', src, re.S)
    if not m: return None
    t=m.group(1)
    i=t.find('z.object(')
    if i<0:
        j=re.match(r'(\w+)\.', t.strip())
        if j and j.group(1)!=name and j.group(1)!='z':
            k=obj_keys(src,j.group(1))
            return k
        return None
    i=t.find('{',i); d=0; keys=[]; cur=''; depth=0; tok=''
    s=t[i+1:]
    level=0; buf=''
    for ch in s:
        if ch in '({[': level+=1
        elif ch in ')}]':
            if level==0: break
            level-=1
        if level==0 and ch==',':
            buf+=','
        buf+=ch if not(level==0 and ch==',') else ''
    for part in re.split(r',(?![^(){}\[\]]*[)}\]])', buf):
        pass
    for m2 in re.finditer(r'(?:^|[,{\s])(\w+)\s*:', t[i:i+4000]):
        pass
    # simple: top-level keys only
    level=0; keys=[]; tokstart=True; word=''
    j=0
    while j<len(s):
        ch=s[j]
        if ch in '([{': level+=1
        elif ch in ')]}':
            if level==0: break
            level-=1
        elif level==0:
            m3=re.match(r'\s*(\w+)\s*:', s[j:])
            if (j==0 or s[j-1] in ',{\n ') and m3 and (j==0 or re.match(r'[\s,]', s[j-1])):
                keys.append((m3.group(1), s[j+m3.end():j+m3.end()+60]))
                j+=m3.end(); continue
        j+=1
    seen=[];res=[]
    for k,rest in keys:
        if k in seen: continue
        seen.append(k)
        opt=('.optional()' in rest) or ('.default(' in rest) or rest.strip().startswith('opt')
        typ='text'
        r=rest.strip()
        if r.startswith(('z.number','z.coerce.number','money','amount')): typ='number'
        elif r.startswith('z.boolean'): typ='yes/no'
        elif r.startswith('z.enum'): 
            e=re.match(r"z\.enum\(\[([^\]]*)\]",r); typ='one of '+(e.group(1).replace("'",'') if e else '…')
        elif r.startswith(('ymd','z.string().date','date')): typ='date'
        elif r.startswith('z.array'): typ='list'
        elif r.startswith('z.object'): typ='object'
        elif 'uuid' in r[:30] or r.startswith(('uuid','idStr')): typ='id'
        res.append({'name':k,'type':typ[:60],'optional':opt})
    return res
for f in sorted(glob.glob(B+'*/*.routes.ts')):
    route_file = Path(f)
    src = route_file.read_text(encoding='utf-8')
    mod = route_file.parent.name
    prefix='/auth' if mod=='auth' else ''
    starts=[m for m in re.finditer(r"\w+Router\.(get|post|put|patch|delete)\(\s*'([^']+)'", src)]
    for n,m in enumerate(starts):
        end=starts[n+1].start() if n+1<len(starts) else len(src)
        body=src[m.start():end]
        head=body[:body.find('async')] if 'async' in body else body[:200]
        perms=re.findall(r"'([a-z_]+:[a-z_]+)'", head)
        req=None
        bm=re.search(r'parse\((\w+(?:\.partial\(\))?)[^,]*,\s*req\.body', body)
        qm=re.search(r'parse\((\w+)[^,]*,\s*req\.query', body)
        inl=re.search(r'parse\((z\.object\(.*?\)(?:\.strict\(\))?),\s*req\.body', body, re.S)
        fields=[]
        if bm:
            nm=bm.group(1).split('.')[0]
            fields=obj_keys(src,nm) or [{'name':nm,'type':'schema','optional':False}]
            if 'partial' in bm.group(0) or 'partial()' in body[:600]:
                for fx in fields: fx['optional']=True
        elif inl:
            tmp='const __x = '+inl.group(1)+';\n'
            fields=obj_keys(tmp,'__x') or []
        q=[]
        if qm and qm.group(1) not in ('idParam',):
            q=obj_keys(src,qm.group(1)) or []
            if qm.group(1)=='pageQuery': q=[{'name':'cursor','type':'text','optional':True},{'name':'limit','type':'number','optional':True}]
        rj=re.search(r'res(?:\.status\((\d+)\))?\.(json|send|end|type|setHeader|download)\(?([^\n]{0,90})', body)
        status=rj.group(1) if rj and rj.group(1) else ('204' if rj and rj.group(2)=='end' else '200')
        resp=''
        if rj:
            r=rj.group(3)
            if rj.group(2)!='json': resp='file / download'
            elif r.startswith('{ items') or 'pageResult' in r: resp='list: { items[], nextCursor? }' if 'pageResult' in r or 'nextCursor' in body[:2000] else 'list: { items[] }'
            elif r.startswith('{ ok') : resp='{ ok: true }'
            else:
                dto=re.match(r'(\w+)\(', r)
                resp=('object ('+dto.group(1)+')') if dto else ('object '+r[:40].strip().rstrip(');'))
        if 'pipe(' in body or "setHeader('Content-Disposition'" in body or 'sendFile' in body or '.end(buf' in body or 'res.send(buf' in body: resp='file / download' if not resp.startswith('list') else resp
        out.append({'module':mod,'method':m.group(1).upper(),'path':'/api/v1'+prefix+m.group(2),'perms':perms,
          'idem':'idempotent' in head,'auth': not (mod=='auth' and 'authenticate' not in head) ,'body':fields,'query':q,'status':status,'resp':resp,
          'file':route_file.relative_to(_BE).as_posix()})
routes_json = Path(os.environ.get('ROUTES_JSON', str(Path(__file__).with_name('routes.json'))))
routes_json.write_text(json.dumps(out, indent=1), encoding='utf-8')
print(len(out)); import collections; print(collections.Counter(o['module'] for o in out))
print(sum(1 for o in out if o['method'] in('POST','PATCH','PUT') and not o['body']),'writes w/o body parsed')
for o in out[:3]+[x for x in out if x['module']=='leave'][:4]: print(o)
