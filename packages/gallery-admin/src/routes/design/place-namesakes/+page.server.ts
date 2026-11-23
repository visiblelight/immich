import { env } from '$env/dynamic/private';
import { readFile } from 'node:fs/promises';
import { error } from '@sveltejs/kit';
import { createPlaceResolver } from '../../../../../gallery-db/src/places.server';
import type { DisplayAlbum } from '@gallery/core';

type Source = Parameters<Awaited<ReturnType<typeof createPlaceResolver>>['resolve']>[0];
type Snapshot = {
  labels: Parameters<typeof createPlaceResolver>[0];
  sources: (Source & { filename: string; before: { id: string; name: string }[] })[];
  catalog: { site: { name: string; tagline: string }; albums: DisplayAlbum[]; active: DisplayAlbum };
};
export async function load({ url }: { url: URL }) {
  if (env.GALLERY_DESIGN_PREVIEW !== '1' || !env.GALLERY_PLACE_PREVIEW_FILE) error(404, '页面不存在');
  const snapshot: Snapshot = JSON.parse(await readFile(env.GALLERY_PLACE_PREVIEW_FILE, 'utf8'));
  const resolver = await createPlaceResolver(snapshot.labels);
  const before = url.searchParams.get('mode') === 'before';
  const active = snapshot.catalog.active;
  const sources = snapshot.sources.filter(s => s.album_id === active.id);
  const rows = sources.map(s => ({
    id: s.photo_id!, filename: s.filename,
    before: s.before.map(p => p.name).join(' › '),
    after: resolver.resolve(s).map(p => p.name).join(' › '),
  }));
  active.photos = active.photos.map(photo => {
    const source = sources.find(s => s.photo_id === photo.id);
    return { ...photo,
      places: !before && source ? resolver.resolve(source) : photo.places,
      src: new URL(photo.src, 'https://vision.ke').href,
      thumbnail: new URL(photo.thumbnail, 'https://vision.ke').href,
    };
  });
  return { site: snapshot.catalog.site, active, rows, before, photo: url.searchParams.get('photo') };
}
