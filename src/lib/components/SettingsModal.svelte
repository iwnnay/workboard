<script lang="ts">
	import { onMount } from 'svelte';
	import Modal from './Modal.svelte';
	import { autoSaveIntervalLimits, type AppSettings } from '$lib/appSettings';
	import { settingsApi } from '$lib/settingsApi';
	import { settingsManager } from '$lib/settingsManager.svelte';
	import { formatClockTime } from '$lib/servers-view';

	let { onClose }: { onClose: () => void } = $props();

	let settings = $state<AppSettings | null>(null);
	let intervalDraft = $state<number | null>(null);
	let status = $state('');
	let errorMessage = $state('');

	const messageOf = (caught: unknown): string =>
		caught instanceof Error ? caught.message : String(caught);

	const save = async (next: AppSettings) => {
		const previous = settings;
		settings = next;
		errorMessage = '';
		status = 'saving…';
		try {
			settings = await settingsApi.save(next);
			intervalDraft = settings.autoSaveIntervalSeconds;
			settingsManager.saved(settings);
			status = `saved ${formatClockTime(Date.now())}`;
		} catch (caught) {
			settings = previous;
			intervalDraft = previous?.autoSaveIntervalSeconds ?? null;
			status = '';
			errorMessage = messageOf(caught);
		}
	};

	const commitInterval = () => {
		const seconds = intervalDraft;
		const { minimum, maximum } = autoSaveIntervalLimits;
		if (!settings || seconds === settings.autoSaveIntervalSeconds) {
			return;
		}
		if (seconds === null || !Number.isInteger(seconds) || seconds < minimum || seconds > maximum) {
			errorMessage = `auto-save interval: enter a whole number of seconds from ${minimum} to ${maximum}, got "${intervalDraft ?? ''}"`;
			return;
		}
		void save({ ...settings, autoSaveIntervalSeconds: seconds });
	};

	onMount(() => {
		settingsApi
			.read()
			.then((loaded) => {
				settings = loaded;
				intervalDraft = loaded.autoSaveIntervalSeconds;
			})
			.catch((caught: unknown) => {
				errorMessage = `loading app settings: ${messageOf(caught)}`;
			});
	});
</script>

<Modal title="Settings" label="App settings" {onClose}>
	<div class="settings">
		{#if settings}
			<section class="group" aria-labelledby="ide-settings-heading">
				<h3 id="ide-settings-heading" class="group-title">IDE</h3>

				<label class="row">
					<input
						type="checkbox"
						checked={settings.autoSaveEnabled}
						onchange={(event) =>
							settings && void save({ ...settings, autoSaveEnabled: event.currentTarget.checked })}
					/>
					<span class="row-text">
						<span class="row-label">Auto-save periodically</span>
						<span class="row-hint"
							>Unsaved changes in open files are written to disk on a timer.</span
						>
					</span>
				</label>

				<div class="row nested" class:disabled={!settings.autoSaveEnabled}>
					<label class="row-label" for="auto-save-interval">Auto-save every</label>
					<input
						id="auto-save-interval"
						class="input number"
						type="number"
						min={autoSaveIntervalLimits.minimum}
						max={autoSaveIntervalLimits.maximum}
						step="1"
						disabled={!settings.autoSaveEnabled}
						bind:value={intervalDraft}
						onchange={commitInterval}
						onkeydown={(event) => event.key === 'Enter' && commitInterval()}
					/>
					<span class="row-hint">seconds</span>
				</div>

				<label class="row">
					<input
						type="checkbox"
						checked={settings.saveOnLeaveEnabled}
						onchange={(event) =>
							settings &&
							void save({ ...settings, saveOnLeaveEnabled: event.currentTarget.checked })}
					/>
					<span class="row-text">
						<span class="row-label">Save when leaving the window</span>
						<span class="row-hint"
							>Unsaved changes are written to disk when you switch to another window, tab or page.</span
						>
					</span>
				</label>
			</section>
		{:else if !errorMessage}
			<p class="row-hint">Loading settings…</p>
		{/if}

		{#if errorMessage}
			<p class="error" role="alert">{errorMessage}</p>
		{/if}
		<p class="save-status" aria-live="polite">{status}</p>
	</div>
</Modal>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.group-title {
		font-size: 0.7rem;
		font-weight: 400;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-ghost);
	}

	.row {
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
	}

	.row input[type='checkbox'] {
		margin-top: 0.2rem;
	}

	.row.nested {
		align-items: center;
		padding-left: 1.6rem;
	}

	.row.nested.disabled {
		opacity: 0.5;
	}

	.row-text {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.row-label {
		font-size: 0.8125rem;
		color: var(--text-2);
	}

	.row-hint {
		font-size: 0.75rem;
		color: var(--text-dim);
	}

	.input {
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 5px;
		color: var(--text);
		font-size: 0.8125rem;
		padding: 0.3rem 0.5rem;
		outline: none;
	}

	.input:focus {
		border-color: var(--accent-muted);
	}

	.input.number {
		width: 5.5rem;
	}

	.error {
		font-size: 0.75rem;
		color: var(--accent);
		font-family: 'Courier New', monospace;
		white-space: pre-wrap;
	}

	.save-status {
		min-height: 1.1em;
		font-size: 0.72rem;
		color: var(--text-dim);
	}
</style>
