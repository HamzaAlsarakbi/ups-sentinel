<script lang="ts">
	import type { ClientForm } from '$lib/ui';
	import { copyToClipboard } from '$lib/ui';
	import { validateClientForm, type ClientFormErrors } from '$lib/ui/format';
	import Icon from './Icon.svelte';

	let {
		client,
		saving,
		serverError,
		onClose,
		onSave,
		onCopied
	}: {
		client: ClientForm | null;
		saving: boolean;
		serverError: string | null;
		onClose: () => void;
		onSave: (draft: ClientForm) => Promise<void>;
		onCopied: () => void;
	} = $props();

	let dialogEl: HTMLDialogElement | undefined = $state();
	let draft = $state<ClientForm | null>(null);
	let errors = $state<ClientFormErrors>({});
	let showAgentId = $state(false);
	let showAgentToken = $state(false);
	let copiedId = $state(false);

	$effect(() => {
		if (!dialogEl) return;
		if (client) {
			draft = { ...client };
			errors = {};
			showAgentId = false;
			showAgentToken = false;
			copiedId = false;
			if (!dialogEl.open) dialogEl.showModal();
		} else {
			draft = null;
			if (dialogEl.open) dialogEl.close();
		}
	});

	async function copyAgentId() {
		if (!draft?.id) return;
		if (await copyToClipboard(draft.id)) {
			copiedId = true;
			onCopied();
			setTimeout(() => {
				copiedId = false;
			}, 1500);
		}
	}

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === dialogEl) onClose();
	}

	function handleCancel(e: Event) {
		e.preventDefault();
		onClose();
	}

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!draft) return;
		const nextErrors = validateClientForm(draft);
		errors = nextErrors;
		if (Object.keys(nextErrors).length > 0) return;
		await onSave(draft);
	}
</script>

<dialog
	bind:this={dialogEl}
	oncancel={handleCancel}
	onclick={handleBackdropClick}
	aria-labelledby="client-dialog-title"
>
	{#if draft}
		<form onsubmit={handleSubmit} novalidate>
			<div class="modal-header">
				<h2 id="client-dialog-title">{draft.id ? 'Edit machine' : 'Add machine'}</h2>
				<button type="button" class="ghost icon-only" aria-label="Close" onclick={onClose}>
					<Icon name="close" />
				</button>
			</div>

			<div class="modal-body">
				{#if serverError}
					<div class="login-error" role="alert" style="margin-bottom: var(--space-4)">
						<Icon name="warning-fault" />
						<span>{serverError}</span>
					</div>
				{/if}

				{#if draft.id}
					<div class="field">
						<label class="field-label" for="client-agent-id">
							<span>Agent ID</span>
							<span class="field-hint">Set as <code>AGENT_ID</code> on the host</span>
						</label>
						<div class="secret-row">
							<input
								id="client-agent-id"
								type={showAgentId ? 'text' : 'password'}
								value={draft.id}
								readonly
							/>
							<button
								type="button"
								class="sm ghost icon-only"
								aria-label={showAgentId ? 'Hide Agent ID' : 'Reveal Agent ID'}
								title={showAgentId ? 'Hide Agent ID' : 'Reveal Agent ID'}
								onclick={() => (showAgentId = !showAgentId)}
							>
								<Icon name={showAgentId ? 'eye-hide' : 'eye-show'} />
							</button>
							<button
								type="button"
								class="sm ghost icon-only"
								aria-label="Copy Agent ID"
								title={copiedId ? 'Copied' : 'Copy Agent ID'}
								onclick={copyAgentId}
							>
								<Icon name={copiedId ? 'check' : 'copy-clip'} />
							</button>
						</div>
					</div>
				{/if}

				<div class="field">
					<label class="field-label" for="client-name"><span>Name</span></label>
					<input
						id="client-name"
						type="text"
						class:invalid={!!errors.name}
						bind:value={draft.name}
						placeholder="proxmox-01"
					/>
					{#if errors.name}<span class="field-error">{errors.name}</span>{/if}
				</div>

				<div class="form-row">
					<div class="field">
						<label class="field-label" for="client-mac">
							<span>MAC address</span>
							<span class="field-hint">Wake-on-LAN</span>
						</label>
						<input
							id="client-mac"
							type="text"
							class="mono"
							class:invalid={!!errors.mac}
							bind:value={draft.mac}
							placeholder="aa:bb:cc:dd:ee:ff"
						/>
						{#if errors.mac}<span class="field-error">{errors.mac}</span>{/if}
					</div>
					<div class="field">
						<label class="field-label" for="client-ip">
							<span>IP address</span>
							<span class="field-hint">Optional for WoL-only</span>
						</label>
						<input
							id="client-ip"
							type="text"
							class="mono"
							bind:value={draft.ip}
							placeholder="192.168.10.20"
						/>
					</div>
				</div>

				<div class="form-row">
					<div class="field">
						<label class="field-label" for="client-agent-port"><span>Agent port</span></label>
						<input
							id="client-agent-port"
							type="number"
							min="1"
							max="65535"
							class:invalid={!!errors.agentPort}
							bind:value={draft.agentPort}
						/>
						{#if errors.agentPort}<span class="field-error">{errors.agentPort}</span>{/if}
					</div>
					<div class="field">
						<label class="field-label" for="client-agent-token"><span>Agent token</span></label>
						<div class="secret-row">
							<input
								id="client-agent-token"
								type={showAgentToken ? 'text' : 'password'}
								bind:value={draft.agentToken}
								placeholder={draft.hasAgentToken
									? 'Leave blank to keep current token'
									: 'Shared secret'}
							/>
							<button
								type="button"
								class="sm ghost icon-only"
								aria-label={showAgentToken ? 'Hide Agent token' : 'Reveal Agent token'}
								title={showAgentToken ? 'Hide Agent token' : 'Reveal Agent token'}
								onclick={() => (showAgentToken = !showAgentToken)}
							>
								<Icon name={showAgentToken ? 'eye-hide' : 'eye-show'} />
							</button>
						</div>
					</div>
				</div>

				<div class="form-row three">
					<div class="field">
						<label class="field-label" for="client-order"><span>Shutdown order</span></label>
						<input
							id="client-order"
							type="number"
							min="0"
							class:invalid={!!errors.shutdownOrder}
							bind:value={draft.shutdownOrder}
						/>
						{#if errors.shutdownOrder}<span class="field-error">{errors.shutdownOrder}</span>{/if}
					</div>
					<div class="field">
						<label class="field-label" for="client-delay"><span>Delay after (s)</span></label>
						<input
							id="client-delay"
							type="number"
							min="0"
							class:invalid={!!errors.shutdownDelaySec}
							bind:value={draft.shutdownDelaySec}
						/>
						{#if errors.shutdownDelaySec}
							<span class="field-error">{errors.shutdownDelaySec}</span>
						{/if}
					</div>
					<div class="field">
						<label class="field-label" for="client-os"><span>OS</span></label>
						<input id="client-os" type="text" bind:value={draft.os} placeholder="linux" />
					</div>
				</div>

				<div class="form-row">
					<div class="field">
						<label class="field-label" for="client-broadcast"><span>WoL broadcast</span></label>
						<input
							id="client-broadcast"
							type="text"
							class="mono"
							bind:value={draft.broadcastAddr}
						/>
					</div>
					<div class="field">
						<label class="field-label" for="client-wol-port"><span>WoL port</span></label>
						<input
							id="client-wol-port"
							type="number"
							min="1"
							max="65535"
							class:invalid={!!errors.wolPort}
							bind:value={draft.wolPort}
						/>
						{#if errors.wolPort}<span class="field-error">{errors.wolPort}</span>{/if}
					</div>
				</div>

				<div class="field">
					<label class="field-label" for="client-notes"><span>Notes</span></label>
					<input
						id="client-notes"
						type="text"
						bind:value={draft.notes}
						placeholder="VM host — shut down before storage"
					/>
				</div>

				<label class="toggle-row" style="border-bottom: none; margin-bottom: 0">
					<span class="toggle-copy">
						<span class="toggle-title">Include in automatic on-battery shutdown</span>
						<span class="toggle-sub">
							Excluded machines remain available for manual Wake and Shutdown
						</span>
					</span>
					<span class="switch">
						<input type="checkbox" bind:checked={draft.enabled} />
						<span class="switch-track"><span class="switch-thumb"></span></span>
					</span>
				</label>
			</div>

			<div class="modal-footer">
				<button type="button" class="ghost" onclick={onClose}>Cancel</button>
				<button type="submit" class="primary" disabled={saving}>
					{saving ? 'Saving…' : 'Save machine'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
