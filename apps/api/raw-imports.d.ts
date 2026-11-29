// Vite serves a `?raw` import as the file's own text. The config guard reads
// wrangler.jsonc that way because JSON.parse cannot see a repeated key.
declare module "*?raw" {
	const text: string
	export default text
}
