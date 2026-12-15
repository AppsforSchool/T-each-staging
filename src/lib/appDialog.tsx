// ★ ブラウザ標準の alert() / confirm() / prompt() の代わりに使う、サイト独自のモーダル（他のサイトの appDialog.js と同じ考え方）。
//   使い方：どこからでも
//     await AppDialog.alert('保存しました。')
//     if (await AppDialog.confirm('削除しますか？', { danger: true, okText: '削除する' })) { ... }
//     const name = await AppDialog.prompt('名前', '初期値')   // キャンセルなら null
//   画面の外側に、<AppDialogHost /> を、1つだけ置いておく（App.tsx に置いてある）。
import { type ReactNode, useEffect, useRef, useState } from 'react'
import './appDialog.css'

export type DialogOptions = {
	title?: string
	okText?: string
	cancelText?: string
	/** 実行するボタンを、赤くする（削除など） */
	danger?: boolean
}

type Request = {
	kind: 'alert' | 'confirm' | 'prompt'
	message: string
	options: DialogOptions
	defaultValue: string
	resolve: (value: boolean | string | null) => void
}

let show: ((r: Request) => void) | null = null
// 同時に複数を出さないように、順番に出す
let chain: Promise<unknown> = Promise.resolve()

function open(kind: Request['kind'], message: string, options: DialogOptions = {}, defaultValue = ''): Promise<boolean | string | null> {
	const run = () =>
		new Promise<boolean | string | null>((resolve) => {
			if (!show) {
				// 画面の枠がまだ無いときの、保険（標準のダイアログ）
				if (kind === 'alert') window.alert(message), resolve(true)
				else if (kind === 'confirm') resolve(window.confirm(message))
				else resolve(window.prompt(message, defaultValue))
				return
			}
			show({ kind, message, options, defaultValue, resolve })
		})
	const p = chain.then(run)
	chain = p.catch(() => {})
	return p
}

export const AppDialog = {
	/** alert() の代わり。閉じられたら解決する */
	alert: (message: string, options?: DialogOptions): Promise<void> => open('alert', message, options).then(() => {}),
	/** confirm() の代わり。OKなら true、キャンセル・背景クリックなら false */
	confirm: (message: string, options?: DialogOptions): Promise<boolean> => open('confirm', message, options).then((v) => v === true),
	/** prompt() の代わり。OKなら入力した文字、キャンセルなら null */
	prompt: (message: string, defaultValue = '', options?: DialogOptions): Promise<string | null> =>
		open('prompt', message, options, defaultValue).then((v) => (typeof v === 'string' ? v : null)),
}

export function AppDialogHost(): ReactNode {
	const [req, setReq] = useState<Request | null>(null)
	const [text, setText] = useState('')
	const okRef = useRef<HTMLButtonElement>(null)

	useEffect(() => {
		show = (r) => {
			setText(r.defaultValue)
			setReq(r)
		}
		return () => {
			show = null
		}
	}, [])

	const finish = (value: boolean | string | null) => {
		const r = req
		setReq(null)
		r?.resolve(value)
	}
	const cancel = () => finish(req?.kind === 'prompt' ? null : false)
	const ok = () => finish(req?.kind === 'prompt' ? text : true)

	useEffect(() => {
		if (!req) return
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') cancel()
		}
		document.addEventListener('keydown', onKey)
		if (req.kind !== 'prompt') okRef.current?.focus()
		return () => document.removeEventListener('keydown', onKey)
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [req])

	if (!req) return null
	const { options } = req
	return (
		<div className="app-dialog-overlay" onClick={cancel}>
			<div className="app-dialog-content" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
				{options.title && <p className="app-dialog-title">{options.title}</p>}
				<p className="app-dialog-message">{req.message}</p>
				{req.kind === 'prompt' && (
					<input
						className="input app-dialog-input"
						autoFocus
						value={text}
						onChange={(e) => setText(e.target.value)}
						onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && ok()}
					/>
				)}
				<div className="app-dialog-actions">
					<button ref={okRef} className={`app-dialog-ok ${options.danger ? 'app-dialog-danger' : ''}`} onClick={ok}>
						{options.okText ?? 'OK'}
					</button>
					{req.kind !== 'alert' && (
						<button className="app-dialog-cancel" onClick={cancel}>
							{options.cancelText ?? 'キャンセル'}
						</button>
					)}
				</div>
			</div>
		</div>
	)
}
