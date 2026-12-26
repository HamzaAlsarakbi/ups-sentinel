<script lang="ts">
	let { id = 'oscilloscope-shield' }: { id?: string } = $props();
</script>

{#if id === 'sentinel-arc'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<circle cx="18" cy="18" r="10.8" stroke="#1f2c3d" stroke-width="2.4" />
		<path
			d="M18 7.2a10.8 10.8 0 1 1-9.35 5.4"
			stroke="#10e89b"
			stroke-width="2.4"
			stroke-linecap="round"
		/>
		<path d="M19.2 12L14 19h3.9l-1.1 5L22 17h-3.9l1.1-5Z" fill="#10e89b" />
	</svg>
{:else if id === 'dual-bus-relay'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<path
			d="M8.5 12.5h5.2L18 18h9.5"
			stroke="#10e89b"
			stroke-width="2.1"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
		<path
			d="M8.5 23.5h5.2l2.3-2.9"
			stroke="#f5a524"
			stroke-width="2.1"
			stroke-linecap="round"
			stroke-linejoin="round"
			stroke-opacity="0.88"
		/>
		<circle cx="8.5" cy="12.5" r="2" fill="#10e89b" />
		<circle cx="8.5" cy="23.5" r="2" fill="#f5a524" />
		<circle cx="27.5" cy="18" r="2.4" fill="#10e89b" />
	</svg>
{:else if id === 'pfc-sine-crest'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<path
			d="M7.5 20.5c2.4-7.2 6.8-10 10.5-2.5s8.1 4.7 10.5-2.5"
			stroke="#10e89b"
			stroke-width="2.4"
			stroke-linecap="round"
		/>
		<path
			d="M7.5 15.5c2.4 7.2 6.8 10 10.5 2.5s8.1-4.7 10.5 2.5"
			stroke="#38bdf8"
			stroke-width="1.7"
			stroke-linecap="round"
			stroke-opacity="0.65"
		/>
		<circle cx="18" cy="18" r="2.2" fill="#f1f5f9" />
	</svg>
{:else if id === 'rack-1u'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<rect
			x="6"
			y="11"
			width="24"
			height="14"
			rx="3"
			fill="#101824"
			stroke="#38bdf8"
			stroke-opacity="0.48"
			stroke-width="1.3"
		/>
		<rect x="9.5" y="15" width="3" height="6" rx="1" fill="#10e89b" />
		<rect x="14" y="15" width="3" height="6" rx="1" fill="#10e89b" />
		<rect x="18.5" y="15" width="3" height="6" rx="1" fill="#10e89b" />
		<rect x="23" y="15" width="3" height="6" rx="1" fill="#10e89b" fill-opacity="0.28" />
		<circle cx="8" cy="8.2" r="1.1" fill="#526075" />
		<circle cx="28" cy="8.2" r="1.1" fill="#526075" />
		<circle cx="8" cy="27.8" r="1.1" fill="#526075" />
		<circle cx="28" cy="27.8" r="1.1" fill="#526075" />
	</svg>
{:else if id === 'capacitor-core'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<rect x="14" y="6.5" width="8" height="2.6" rx="1" fill="#10e89b" />
		<rect x="10" y="10" width="16" height="19.5" rx="3.5" stroke="#10e89b" stroke-width="2" />
		<path d="M19.2 13.8L14.5 20h3.6l-1.1 5.5 4.8-6.3h-3.6l1-5.4Z" fill="#10e89b" />
	</svg>
{:else if id === 'hex-breaker'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<path
			d="M18 3.2L30.8 10.6V25.4L18 32.8L5.2 25.4V10.6L18 3.2Z"
			fill="#080c12"
			stroke="#10e89b"
			stroke-opacity="0.55"
			stroke-width="1.6"
		/>
		<path
			d="M18 8.2L26.5 13.1V22.9L18 27.8L9.5 22.9V13.1L18 8.2Z"
			fill="#0f1722"
			stroke="#10e89b"
			stroke-opacity="0.25"
			stroke-width="1.1"
		/>
		<path
			d="M18 12.2v5.4M14 15.2a5.5 5.5 0 1 0 8 0"
			stroke="#10e89b"
			stroke-width="2.2"
			stroke-linecap="round"
		/>
	</svg>
{:else if id === 'heartbeat-monolith'}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<path d="M11 8h6.5v8.5H11V8Z" fill="#10e89b" />
		<path d="M18.5 19.5H25V28h-6.5v-8.5Z" fill="#10e89b" />
		<path d="M18.5 8H25v8.5h-6.5V8Z" fill="#38bdf8" fill-opacity="0.28" />
		<path d="M11 19.5h6.5V28H11v-8.5Z" fill="#38bdf8" fill-opacity="0.28" />
		<path d="M8 18h20" stroke="#f1f5f9" stroke-width="1.6" stroke-linecap="round" />
	</svg>
{:else}
	<svg viewBox="0 0 36 36" fill="none" class="logo-svg" aria-hidden="true">
		<rect
			x="2"
			y="2"
			width="32"
			height="32"
			rx="9"
			fill="#080c12"
			stroke="#283447"
			stroke-width="1.5"
		/>
		<rect
			x="6"
			y="7"
			width="24"
			height="22"
			rx="4.5"
			fill="#0d141f"
			stroke="#202e41"
			stroke-width="1.15"
		/>
		<line x1="8" y1="18" x2="28" y2="18" stroke="#1e2d40" stroke-width="1" stroke-dasharray="2 2" />
		<path
			d="M9 18C12 9.5 15 9.5 18 18C21 26.5 24 26.5 27 18"
			stroke="#10e89b"
			stroke-width="2.2"
			stroke-linecap="round"
		/>
		<circle cx="27" cy="18" r="3.4" fill="#10e89b" fill-opacity="0.24" />
		<circle cx="27" cy="18" r="1.65" fill="#eafff7" />
	</svg>
{/if}
