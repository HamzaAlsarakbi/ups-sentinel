<script lang="ts">
	import Icon from './Icon.svelte';

	export interface ConfirmRequest {
		title: string;
		message: string;
		callout?: string;
		confirmLabel: string;
		onConfirm: () => void;
	}

	let {
		request,
		onClose
	}: {
		request: ConfirmRequest | null;
		onClose: () => void;
	} = $props();

	let dialogEl: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialogEl) return;
		if (request && !dialogEl.open) {
			dialogEl.showModal();
		} else if (!request && dialogEl.open) {
			dialogEl.close();
		}
	});

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === dialogEl) onClose();
	}

	function handleCancel(e: Event) {
		e.preventDefault();
		onClose();
	}

	function confirm() {
		const cb = request?.onConfirm;
		onClose();
		cb?.();
	}
</script>

<dialog
	class="confirm-dialog"
	bind:this={dialogEl}
	oncancel={handleCancel}
	onclick={handleBackdropClick}
	aria-labelledby="confirm-dialog-title"
>
	{#if request}
		<div class="modal-header">
			<div class="modal-title-group danger">
				<Icon name="warning-fault" />
				<h2 id="confirm-dialog-title">{request.title}</h2>
			</div>
			<button type="button" class="ghost icon-only" aria-label="Close" onclick={onClose}>
				<Icon name="close" />
			</button>
		</div>
		<div class="modal-body">
			<p class="confirm-copy">{request.message}</p>
			{#if request.callout}
				<div class="callout-danger">{request.callout}</div>
			{/if}
		</div>
		<div class="modal-footer">
			<button type="button" class="ghost" onclick={onClose}>Cancel</button>
			<button type="button" class="danger-solid" onclick={confirm}>{request.confirmLabel}</button>
		</div>
	{/if}
</dialog>
