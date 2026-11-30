"""Build offline city/county polygons from a pinned AreaCity release, never from photo coordinates.
Usage: python3 packages/gallery-db/scripts/prepare-china-divisions.py /path/to/ok_geo.csv
"""
import csv,gzip,hashlib,json,sys
from pathlib import Path
csv.field_size_limit(sys.maxsize)
source=Path(sys.argv[1]).read_bytes()
expected='ac2641b1cb137d099779f49b21b965919591af9d82a29a911f6270530fef8ed7'
assert hashlib.sha256(source).hexdigest()==expected,'Boundary input changed: review version before rebuilding'
province_codes=dict(zip('11 12 13 14 15 21 22 23 31 32 33 34 35 36 37 41 42 43 44 45 46 50 51 52 53 54 61 62 63 64 65'.split(),'BJ TJ HE SX NM LN JL HL SH JS ZJ AH FJ JX SD HA HB HN GD GX HI CQ SC GZ YN XZ SN GS QH NX XJ'.split()))
rows={r['id']:r for r in csv.DictReader(source.decode('utf-8-sig').splitlines())}
# Douglas-Peucker, max perpendicular error ~11m. Lookup rejects a 30m edge neighborhood.
def simplify(p,tol=0.0001):
 if len(p)<5:return p
 keep={0,len(p)-1};work=[(0,len(p)-1)]
 while work:
  a,b=work.pop();x,y=p[a];dx=p[b][0]-x;dy=p[b][1]-y;den=dx*dx+dy*dy
  best=-1;index=a
  for i in range(a+1,b):
   t=max(0,min(1,((p[i][0]-x)*dx+(p[i][1]-y)*dy)/den)) if den else 0
   d=(p[i][0]-x-t*dx)**2+(p[i][1]-y-t*dy)**2
   if d>best:best,index=d,i
  if best>tol*tol:keep.add(index);work.extend([(a,index),(index,b)])
 result=[p[i] for i in sorted(keep)]
 return result if len(result)>=4 else p
regions={};places={};province_regions={}
for r in rows.values():
 if r['deep']!='2' or r['polygon']=='EMPTY':continue
 city=rows[r['pid']];prov=rows[city['pid']]
 if prov['id'] not in province_codes:continue
 parent='region:CN-'+province_codes[prov['id']]
 # The upstream pads province-direct counties into its city level; retain their actual county code/kind.
 citykind='district' if len(city['id'])==6 else 'city'
 cityid=citykind+':CN-'+city['id']
 if city['name']!=prov['name']:
  places[cityid]={'id':cityid,'name':city['name'],'kind':citykind,'country':'CN','parent':parent,'administrativeCode':city['id']};parent=cityid
 rid='district:CN-'+r['id']
 if r['name']==city['name']:rid=parent
 else:places[rid]={'id':rid,'name':r['name'],'kind':'district','country':'CN','parent':parent,'administrativeCode':r['id']}
 polys=[]
 for poly in r['polygon'].split(';'):
  rings=[]
  for ring in poly.split('~'):
   points=[[float(x) for x in pair.split()] for pair in ring.split(',')]
   if points[-1]!=points[0]:points.append(points[0])
   rings.append(simplify(points))
  polys.append(rings)
 regions.setdefault(rid,[]).extend(polys)
 province_regions.setdefault(province_codes[prov['id']],{}).setdefault(rid,[]).extend(polys)
out=Path(__file__).resolve().parents[1]/'data/china-divisions'
out.mkdir(exist_ok=True)
manifest={}
for code,geometry in sorted(province_regions.items()):
 data=gzip.compress(json.dumps({'version':'AreaCity-2025.251231.260403','regions':geometry},ensure_ascii=False,separators=(',',':')).encode(),mtime=0)
 (out/(code+'.json.gz')).write_bytes(data)
 manifest[code]=hashlib.sha256(data).hexdigest()
metadata={'version':'AreaCity-2025.251231.260403','coordinateSystem':'GCJ-02','sourceSha256':expected,'places':list(places.values()),'sha256':manifest}
(out/'index.json').write_text(json.dumps(metadata,ensure_ascii=False,separators=(',',':'))+'\n')
print(len(places),'places;',len(regions),'polygons;',len(manifest),'province partitions')
