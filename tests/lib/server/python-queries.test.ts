import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import {
	assignedValue,
	hoverMarkdown,
	hoverPython,
	lineTextAt,
	navigatePython,
	positionAt,
	rangeContains,
	splitHover,
	spansOf,
	wordAt,
	type LspRange,
	type PythonLanguageSource
} from '$lib/server/python-queries';

const root = join(tmpdir(), 'python-queries-root');
const mainFile = join(root, 'main.py');
const helperFile = join(root, 'helper.py');
const uri = (file: string): string => pathToFileURL(file).href;
const range = (line: number, start: number, end: number): LspRange => ({
	start: { line, character: start },
	end: { line, character: end }
});

const fakeSource = (answers: {
	definition?: unknown;
	references?: unknown;
	hover?: unknown;
	texts?: Record<string, string>;
}): PythonLanguageSource => ({
	definition: async () => answers.definition ?? null,
	references: async () => answers.references ?? null,
	hover: async () => answers.hover ?? null,
	textOf: (file) => answers.texts?.[file] ?? null
});

describe('positions', () => {
	it('converts offsets to zero-based lines and characters across line endings', () => {
		const text = 'ab\ncd\r\nef\rgh';
		expect(positionAt(text, 0)).toEqual({ line: 0, character: 0 });
		expect(positionAt(text, 4)).toEqual({ line: 1, character: 1 });
		expect(positionAt(text, 7)).toEqual({ line: 2, character: 0 });
		expect(positionAt(text, 11)).toEqual({ line: 3, character: 1 });
	});

	it('reads the text of a line whatever its line ending', () => {
		expect(lineTextAt('a\r\nb\nc', 1)).toBe('b');
		expect(lineTextAt('a', 5)).toBe('');
	});

	it('treats both ends of a range as inside it', () => {
		expect(rangeContains(range(2, 4, 8), { line: 2, character: 4 })).toBe(true);
		expect(rangeContains(range(2, 4, 8), { line: 2, character: 8 })).toBe(true);
		expect(rangeContains(range(2, 4, 8), { line: 2, character: 9 })).toBe(false);
		expect(rangeContains(range(2, 4, 8), { line: 1, character: 5 })).toBe(false);
	});

	it('finds the identifier under the cursor, including non-ASCII names', () => {
		expect(wordAt('total = área + 1', 9)).toBe('área');
		expect(wordAt('x = do_thing()', 6)).toBe('do_thing');
		expect(wordAt('a + b', 2)).toBe('');
	});
});

describe('spansOf', () => {
	it('accepts a single location, a list of locations and location links', () => {
		const location = { uri: uri(helperFile), range: range(0, 4, 10) };
		const link = {
			targetUri: uri(helperFile),
			targetRange: range(0, 0, 20),
			targetSelectionRange: range(0, 4, 10)
		};
		expect(spansOf(location)).toEqual([{ file: helperFile, range: range(0, 4, 10) }]);
		expect(spansOf([location, location])).toHaveLength(2);
		expect(spansOf([link])).toEqual([{ file: helperFile, range: range(0, 4, 10) }]);
		expect(spansOf(null)).toEqual([]);
	});

	it('skips locations that are not files on disk', () => {
		expect(spansOf([{ uri: 'untitled:Untitled-1', range: range(0, 0, 1) }])).toEqual([]);
	});
});

describe('hover text', () => {
	it('splits a Pyright hover into signature and documentation', () => {
		const markdown =
			'```python\n(function) def double(value: int) -> int\n```\n---\nDoubles the \\_value\\_.';
		expect(splitHover(markdown)).toEqual({
			signature: '(function) def double(value: int) -> int',
			documentation: 'Doubles the _value_.'
		});
	});

	it('uses the first line of plain text as the signature', () => {
		expect(splitHover('(variable) x: int\nmore')).toEqual({
			signature: '(variable) x: int',
			documentation: 'more'
		});
	});

	it('reads markup content, marked strings and lists of them', () => {
		expect(hoverMarkdown({ contents: { kind: 'markdown', value: 'text' } })).toBe('text');
		expect(hoverMarkdown({ contents: { language: 'python', value: 'x: int' } })).toBe(
			'```python\nx: int\n```'
		);
		expect(hoverMarkdown({ contents: ['a', 'b'] })).toBe('a\n---\nb');
		expect(hoverMarkdown(null)).toBe('');
	});

	it('reads a constant value from its assignment line', () => {
		expect(assignedValue('ANSWER = 42', 'ANSWER')).toBe('42');
		expect(assignedValue('LIMIT: int = 10  ', 'LIMIT')).toBe('10');
		expect(assignedValue('NAMES = [', 'NAMES')).toBeNull();
		expect(assignedValue('if ANSWER == 42:', 'ANSWER')).toBeNull();
		expect(assignedValue('OTHER = 1', 'ANSWER')).toBeNull();
	});
});

describe('navigatePython', () => {
	const mainText = 'from helper import double\n\nprint(double(2))\n';
	const helperText = 'def double(value):\n    return value * 2\n';

	it('jumps to the single definition with its line text', async () => {
		const source = fakeSource({
			definition: [{ uri: uri(helperFile), range: range(0, 4, 10) }],
			texts: { [helperFile]: helperText }
		});
		const answer = await navigatePython(source, root, mainFile, mainText, 34);
		expect(answer).toEqual({
			symbol: 'double',
			target: 'definition',
			locations: [
				{
					path: 'helper.py',
					insideRoot: true,
					line: 1,
					column: 5,
					endLine: 1,
					endColumn: 11,
					lineText: 'def double(value):'
				}
			],
			truncated: false
		});
	});

	it('lists usages when the cursor is already on the definition', async () => {
		const source = fakeSource({
			definition: [{ uri: uri(helperFile), range: range(0, 4, 10) }],
			references: [
				{ uri: uri(mainFile), range: range(2, 6, 12) },
				{ uri: uri(mainFile), range: range(0, 19, 25) },
				{ uri: uri(helperFile), range: range(0, 4, 10) }
			],
			texts: { [helperFile]: helperText, [mainFile]: mainText }
		});
		const answer = await navigatePython(source, root, helperFile, helperText, 6);
		expect(answer.target).toBe('usages');
		expect(answer.locations.map((location) => [location.line, location.column])).toEqual([
			[1, 20],
			[3, 7]
		]);
	});

	it('reports nothing when Pyright finds no definition', async () => {
		const answer = await navigatePython(fakeSource({}), root, mainFile, mainText, 1);
		expect(answer).toEqual({ symbol: 'from', target: 'none', locations: [], truncated: false });
	});

	it('marks a definition outside the project, such as a typeshed stub', async () => {
		const stub = join(tmpdir(), 'elsewhere', 'builtins.pyi');
		const source = fakeSource({
			definition: [{ uri: uri(stub), range: range(0, 4, 9) }],
			texts: { [stub]: 'def print(): ...\n' }
		});
		const [location] = (await navigatePython(source, root, mainFile, mainText, 28)).locations;
		expect(location.insideRoot).toBe(false);
		expect(location.lineText).toBe('def print(): ...');
	});
});

describe('hoverPython', () => {
	it('adds the assigned value for constants', async () => {
		const text = 'ANSWER = 42\nprint(ANSWER)\n';
		const source = fakeSource({
			hover: { contents: { kind: 'markdown', value: '```python\n(constant) ANSWER: int\n```' } },
			definition: [{ uri: uri(mainFile), range: range(0, 0, 6) }],
			texts: { [mainFile]: text }
		});
		expect(await hoverPython(source, mainFile, text, 19)).toEqual({
			signature: '(constant) ANSWER: int',
			documentation: '',
			valuePreview: '42'
		});
	});

	it('returns null when there is nothing to show', async () => {
		expect(await hoverPython(fakeSource({}), mainFile, 'x', 0)).toBeNull();
	});
});
