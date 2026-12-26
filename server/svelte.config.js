import adapterNode from '@sveltejs/adapter-node';
import adapterStatic from '@sveltejs/adapter-static';

const demoMode = process.env.DEMO_MODE === '1' || process.env.DEMO_MODE === 'true';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project, except for libraries.
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	kit: {
		adapter: demoMode
			? adapterStatic({
					pages: 'build-demo',
					assets: 'build-demo',
					fallback: '404.html',
					strict: false
				})
			: adapterNode(),
		...(demoMode ? { prerender: { entries: ['*', '/login'] } } : {})
	}
};

export default config;
