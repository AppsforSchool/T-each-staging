import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import './modal.css'

// ★ T-each内のモーダルの共通部品。プロフィール・ユーザー一覧など、すべて、これを使う。
//   見た目は、問題投稿サイトなどの .modal-overlay / .modal-content と同じ（modal.css）。
//   ・背景を押す、右上の「×」を押す、Esc キーで、閉じる（onClose）
//   ・モーダルの上にモーダルを重ねたときは、一番上のものだけが、Esc で閉じる
//   （alert / confirm / prompt の代わりのダイアログは、AppDialog（lib/appDialog.tsx）を使う）

const stack: symbol[] = []

/** onClose を省略すると、閉じられないモーダル（「×」も、背景を押して閉じることも、Esc も、できない）。入口の選択など、必ず選んでもらう場面で使う。 */
export function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
	const id = useRef(Symbol('modal'))
	const closeRef = useRef(onClose)
	closeRef.current = onClose
	const close = () => closeRef.current?.()

	useEffect(() => {
		const me = id.current
		stack.push(me)
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key === 'Escape' && stack[stack.length - 1] === me) close()
		}
		document.addEventListener('keydown', onKey)
		return () => {
			document.removeEventListener('keydown', onKey)
			const i = stack.indexOf(me)
			if (i >= 0) stack.splice(i, 1)
		}
	}, [])

	const onCloseKey = (e: KeyboardEvent<HTMLSpanElement>) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault()
			close()
		}
	}

	return (
		<div className="modal-overlay" onClick={close}>
			<div className="modal-content" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
				<div className="modal-header">
					<p className="title">{title}</p>
					{onClose && (
						<span className="close-button" role="button" tabIndex={0} aria-label="閉じる" onClick={onClose} onKeyDown={onCloseKey}>
							&times;
						</span>
					)}
				</div>
				{/* 見出し（タイトルと「×」）は固定し、中身だけが、スクロールする */}
				<div className="modal-scroll">{children}</div>
			</div>
		</div>
	)
}
