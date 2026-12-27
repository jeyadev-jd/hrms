import re, json, glob, os
FE='/home/jeyadev/hrms/hrms-frontend/src/'
routes=json.load(open('routes.json'))
files={f:open(f).read() for f in glob.glob(FE+'**/*.ts*',recursive=True)}
# collect frontend call strings
calls=[]
for f,src in files.items():
    for m in re.finditer(r"[`'\"](/(?:auth|[a-z][a-z0-9-]*)[^`'\"\s]*)[`'\"]", src):
        s=m.group(1)
        if s.startswith(('/login','/reset','/change')) and 'auth' not in s: pass
        calls.append((os.path.relpath(f,FE),s))
def rx(path):
    p=path.replace('/api/v1','')
    p=re.sub(r':\w+', r'(?:\\$\\{[^}]+\\}|\\{\\w+\\}|[^/?]+)', p)
    return re.compile('^'+p+r'(?:\?.*|\$\{[^}]*\})?$')
hits=0
for r in routes:
    R=rx(r['path']); used=sorted({f for f,s in calls if R.match(s)})
    r['frontend']=used; hits+=bool(used)
json.dump(routes,open('routes.json','w'),indent=1)
print(hits,'of',len(routes),'used by frontend')
print([r['method']+' '+r['path'] for r in routes if not r['frontend']][:80])
