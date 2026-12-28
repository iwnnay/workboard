import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { answerLanguageRequest, type LanguageAnswer } from '$lib/server/language-service';
import { TypeScriptServiceRegistry } from '$lib/server/typescript-service';
import {
	PythonServiceRegistry,
	findPythonInterpreter,
	findPythonWorkspace
} from '$lib/server/python-service';

vi.setConfig({ testTimeout: 60_000 });

const answerSource = [
	'ANSWER = 42',
	'',
	'',
	'def double(value: int) -> int:',
	'    """Doubles the value."""',
	'    return value * 2',
	''
].join('\n');

const userSource = [
	'from answer import ANSWER, double',
	'',
	'doubled = double(ANSWER)',
	'tripled = double(ANSWER) + ANSWER',
	''
].join('\n');

const temporaryRoots: string[] = [];
const typescriptRegistry = new TypeScriptServiceRegistry();
let registry: PythonServiceRegistry;

const makeProject = (files: Record<string, string>): string => {
	const root = mkdtempSync(join(tmpdir(), 'python-service-'));
	temporaryRoots.push(root);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
};

const ask = (
	root: string,
	path: string,
	content: string,
	needle: string,
	kind: 'navigate' | 'hover',
	occurrence = 0
): Promise<LanguageAnswer> => {
	let offset = -1;
	for (let index = 0; index <= occurrence; index++) {
		offset = content.indexOf(needle, offset + 1);
	}
	if (offset === -1) {
		throw new Error(`test setup: "${needle}" does not occur in ${path}`);
	}
	return answerLanguageRequest(
		{ root, path, content, offset: offset + 1, kind },
		typescriptRegistry,
		registry
	);
};

const navigation = (answer: LanguageAnswer) => {
	if (!answer.supported || answer.kind !== 'navigate') {
		throw new Error(`expected a navigation answer, got ${JSON.stringify(answer)}`);
	}
	return answer;
};

const hover = (answer: LanguageAnswer) => {
	if (!answer.supported || answer.kind !== 'hover') {
		throw new Error(`expected a hover answer, got ${JSON.stringify(answer)}`);
	}
	return answer.hover;
};

beforeEach(() => {
	registry = new PythonServiceRegistry();
});

afterEach(() => {
	registry.disposeAll();
});

afterAll(() => {
	registry.killAll();
	for (const root of temporaryRoots) {
		rmSync(root, { recursive: true, force: true });
	}
});

describe('Python code intelligence through Pyright', () => {
	it('jumps from an import user to the function definition', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		const answer = navigation(await ask(root, 'user.py', userSource, 'double(', 'navigate'));
		expect(answer.symbol).toBe('double');
		expect(answer.target).toBe('definition');
		expect(answer.locations).toEqual([
			expect.objectContaining({
				path: 'answer.py',
				insideRoot: true,
				line: 4,
				column: 5,
				lineText: 'def double(value: int) -> int:'
			})
		]);
	});

	it('lists usages across files when asked from the definition', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		const answer = navigation(await ask(root, 'answer.py', answerSource, 'double', 'navigate'));
		expect(answer.target).toBe('usages');
		expect(answer.locations.map((location) => `${location.path}:${location.line}`)).toEqual([
			'user.py:1',
			'user.py:3',
			'user.py:4'
		]);
	});

	it('shows the signature and docstring on hover', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		const content = hover(await ask(root, 'user.py', userSource, 'double(', 'hover'));
		expect(content?.signature).toMatch(/def double\(value: int\) -> int/);
		expect(content?.documentation).toContain('Doubles the value.');
	});

	it('shows the value of a constant on hover', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		const content = hover(await ask(root, 'user.py', userSource, 'ANSWER)', 'hover'));
		expect(content?.signature).toMatch(/^\(constant\) ANSWER/);
		expect(content?.valuePreview).toBe('42');
	});

	it('answers from unsaved editor text rather than the file on disk', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		const edited = `def helper():\n    pass\n\n${userSource}helper()\n`;
		const answer = navigation(await ask(root, 'user.py', edited, 'helper()', 'navigate', 1));
		expect(answer.locations).toEqual([expect.objectContaining({ path: 'user.py', line: 1 })]);
	});

	it('keeps following edits to the same file', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		await ask(root, 'user.py', userSource, 'double(', 'navigate');
		const edited = `\n\n${userSource}`;
		const answer = navigation(await ask(root, 'user.py', edited, 'ANSWER)', 'navigate'));
		expect(answer.locations).toEqual([expect.objectContaining({ path: 'answer.py', line: 1 })]);
	});

	it('resolves standard library names to typeshed outside the project', async () => {
		const source = 'import os\n\nos.getcwd()\n';
		const root = makeProject({ 'main.py': source });
		const answer = navigation(await ask(root, 'main.py', source, 'getcwd', 'navigate'));
		expect(answer.target).not.toBe('none');
		expect(answer.locations[0].insideRoot).toBe(false);
	});

	it('reuses one Pyright per Python workspace and starts again after it dies', async () => {
		const root = makeProject({ 'answer.py': answerSource, 'user.py': userSource });
		await ask(root, 'user.py', userSource, 'double(', 'hover');
		const first = registry.projectFor(root, join(root, 'user.py'));
		expect(registry.projectFor(root, join(root, 'answer.py'))).toBe(first);
		first.killNow();
		const answer = navigation(await ask(root, 'user.py', userSource, 'double(', 'navigate'));
		expect(answer.target).toBe('definition');
		expect(registry.projectFor(root, join(root, 'user.py'))).not.toBe(first);
	});

	it('names the failure when the language server cannot start', async () => {
		registry = new PythonServiceRegistry({
			launcher: (workspaceRoot) =>
				spawn(process.execPath, ['-e', 'process.exit(3)'], { cwd: workspaceRoot })
		});
		const root = makeProject({ 'main.py': 'x = 1\n' });
		await expect(ask(root, 'main.py', 'x = 1\n', 'x', 'navigate')).rejects.toThrow(
			/asking Pyright for navigate .*"main\.py".*(exited|closed)/s
		);
	});
});

describe('Python workspace discovery', () => {
	it('uses the nearest folder with a pyproject.toml inside the project', () => {
		const root = makeProject({
			'backend/pyproject.toml': '[project]\nname = "backend"\n',
			'backend/app/main.py': ''
		});
		expect(findPythonWorkspace(root, join(root, 'backend', 'app', 'main.py'))).toBe(
			join(root, 'backend')
		);
	});

	it('falls back to the project root and never climbs above it', () => {
		const root = makeProject({ 'scripts/tool.py': '' });
		expect(findPythonWorkspace(root, join(root, 'scripts', 'tool.py'))).toBe(root);
	});

	it('finds a virtual environment in the workspace before the project root', () => {
		const binary = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
		const root = makeProject({
			[`.venv/${binary}`]: '',
			[`backend/.venv/${binary}`]: ''
		});
		const backend = join(root, 'backend');
		expect(findPythonInterpreter(backend, root)).toBe(join(backend, '.venv', ...binary.split('/')));
		expect(findPythonInterpreter(join(root, 'other'), root)).toBe(
			join(root, '.venv', ...binary.split('/'))
		);
	});
});
