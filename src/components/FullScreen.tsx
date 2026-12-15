import { type ReactNode, useEffect } from 'react'
import { Header } from './Header'

/**
 * 画面いっぱいに、ボードを出すページの枠。ページ全体のスクロールを出さない（ヘッダー以外のすべてを、ボードなどに使う）。
 * 中身は、.fs-bar（細い帯）と .fs-main（残りの領域）を並べる。
 */
export function FullScreen({ children, guest = false, onLogin }: { children: ReactNode; guest?: boolean; onLogin?: () => void }) {
	useEffect(() => {
		document.body.classList.add('no-scroll')
		return () => document.body.classList.remove('no-scroll')
	}, [])
	return (
		<div className="fs-page">
			<Header guest={guest} onLogin={onLogin} />
			{children}
		</div>
	)
}
