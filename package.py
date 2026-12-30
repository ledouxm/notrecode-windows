from pathlib import Path
import hashlib,zipfile,sys
def pack(root,dest):
 files=sorted(p for p in root.rglob('*') if p.is_file())
 with zipfile.ZipFile(dest,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
  for f in files:
   name=f.relative_to(root).as_posix()
   assert not f.is_symlink() and '.pem' not in name and not name.endswith('.log'),name
   z.write(f,name)
 with zipfile.ZipFile(dest) as z: assert z.testzip() is None
 print(dest,len(files),dest.stat().st_size)
 with dest.open('rb') as f: digest=hashlib.file_digest(f,'sha256').hexdigest()
 Path(str(dest)+'.sha256').write_text(f'{digest}  {dest.name}\n')
out=Path('release')
out.mkdir(exist_ok=True)
if sys.argv[1:] == ['update']:pack(Path('portable/versions/win02'),out/'Update.zip')
else:pack(Path('portable'),out/'Notrecode-Windows-x64.zip')
