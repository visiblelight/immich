import {env} from '$env/dynamic/private';
import {readFile} from 'node:fs/promises';
import {error} from '@sveltejs/kit';
import {createPlaceResolver} from '../../../../../gallery-db/src/places.server';
import {resolveLensEvidence} from '../../../../../gallery-core/src/camera-metadata';
import type {CaptureEvidence} from '../../../../../gallery-core/src/capture-evidence';
import type {DisplayAlbum} from '@gallery/core';
type Source=Parameters<Awaited<ReturnType<typeof createPlaceResolver>>['resolve']>[0]&{photo_id:string;album_id:string};
export async function load({url}:{url:URL}){
 if(env.GALLERY_DESIGN_PREVIEW!=='1'||!env.GALLERY_METADATA_PREVIEW_FILE)error(404,'页面不存在');
 const snapshot=JSON.parse(await readFile(env.GALLERY_METADATA_PREVIEW_FILE,'utf8')) as {
   catalog:{site:{name:string;tagline:string};active:DisplayAlbum};sources:Source[];source:Source;
   capture:{filename:string;model:string;lens_model:string;evidence:CaptureEvidence};
   lens:{sourceModel:string;explicitModels:string[]};
 };
 const resolver=await createPlaceResolver();
 const active=snapshot.catalog.active;
 active.photos=active.photos.map(photo=>{
   const source=snapshot.sources.find(s=>s.photo_id===photo.id&&s.album_id===active.id);
   return {...photo,places:source?resolver.resolve(source):photo.places,src:new URL(photo.src,'https://vision.ke').href,thumbnail:new URL(photo.thumbnail,'https://vision.ke').href};
 });
 return {site:snapshot.catalog.site,active,target:snapshot.source.photo_id,photo:url.searchParams.get('photo')??snapshot.source.photo_id,
   filename:snapshot.capture.filename,model:snapshot.capture.model,evidence:snapshot.capture.evidence,lens:resolveLensEvidence(snapshot.lens),
   beforeLens:snapshot.capture.lens_model,afterPlace:resolver.resolve(snapshot.source).map(p=>p.name).join(' › ')};
}
