import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HoverContent } from '$lib/components/code-editor/code-editor-binding';
import type { LanguageLocation, NavigationAnswer } from './typescript-queries';
import { isInsideRoot, relativeToRoot } from './typescript-service';

export type LspPosition = { line: number; character: number };

export type LspRange = { start: LspPosition; end: LspPosition };

export type PythonSpan = { file: string; range: LspRange };

export type PythonLanguageSource = {
	definition(file: string, content: string, position: LspPosition): Promise<unknown>;
	references(file: string, content: string, position: LspPosition): Promise<unknown>;
	hover(file: string, content: string, position: LspPosition): Promise<unknown>;
	textOf(file: string): string | null;
};

const usageLimit = 500;
const lineTextLimit = 300;
const valuePreviewLimit = 300;
const identifierCharacter = /[\p{L}\p{N}_]/u;
const lineBreak = /\r\n|\r|\n/;

const clip = (text: string, limit: number): string =>
	text.length > limit ? `${text.slice(0, limit)}…` : text;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

export const pathKey = (file: string): string =>
	process.platform === 'win32' ? resolve(file).toLowerCase() : resolve(file);

export const positionAt = (text: string, offset: number): LspPosition => {
	let line = 0;
	let lineStart = 0;
	for (let index = 0; index < offset; index++) {
		const code = text.charCodeAt(index);
		if (code === 10 || (code === 13 && text.charCodeAt(index + 1) !== 10)) {
			line++;
			lineStart = index + 1;
		}
	}
	return { line, character: offset - lineStart };
};

export const lineTextAt = (text: string, line: number): string => text.split(lineBreak)[line] ?? '';

const comparePositions = (first: LspPosition, second: LspPosition): number =>
	first.line - second.line || first.character - second.character;

export const rangeContains = (range: LspRange, position: LspPosition): boolean =>
	comparePositions(range.start, position) <= 0 && comparePositions(position, range.end) <= 0;

export const wordAt = (text: string, offset: number): string => {
	let start = offset;
	let end = offset;
	while (start > 0 && identifierCharacter.test(text[start - 1])) {
		start--;
	}
	while (end < text.length && identifierCharacter.test(text[end])) {
		end++;
	}
	return text.slice(start, end);
};

const isRange = (value: unknown): value is LspRange =>
	isObject(value) && isObject(value.start) && isObject(value.end);

const fileOfUri = (uri: unknown): string | null => {
	if (typeof uri !== 'string' || !uri.startsWith('file:')) {
		return null;
	}
	try {
		return fileURLToPath(uri);
	} catch {
		return null;
	}
};

const spanOf = (entry: unknown): PythonSpan | null => {
	if (!isObject(entry)) {
		return null;
	}
	const isLink = 'targetUri' in entry;
	const file = fileOfUri(isLink ? entry.targetUri : entry.uri);
	const range = isLink ? (entry.targetSelectionRange ?? entry.targetRange) : entry.range;
	return file && isRange(range) ? { file, range } : null;
};

export const spansOf = (result: unknown): PythonSpan[] =>
	(Array.isArray(result) ? result : result ? [result] : [])
		.map(spanOf)
		.filter((span): span is PythonSpan => span !== null);

const spanIdentity = (span: PythonSpan): string =>
	`${pathKey(span.file)}:${span.range.start.line}:${span.range.start.character}`;

const uniqueSpans = (spans: readonly PythonSpan[]): PythonSpan[] => {
	const seen = new Set<string>();
	return spans.filter((span) => {
		const identity = spanIdentity(span);
		if (seen.has(identity)) {
			return false;
		}
		seen.add(identity);
		return true;
	});
};

const markedText = (entry: unknown): string => {
	if (typeof entry === 'string') {
		return entry;
	}
	if (isObject(entry) && typeof entry.value === 'string') {
		return typeof entry.language === 'string'
			? `\`\`\`${entry.language}\n${entry.value}\n\`\`\``
			: entry.value;
	}
	return '';
};

export const hoverMarkdown = (hover: unknown): string => {
	const contents = isObject(hover) ? hover.contents : null;
	const parts = Array.isArray(contents) ? contents.map(markedText) : [markedText(contents)];
	return parts.filter(Boolean).join('\n---\n').trim();
};

const markdownEscape = /\\([\\`*_{}[\]()#+\-.!<>|~])/g;

export const splitHover = (markdown: string): { signature: string; documentation: string } => {
	const trimmed = markdown.trim();
	const fence = /^```[\w-]*\r?\n([\s\S]*?)\r?\n```/.exec(trimmed);
	if (!fence) {
		const [first = '', ...rest] = trimmed.split(lineBreak);
		return { signature: first.trim(), documentation: rest.join('\n').trim() };
	}
	const documentation = trimmed
		.slice(fence[0].length)
		.replace(/^\s*(?:-{3,}|\*{3,})\s*/, '')
		.replace(markdownEscape, '$1')
		.trim();
	return { signature: fence[1].trim(), documentation };
};

const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const assignedValue = (lineText: string, name: string): string | null => {
	if (!name) {
		return null;
	}
	const assignment = new RegExp(`^\\s*${escapeForRegExp(name)}\\s*(?::[^=]*)?=(?!=)\\s*(.+?)\\s*$`);
	const value = assignment.exec(lineText)?.[1];
	if (!value || /[([{\\]$/.test(value)) {
		return null;
	}
	return clip(value, valuePreviewLimit);
};

const textReader = (source: PythonLanguageSource) => {
	const cache = new Map<string, string>();
	return (file: string): string => {
		const key = pathKey(file);
		const cached = cache.get(key);
		if (cached !== undefined) {
			return cached;
		}
		let text = source.textOf(file);
		if (text === null) {
			try {
				text = readFileSync(file, 'utf8');
			} catch {
				text = '';
			}
		}
		cache.set(key, text);
		return text;
	};
};

const locationOf = (
	root: string,
	span: PythonSpan,
	read: (file: string) => string
): LanguageLocation => ({
	path: relativeToRoot(root, span.file),
	insideRoot: isInsideRoot(root, span.file),
	line: span.range.start.line + 1,
	column: span.range.start.character + 1,
	endLine: span.range.end.line + 1,
	endColumn: span.range.end.character + 1,
	lineText: clip(lineTextAt(read(span.file), span.range.start.line), lineTextLimit)
});

const byPosition = (first: LanguageLocation, second: LanguageLocation): number =>
	first.path.localeCompare(second.path) || first.line - second.line || first.column - second.column;

const isAtCursor = (span: PythonSpan, currentKey: string, position: LspPosition): boolean =>
	pathKey(span.file) === currentKey && rangeContains(span.range, position);

export const navigatePython = async (
	source: PythonLanguageSource,
	root: string,
	file: string,
	content: string,
	offset: number
): Promise<NavigationAnswer> => {
	const position = positionAt(content, offset);
	const symbol = wordAt(content, offset);
	const currentKey = pathKey(file);
	const read = textReader(source);
	const definitions = uniqueSpans(spansOf(await source.definition(file, content, position)));
	if (definitions.length === 0) {
		return { symbol, target: 'none', locations: [], truncated: false };
	}
	if (definitions.some((span) => isAtCursor(span, currentKey, position))) {
		const usages = uniqueSpans(spansOf(await source.references(file, content, position))).filter(
			(span) => !isAtCursor(span, currentKey, position)
		);
		return {
			symbol,
			target: 'usages',
			locations: usages
				.slice(0, usageLimit)
				.map((span) => locationOf(root, span, read))
				.sort(byPosition),
			truncated: usages.length > usageLimit
		};
	}
	return {
		symbol,
		target: definitions.length === 1 ? 'definition' : 'definitions',
		locations: definitions.map((span) => locationOf(root, span, read)),
		truncated: false
	};
};

const constantValueAt = async (
	source: PythonLanguageSource,
	file: string,
	content: string,
	position: LspPosition,
	name: string
): Promise<string | null> => {
	const [definition] = spansOf(await source.definition(file, content, position));
	if (!definition) {
		return null;
	}
	const text = textReader(source)(definition.file);
	return assignedValue(lineTextAt(text, definition.range.start.line), name);
};

export const hoverPython = async (
	source: PythonLanguageSource,
	file: string,
	content: string,
	offset: number
): Promise<HoverContent | null> => {
	const position = positionAt(content, offset);
	const markdown = hoverMarkdown(await source.hover(file, content, position));
	if (!markdown) {
		return null;
	}
	const { signature, documentation } = splitHover(markdown);
	return {
		signature,
		documentation,
		valuePreview: signature.startsWith('(constant)')
			? await constantValueAt(source, file, content, position, wordAt(content, offset))
			: null
	};
};
