import type { RequestHandler } from './$types';
import { readJsonBody, requireJsonRequest, route } from '$lib/server/http';
import { openLocation } from '$lib/server/ide-files';
import { resolveProjectRoot } from '$lib/server/projects';

type LocationBody = { projectId?: unknown; path?: unknown };

const stringField = (value: unknown): string => (typeof value === 'string' ? value : '');

export const POST: RequestHandler = ({ request }) =>
	route(async () => {
		requireJsonRequest(request, 'opening a location in the file manager');
		const body = await readJsonBody<LocationBody>(request);
		const root = await resolveProjectRoot(stringField(body.projectId));
		return openLocation({ root, path: stringField(body.path) });
	});
