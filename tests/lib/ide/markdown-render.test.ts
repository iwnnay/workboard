import { describe, expect, it } from 'vitest';
import {
	isExternalHref,
	isMarkdownPath,
	renderMarkdown,
	resolveLinkedPath
} from '$lib/ide/markdown-render';

describe('isMarkdownPath', () => {
	it('recognises markdown extensions in any case', () => {
		expect(isMarkdownPath('docs/README.md')).toBe(true);
		expect(isMarkdownPath('notes.MARKDOWN')).toBe(true);
		expect(isMarkdownPath('src/md.ts')).toBe(false);
	});
});

describe('renderMarkdown', () => {
	it('renders headings, lists and fenced code', () => {
		const html = renderMarkdown('# Title\n\n- one\n\n```ts\nconst value = 1;\n```\n');
		expect(html).toContain('<h1>Title</h1>');
		expect(html).toContain('<li>one</li>');
		expect(html).toContain('<pre class="hljs">');
	});

	it('escapes raw html and drops script links', () => {
		const html = renderMarkdown('<script>alert(1)</script>\n\n[bad](javascript:alert(1))');
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('href="javascript:');
	});
});

describe('isExternalHref', () => {
	it('treats hrefs with a scheme as external', () => {
		expect(isExternalHref('https://example.com')).toBe(true);
		expect(isExternalHref('mailto:team@example.com')).toBe(true);
		expect(isExternalHref('../guide.md')).toBe(false);
	});
});

describe('resolveLinkedPath', () => {
	it('resolves relative links against the linking file folder', () => {
		expect(resolveLinkedPath('docs/guide/intro.md', '../api.md#setup')).toBe('docs/api.md');
		expect(resolveLinkedPath('docs/intro.md', './images/My%20Chart.png')).toBe(
			'docs/images/My Chart.png'
		);
	});

	it('resolves root-relative links from the project root', () => {
		expect(resolveLinkedPath('docs/intro.md', '/src/main.ts')).toBe('src/main.ts');
	});

	it('refuses links that climb above the project root', () => {
		expect(resolveLinkedPath('intro.md', '../outside.md')).toBeNull();
		expect(resolveLinkedPath('intro.md', '#heading')).toBeNull();
	});
});
