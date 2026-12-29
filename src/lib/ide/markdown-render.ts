import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js/lib/common';

const escapeHtml = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const highlightCode = (code: string, language: string): string => {
	try {
		return language && hljs.getLanguage(language)
			? hljs.highlight(code, { language, ignoreIllegals: true }).value
			: escapeHtml(code);
	} catch {
		return escapeHtml(code);
	}
};

const renderer = new MarkdownIt({
	html: false,
	linkify: true,
	typographer: false,
	highlight: (code, language) =>
		`<pre class="hljs"><code>${highlightCode(code, language.trim().toLowerCase())}</code></pre>`
});

export const markdownExtensions: readonly string[] = ['.md', '.markdown'];

export const isMarkdownPath = (path: string): boolean =>
	markdownExtensions.some((extension) => path.toLowerCase().endsWith(extension));

export const renderMarkdown = (source: string): string => renderer.render(source);

export const isExternalHref = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href);

const decodedOrRaw = (text: string): string => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};

export const resolveLinkedPath = (fromPath: string, href: string): string | null => {
	const target = decodedOrRaw(href.split('#')[0].split('?')[0]);
	const baseSegments = target.startsWith('/') ? [] : fromPath.split('/').slice(0, -1);
	const resolved: string[] = [...baseSegments];
	if (!target) {
		return null;
	}
	for (const segment of target.split('/')) {
		if (segment === '' || segment === '.') {
			continue;
		}
		if (segment === '..') {
			if (resolved.length === 0) {
				return null;
			}
			resolved.pop();
			continue;
		}
		resolved.push(segment);
	}
	return resolved.length > 0 ? resolved.join('/') : null;
};
