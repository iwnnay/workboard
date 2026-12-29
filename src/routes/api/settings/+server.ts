import type { RequestHandler } from './$types';
import { readJsonBody, requireJsonRequest, route } from '$lib/server/http';
import { readAppSettings, saveAppSettings } from '$lib/server/appSettings';

export const GET: RequestHandler = () => route(() => readAppSettings());

export const PUT: RequestHandler = ({ request }) =>
	route(async () => {
		requireJsonRequest(request, 'saving app settings');
		return saveAppSettings(await readJsonBody(request));
	});
