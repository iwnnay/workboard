<script lang="ts">
	import { isExternalHref, renderMarkdown, resolveLinkedPath } from './markdown-render';

	let {
		source,
		path,
		onOpenFile
	}: {
		source: string;
		path: string;
		onOpenFile: (path: string) => void;
	} = $props();

	const html = $derived(renderMarkdown(source));

	const followLink = (event: MouseEvent) => {
		const anchor = (event.target as HTMLElement).closest('a');
		const href = anchor?.getAttribute('href') ?? '';
		const external = isExternalHref(href);
		const linkedPath =
			href && !external && !href.startsWith('#') ? resolveLinkedPath(path, href) : null;
		if (!anchor) {
			return;
		}
		event.preventDefault();
		if (external) {
			window.open(href, '_blank', 'noopener,noreferrer');
		} else if (linkedPath) {
			onOpenFile(linkedPath);
		}
	};
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article class="markdown-preview" aria-label="Markdown preview of {path}" onclick={followLink}>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html html}
</article>

<style>
	.markdown-preview {
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: auto;
		padding: 1.25rem 1.75rem 3rem;
		background: var(--bg-2);
		color: var(--text);
		font-size: 0.9rem;
		line-height: 1.6;
		user-select: text;
	}

	.markdown-preview :global(h1),
	.markdown-preview :global(h2),
	.markdown-preview :global(h3),
	.markdown-preview :global(h4),
	.markdown-preview :global(h5),
	.markdown-preview :global(h6) {
		margin: 1.4em 0 0.5em;
		line-height: 1.25;
		color: var(--text);
		font-weight: 600;
	}

	.markdown-preview :global(h1) {
		font-size: 1.75em;
		padding-bottom: 0.3em;
		border-bottom: 1px solid var(--border);
	}

	.markdown-preview :global(h2) {
		font-size: 1.4em;
		padding-bottom: 0.25em;
		border-bottom: 1px solid var(--border-2);
	}

	.markdown-preview :global(h3) {
		font-size: 1.2em;
	}

	.markdown-preview :global(h4) {
		font-size: 1.05em;
	}

	.markdown-preview :global(h5),
	.markdown-preview :global(h6) {
		font-size: 0.95em;
		color: var(--text-dim);
	}

	.markdown-preview :global(:first-child) {
		margin-top: 0;
	}

	.markdown-preview :global(p),
	.markdown-preview :global(ul),
	.markdown-preview :global(ol),
	.markdown-preview :global(blockquote),
	.markdown-preview :global(pre),
	.markdown-preview :global(table) {
		margin: 0 0 1em;
	}

	.markdown-preview :global(ul),
	.markdown-preview :global(ol) {
		padding-left: 1.75em;
	}

	.markdown-preview :global(ul) {
		list-style: disc;
	}

	.markdown-preview :global(ol) {
		list-style: decimal;
	}

	.markdown-preview :global(li + li) {
		margin-top: 0.2em;
	}

	.markdown-preview :global(a) {
		color: var(--accent);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}

	.markdown-preview :global(strong) {
		font-weight: 600;
	}

	.markdown-preview :global(em) {
		font-style: italic;
	}

	.markdown-preview :global(blockquote) {
		padding: 0.1em 1em;
		border-left: 3px solid var(--accent-muted);
		color: var(--text-dim);
	}

	.markdown-preview :global(hr) {
		margin: 1.5em 0;
		border: none;
		border-top: 1px solid var(--border);
	}

	.markdown-preview :global(code) {
		padding: 0.1em 0.35em;
		border-radius: 4px;
		background: var(--surface-2);
		font-family: 'Courier New', monospace;
		font-size: 0.88em;
	}

	.markdown-preview :global(pre) {
		padding: 0.75rem 1rem;
		border: 1px solid var(--border-2);
		border-radius: 6px;
		background: var(--surface);
		overflow-x: auto;
		line-height: 1.45;
	}

	.markdown-preview :global(pre code) {
		padding: 0;
		background: none;
		font-size: 0.82rem;
	}

	.markdown-preview :global(table) {
		border-collapse: collapse;
		display: block;
		overflow-x: auto;
	}

	.markdown-preview :global(th),
	.markdown-preview :global(td) {
		padding: 0.35em 0.75em;
		border: 1px solid var(--border);
	}

	.markdown-preview :global(th) {
		background: var(--surface);
		font-weight: 600;
	}

	.markdown-preview :global(img) {
		max-width: 100%;
	}

	.markdown-preview :global(.hljs-keyword),
	.markdown-preview :global(.hljs-selector-tag) {
		color: var(--syntax-keyword);
	}

	.markdown-preview :global(.hljs-built_in) {
		color: var(--syntax-builtin);
	}

	.markdown-preview :global(.hljs-string),
	.markdown-preview :global(.hljs-template-string),
	.markdown-preview :global(.hljs-addition) {
		color: var(--syntax-string);
	}

	.markdown-preview :global(.hljs-number),
	.markdown-preview :global(.hljs-literal),
	.markdown-preview :global(.hljs-regexp) {
		color: var(--syntax-number);
	}

	.markdown-preview :global(.hljs-title),
	.markdown-preview :global(.hljs-function) {
		color: var(--syntax-function);
	}

	.markdown-preview :global(.hljs-type),
	.markdown-preview :global(.hljs-class) {
		color: var(--syntax-type);
	}

	.markdown-preview :global(.hljs-attr),
	.markdown-preview :global(.hljs-property) {
		color: var(--syntax-property);
	}

	.markdown-preview :global(.hljs-tag),
	.markdown-preview :global(.hljs-name) {
		color: var(--syntax-tag);
	}

	.markdown-preview :global(.hljs-symbol),
	.markdown-preview :global(.hljs-variable) {
		color: var(--syntax-symbol);
	}

	.markdown-preview :global(.hljs-comment),
	.markdown-preview :global(.hljs-quote) {
		color: var(--text-ghost);
		font-style: italic;
	}

	.markdown-preview :global(.hljs-deletion) {
		color: var(--git-deleted);
	}
</style>
