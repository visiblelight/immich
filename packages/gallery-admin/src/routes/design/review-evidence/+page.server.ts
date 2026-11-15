import {env} from '$env/dynamic/private';
import {readFile} from 'node:fs/promises';
import {error} from '@sveltejs/kit';
import type {ArticleImage,ArticleContent} from '@gallery/core';

type Preview = {
  rows: {filename:string;after:string;result:{localTakenAt:string|null;timeZone:string|null;reason:string}|null}[];
  places: {filename:string;after:string[]}[];
  article: ArticleContent & {images:Record<string,ArticleImage>;related:{title:string;href:string}[]};
  targetPhotoId:string;
};
export async function load({url}:{url:URL}) {
  if(env.GALLERY_DESIGN_PREVIEW!=='1'||!env.GALLERY_REVIEW_PREVIEW_FILE)error(404,'页面不存在');
  return {...JSON.parse(await readFile(env.GALLERY_REVIEW_PREVIEW_FILE,'utf8')) as Preview,articleView:url.searchParams.get('view')==='article'};
}
