from pathlib import Path
import hashlib,json
text=[]
seen=set()
for package in sorted(Path('source/node_modules/.pnpm').glob('*/node_modules/**/package.json')):
 if package.is_symlink() or package.parent.is_symlink(): continue
 for license in sorted(package.parent.glob('LICEN[CS]E*')):
  if not license.is_file() or license.suffix.lower() not in ('','.txt','.md'):continue
  content=license.read_text(errors='replace')
  digest=hashlib.sha256(content.encode()).hexdigest()
  if digest in seen:continue
  seen.add(digest)
  data=json.loads(package.read_bytes())
  text.append(data.get('name','')+' '+data.get('version','')+'\n'+content)
Path('notices/Dependencies.txt').write_text('\n\n'.join(text))
