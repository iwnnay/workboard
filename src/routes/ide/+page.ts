import type { PageLoad } from './$types';

export const load: PageLoad = ({ url, data }) => {
	const requestedLine = Number(url.searchParams.get('line'));
	return {
		...data,
		requestedProjectId: url.searchParams.get('projectId') ?? '',
		initialPath: url.searchParams.get('path'),
		initialLine: Number.isInteger(requestedLine) && requestedLine > 0 ? requestedLine : null
	};
};
