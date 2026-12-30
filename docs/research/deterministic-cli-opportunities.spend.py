import os,json,glob,collections,sys,re
root=os.path.expanduser('~/.claude/projects')
pats=['*ensemble-worker-*','*ensemble-review-worker-*','*ensemble-factory','*ensemble-release*']
res={}
for p in pats:
  for d in glob.glob(f'{root}/{p}'):
    t=collections.Counter(); tools=collections.Counter(); skills=collections.Counter(); sess=0; bashhead=collections.Counter()
    for f in glob.glob(d+'/*.jsonl'):
        sess+=1; seen=set()
        for line in open(f,errors='ignore'):
            try:o=json.loads(line)
            except: continue
            m=o.get('message')
            if not isinstance(m,dict): continue
            mid=m.get('id')
            u=m.get('usage')
            if u and mid not in seen:
                seen.add(mid)
                for k in('input_tokens','output_tokens','cache_read_input_tokens','cache_creation_input_tokens'):t[k]+=u.get(k,0)
            c=m.get('content')
            if isinstance(c,list):
                for b in c:
                    if isinstance(b,dict) and b.get('type')=='tool_use':
                        tools[b.get('name')]+=1
                        i=b.get('input') or {}
                        if b.get('name')=='Skill': skills[i.get('skill')]+=1
                        if b.get('name')=='Bash':
                            cmd=(i.get('command') or '').strip().split('\n')[0]
                            mm=re.match(r'(?:cd [^;&]+[;&]+\s*)?([\w./-]+)(?:\s+([\w:-]+))?',cmd)
                            if mm: bashhead[(mm.group(1).split('/')[-1]+' '+(mm.group(2) or '')).strip()]+=1
    res[os.path.basename(d)]={'sessions':sess,'tokens':dict(t),'tools':tools.most_common(8),'skills':skills.most_common(8),'bash':bashhead.most_common(15)}
json.dump(res,open(sys.argv[1],'w'),indent=1)
