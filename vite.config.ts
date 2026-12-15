import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages では https://appsforschool.github.io/T-each/ に公開されるため、base を合わせる。
// テスト用（T-each-staging）は、ビルド時に環境変数 VITE_BASE=/T-each-staging/ を指定して、切り替える（指定がなければ、本番の /T-each/）。
export default defineConfig({
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	base: (globalThis as any).process?.env?.VITE_BASE ?? '/T-each/',
	plugins: [react()],
})
