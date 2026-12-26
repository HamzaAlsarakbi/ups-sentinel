import '@testing-library/jest-dom/vitest';

if (typeof HTMLDialogElement !== 'undefined') {
	if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
		HTMLDialogElement.prototype.showModal = function showModal() {
			this.open = true;
		};
	}
	if (typeof HTMLDialogElement.prototype.close !== 'function') {
		HTMLDialogElement.prototype.close = function close() {
			if (!this.open) return;
			this.open = false;
			this.dispatchEvent(new Event('close'));
		};
	}
}
